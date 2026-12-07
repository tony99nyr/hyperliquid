#!/bin/sh
export PATH="/volume1/home/admin/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
# CRON PATH (2026-09-19): root's cron has a minimal PATH and finds neither pnpm nor
# Node 24. The App Central v16 package used to provide a /usr/local/bin pnpm by
# accident; removing it (the Node-24 fix) silently starved this loop for 3 days.
# Absolute dirs only — cron runs this as root, so $HOME is not the admin home.
# nas-watch.sh — one NAS-cron tick for the HL cockpit monitoring stack.
#
# Runs a single cycle of: (1) health watch (per-coin health/P&L/alerts -> Supabase),
# (2) rubric scan (deterministic opportunity scan + position reviews + market_snapshots
# -> Supabase), (3) vault-watch --once (vault NAV snapshots), (4) scout:lanes (per-lane
# scorecards), and (5) the prod crons (pnpm cron:nas): Vercel pokes of
# /api/cron/reconcile-positions (every tick) and /api/cron/auto-exit (skipped while
# the book is confirmed flat). The pokes need a bearer:
# AUTO_EXIT_CRON_SECRET in the env, else the $REPO/.auto-exit-secret file. scout:watch on
# the office box is the fallback poker, so a secret rotation must update BOTH boxes.
# LEADER-watch is intentionally NOT here — the
# always-on `services/trader-watch` daemon already keeps leader_positions fresh ~every
# 30s, so a 5-min `--once` tick here would just double-write (wasted HL calls).
#
# DEAD-MAN'S SWITCH: if HEALTHCHECKS_NAS_WATCH_URL is set (env) or a
# `$REPO/.healthchecks-nas-watch-url` file exists, each tick pings Healthchecks.io
# (/start at the top, success at the end, /fail on any errored step or early exit).
# Configure a ~10-15m period there so a SILENT stall (expired token, pnpm off PATH,
# repo moved) pages you instead of letting market_snapshots/rubric/health go stale.
#
# Designed for cron's minimal PATH (the usual reason "it works in SSH but not in cron"):
# it sources the login profiles + nvm and adds the common node/pnpm bin dirs, then
# resolves pnpm explicitly.
#
# Install (on the NAS):
#   chmod +x /volume1/home/admin/hyperliquid/scripts/nas-watch.sh
#   mkdir -p /volume1/home/admin/hyperliquid/logs
#   # crontab line (every 5 min):
#   */5 * * * * /volume1/home/admin/hyperliquid/scripts/nas-watch.sh >> /volume1/home/admin/hyperliquid/logs/nas-watch.log 2>&1
#
# For the auto-exit poke, provide the secret OUT of git (same value as Vercel CRON_SECRET):
#   echo 'YOUR_CRON_SECRET' > /volume1/home/admin/hyperliquid/.auto-exit-secret && chmod 600 /volume1/home/admin/hyperliquid/.auto-exit-secret
# (or export AUTO_EXIT_CRON_SECRET in the environment). Without it, the poke is skipped.
#
# For the dead-man's switch, provide the Healthchecks.io ping URL OUT of git:
#   echo 'https://hc-ping.com/YOUR-UUID' > /volume1/home/admin/hyperliquid/.healthchecks-nas-watch-url && chmod 600 ...
# (or export HEALTHCHECKS_NAS_WATCH_URL). Without it, pinging is skipped (no-op).

REPO="${HL_COCKPIT_DIR:-/volume1/home/admin/hyperliquid}"

# --- make pnpm/node findable under cron's minimal PATH ---
for p in /etc/profile "$HOME/.profile"; do [ -f "$p" ] && . "$p" >/dev/null 2>&1; done
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
export PATH="$PATH:/usr/local/bin:/opt/bin:/opt/sbin:$HOME/.local/share/pnpm:$HOME/.npm-global/bin:/usr/local/node/bin"

ts() { date '+%Y-%m-%d %H:%M:%S'; }
log() { echo "[$(ts)] $*"; }

# Healthchecks.io ping. Resolve from env first (file is added after the repo cd).
# hc <suffix>: suffix is '' (success), '/start', or '/fail'. No-op when unconfigured.
HC_URL="${HEALTHCHECKS_NAS_WATCH_URL:-}"
hc() {
  [ -n "$HC_URL" ] || return 0
  command -v curl >/dev/null 2>&1 || return 0
  curl -fsS -m 10 --retry 3 "${HC_URL}$1" >/dev/null 2>&1 || true
}

cd "$REPO" 2>/dev/null || { log "ERROR: repo not found at $REPO (set HL_COCKPIT_DIR)"; hc "/fail"; exit 1; }

# Keep the cron log small. The crontab appends to logs/nas-watch.log (the reference
# line) or to nas-watch.log at the repo root (the NAS line on 2026-12-06, 114 MB).
# Past 20 MB, keep the last 5 MB. The copy writes back into the same file, so the
# cron redirect (O_APPEND) keeps writing to it. A line that another tick writes
# between the tail and the copy is lost: that is acceptable for a log. On a failed
# copy the tail stays in the .trim file.
for f in logs/nas-watch.log nas-watch.log; do
  [ -f "$f" ] || continue
  if [ "$(wc -c < "$f")" -gt 20971520 ]; then
    t="$f.trim.$$"
    if tail -c 5242880 "$f" > "$t" && cat "$t" > "$f"; then
      rm -f "$t"
    else
      log "WARN: could not trim $f; the last 5 MB is in $t"
    fi
  fi
done

# Augment the ping URL from an out-of-git file if env didn't provide it.
[ -z "$HC_URL" ] && [ -f "$REPO/.healthchecks-nas-watch-url" ] && HC_URL="$(cat "$REPO/.healthchecks-nas-watch-url" 2>/dev/null | tr -d '\r\n')"

# Pin Node >= 24 (ops/node-env.sh). The PATH line above only APPENDS dirs, so a
# bare `node` still resolved to App Central's /usr/local/bin/node — an old v16
# since 2026-09-02, which silently failed every pnpm step below.
if ! . "$REPO/ops/node-env.sh"; then
  log "ERROR: no usable Node — see ops/node-env.sh"
  hc "/fail"
  exit 1
fi

PNPM="$(command -v pnpm || true)"
if [ -z "$PNPM" ]; then
  log "ERROR: pnpm not on PATH. Run 'command -v pnpm' in an SSH shell and add that dir to PATH at the top of this script."
  hc "/fail"
  exit 1
fi

# Run a labelled pnpm step, indent its output, and flag ERR on a non-zero exit
# (the pipe to sed would otherwise mask the exit code — capture it first).
ERR=0
run_step() {
  desc="$1"; shift
  log "-> $desc"
  if out="$("$@" 2>&1)"; then
    [ -n "$out" ] && printf '%s\n' "$out" | sed 's/^/   /'
  else
    [ -n "$out" ] && printf '%s\n' "$out" | sed 's/^/   /'
    log "   ^ step FAILED (exit non-zero)"
    ERR=1
  fi
}

hc "/start"
log "=== nas-watch tick (repo=$REPO) ==="
# Read the UTC clock at the START of the tick. The funding-veto capture below runs
# after four slower steps: a slow tick that starts at 23:55 must still capture.
UTC_H="$(date -u +%H)"; UTC_M="$(date -u +%M)"

# Health watch: per-coin health/P&L/alerts for open paper positions -> Supabase.
run_step "health watch (pnpm watch --once)" "$PNPM" watch --once

# Rubric: deterministic opportunity scan + per-position reviews -> Supabase
# (rubric_scores + market_snapshots). Read-only HL + Supabase-write (no agent key);
# the leader-consensus pillar reads leader_positions kept fresh by the always-on
# trader-watch daemon. NEVER trades.
run_step "rubric scan (pnpm rubric --once)" "$PNPM" rubric --once

# Vault NAV snapshots for the scout's Lane A (vault allocation): HLP NAV / apr /
# flow-free drawdown -> vault_snapshots. Read-only HL + Supabase-write; NEVER
# trades. Rides this tick (no separate cron) — NAV moves slowly so 5-min is ample.
run_step "vault watch (pnpm vault-watch --once)" "$PNPM" vault-watch --once

# Per-lane scorecard snapshot for the cockpit Scout tab (directional + vault + carry
# benchmarks -> lane_scorecards). Read-only HL + Supabase-write; NEVER trades.
run_step "scout lanes (pnpm scout:lanes)" "$PNPM" scout:lanes

# Funding-veto study archive: snapshot HL predictedFundings on the last tick before
# each 8h funding boundary (07:55, 15:55, 23:55 UTC). Appends to a gitignored file
# under data/backups/hyperliquid-study/ (kept across update.sh pulls). Read-only HL.
# Check it on the NAS with scripts/nas-doctor.sh.
case "$UTC_H" in 07|15|23)
  if [ "$UTC_M" -ge 55 ]; then
    run_step "funding-veto capture (pnpm study:funding-veto --capture)" "$PNPM" study:funding-veto -- --capture
  fi ;;
esac

# --- Prod crons (Vercel Hobby caps Active CPU, so poke only when needed) ---
# pnpm cron:nas pokes the reconcile every tick, and skips the auto-exit poke while
# the book is confirmed flat. Same CRON_SECRET, kept OUT of git.
SECRET="${AUTO_EXIT_CRON_SECRET:-}"
[ -z "$SECRET" ] && [ -f "$REPO/.auto-exit-secret" ] && SECRET="$(cat "$REPO/.auto-exit-secret" 2>/dev/null | tr -d '\r\n')"
if [ -n "$SECRET" ]; then
  export AUTO_EXIT_CRON_SECRET="$SECRET"
else
  log "-> no AUTO_EXIT_CRON_SECRET env and no $REPO/.auto-exit-secret file: Vercel pokes will be skipped"
fi
# The tick-start minute keeps the hourly auto-exit probe in its window on a slow tick.
export NAS_TICK_UTC_MINUTE="$UTC_M"
run_step "prod crons (pnpm cron:nas)" "$PNPM" cron:nas

if [ "$ERR" -eq 0 ]; then
  log "=== tick done (ok) ==="
  hc ""
else
  log "=== tick done (with errors) ==="
  hc "/fail"
fi
