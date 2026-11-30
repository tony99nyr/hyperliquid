#!/bin/sh
export PATH="/volume1/home/admin/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
# scout-headless.sh — the ZERO-BABYSITTING scout consumer (C2, 2026-07-03).
#
# One cycle: deterministic snapshot (--json) → a headless cheap-model decision
# (`claude -p`, Sonnet) → strict-JSON execution (scout:trade --from-json, PAPER-ONLY
# hard guard).
#
# SCHEDULING: `pnpm scout:watch` now runs this EMBEDDED (every
# SCOUT_CONSUMER_INTERVAL_MIN, default 30 — one supervised process, no cron
# needed). A standalone cron on any box still works too (the trigger sink is the
# Supabase table, so any box sees the same queue):
#   */30 * * * *  cd /path/to/hyperliquid && ./scripts/scout-headless.sh >> ~/.hl-scout-headless.log 2>&1
# DO NOT run BOTH consumers: the consumed_at claim only covers the TRIGGER queue —
# breakout DIRECTIVES (htfTrend/compression, b03fa6c) are recomputed in every
# snapshot, so two consumers can BOTH open on the same directive (the per-lane entry
# cooldown in scout-trade narrows but does not close the race). One consumer only.
#
# The model NEVER sees a shell; it receives the snapshot + playbook as text and must
# reply with ONE JSON object: {"action":"open"|"close"|"stand-down", ...} — anything
# malformed is rejected by parseScoutDecision and NOTHING trades. Most cycles should
# be stand-downs; that is the system working, not failing.
#
# AUTH POLICY (operator rule): the claude CLI runs on the operator's SUBSCRIPTION
# (one-time `claude` login on the box; credentials live in ~/.claude). NEVER set
# ANTHROPIC_API_KEY for this — API billing is not allowed on this desk.
# Cron PATH is minimal: set CLAUDE_BIN to the absolute path if `claude` isn't found
# (find it with `which claude` in an interactive shell; often ~/.npm-global/bin or
# $(npm prefix -g)/bin).
# POSIX sh (busybox ash on the ASUSTOR NAS — no bash there). pipefail is
# supported by busybox ash but guarded for strict-POSIX shells; the bash-only
# ERR trap is gone (set -e still aborts on any failure, and the dead-man ping
# at the tail only fires on full success, so failures page via the missed ping).
set -eu
(set -o pipefail) 2>/dev/null && set -o pipefail || true
cd "$(dirname "$0")/.."

SNAPSHOT="$(pnpm --silent scout:cycle -- --json)"
PLAYBOOK="$(cat docs/scout/playbook.md 2>/dev/null || echo '(no playbook yet)')"

PROMPT=$(cat <<EOF
You are the autonomous PAPER scout (see .claude/skills/scout/SKILL.md — cheap-model lane,
paper-only). Below are your decision snapshot (JSON) and your playbook. Decide ONE action
for this cycle. Rules: manage open positions before opportunities; respect the circuit
breaker (halted => never 'open'); a degraded feed => never 'open'.
SCOUT_HTF_DETERMINISTIC=${SCOUT_HTF_DETERMINISTIC:-false}.
When SCOUT_HTF_DETERMINISTIC=true, the daemon owns htf-trend entries. Do not propose
an htf-trend open. The model can only veto those entries through the separate veto review.

DIRECTIVE PRIORITY (frozen pre-registrations — see snapshot.laneRules): if
snapshot.htfTrend[].breakout or snapshot.compression[].breakout is non-null and NO
position is open on that coin, ENTERING per that directive (its lane, setupType, side,
stopFrac) IS the default action — these are mechanical frozen rules, not judgment calls;
standing down through one requires a concrete disqualifier (breaker halted, degraded
feed, already positioned, episode already traded) stated in your note. With multiple
directives, take ONE this cycle (prefer the strongest breakout); the rest wait for the
next cycle. Absent any directive, stand-down is the correct answer most cycles.
SIZING: use the directive's suggestedRiskUsd (vol-normalized policy, 08-24) when a
directive carries one; otherwise ~8. NEVER more than 15 (executor-clamped). The
forward test measures expectancy in R; oversizing only trips the paper breaker and
ends the test early.
Killed lanes — directional, reversion, trend-follow, leader-follow, compression-straddle — can NEVER be
opened (the executor refuses them).
EVENTS: snapshot.events lists scheduled macro prints (FOMC/CPI/Jackson-Hole class).
Within 48h before one, and for 4h after it, the executor REFUSES directional opens
(blackout). An event with a negative hoursOut printed that long ago. Within 24h BEFORE a print,
PREFER closing open directional positions — a binary print is a coin-flip on a
mechanical lane's edge and does not belong in the forward test.
EVERY snapshot.events entry gates entries, also one whose note says Awareness only
(PCE, NFP, PPI): that note is about the live straddle drafter, not about the blackout.
When an event has entryBlackout true, do NOT send a directional open. A close, a
propose or a stand-down is still allowed.
HTF-TREND EXITS: an htf-trend position has three exits. (1) Its stored stop is hit.
(2) The 10-day channel daily close is hit. (3) A snapshot.events print is within 24h
ahead. The daemon normally runs (1) and (2); close on them yourself when the position
is still open after one is hit. The executor REFUSES any other close of an htf-trend
position: a rubric badge change, a GO-drop, a health score or a profit level is not an
exit of this lane. snapshot.refusedCloses lists the closes that the executor refused in
the last 24h: do not send one again unless one of the three exits now applies.
PORTFOLIO: max 2 same-direction positions across BTC/ETH/SOL/HYPE (they move as one
beta bet) — the executor refuses a third; pick the strongest directive, not all of them.

Reply with EXACTLY one JSON object on a single line, no prose, one of:
{"action":"stand-down","note":"<why>"}
{"action":"open","coin":"ETH","side":"buy|sell","riskUsd":8,"stopFrac":0.03,"leverage":3,"lane":"htf-trend|breakdown-short|reclaim-long|vault|carry","setupType":"donchian-20-10|rubric-crossing|whale-conviction|carry|other","regime":"<one word from the snapshot regime>","thesis":"<the hypothesis being tested>"}
{"action":"close","coin":"ETH","sessionId":"<from snapshot positions>","hypothesisId":"<if known>","fraction":1,"note":"<why>"}
{"action":"propose","coin":"HYPE","title":"<short specific headline>","body":"<the concrete ladder amendment + the evidence: stall/health/tape numbers>","proposalKind":"exit|bank|stop-tighten|disarm|widen-target","paramPx":63.4}

proposalKind makes your advice SCORABLE: a resolver later computes "would acting on it
have helped?" against what actually happened, and your counterfactual track record is
the only path to more authority. 'exit'/'bank' = get out/take profit at the current
mark; 'stop-tighten' REQUIRES paramPx (the new stop). Omit proposalKind only for pure
observations (scored as unscorable 'info').

The propose action is the STEWARD lane: advisory-only review of the LIVE BOOK section
(you can never touch live positions/ladders — a proposal pages the operator on Discord).
Use it when the snapshot's STEWARD REVIEW DUTY finds 2+ signals that a live trade is
turning out of (or into) favor. Repeat titles within 2h are deduped — new evidence
needs a NEW title.

SNAPSHOT:
$SNAPSHOT

PLAYBOOK:
$PLAYBOOK
EOF
)

# stderr stays VISIBLE (expired auth / missing CLI must show up in the cron log).
# Strip markdown code fences (a fenced reply would fail parse every cycle) and take the
# last non-empty line — anything malformed is rejected by parseScoutDecision (no trade).
CLAUDE_BIN="${CLAUDE_BIN:-claude}"
# Desk policy: subscription only. The daemon loads .env.local into its env, so drop
# any API key here, right before the model call.
unset ANTHROPIC_API_KEY
# Extract the JSON object robustly: strip code fences, then take the LAST line that
# actually begins with '{' (the model intermittently appends a trailing prose line
# after the JSON — a blind `tail -1` grabbed the prose and failed to parse, ~1/3 of
# cycles). grep for the JSON line, not the last line.
RAW="$(printf '%s' "$PROMPT" | "$CLAUDE_BIN" -p --model sonnet | sed 's/^```.*$//')"
DECISION="$(printf '%s' "$RAW" | grep -E '^[[:space:]]*\{' | tail -1)"
# Fallback when the grabbed line is NOT a self-contained object: empty (JSON split
# across lines) OR it doesn't end in '}' — which is exactly what a PRETTY-PRINTED reply
# produces: the last line beginning with '{' is a lone opening brace that fails to parse
# every cycle (review D-MED). Collapse newlines and take the last {...} object so
# parseScoutDecision gets one object. Whitespace-strip before the end-check so a trailing
# space on a complete object doesn't spuriously trip the fallback.
case "$(printf '%s' "$DECISION" | tr -d '[:space:]')" in
  *'}') : ;; # ends in '}' → looks like a complete object, keep it
  *) DECISION="$(printf '%s' "$RAW" | tr -d '\n' | grep -oE '\{.*\}' | tail -1)" ;;
esac
echo "[scout-headless] decision: $DECISION"
# An empty decision hides the cause (the CLI printed an error text, or nothing). Log
# the start of the raw reply: it is model or CLI output, on one line, 300 characters.
if [ -z "$DECISION" ]; then
  echo "[scout-headless] no JSON object in the reply. Raw reply starts: $(printf '%s' "$RAW" | tr '\n' ' ' | cut -c1-300)"
fi
pnpm --silent scout:trade -- --from-json "$DECISION"

# Dead-man ping (healthchecks.io or similar): silence past the grace period pages
# the operator even if this whole box dies. Optional — unset env is a no-op.
# SEMANTIC (deliberate): the ping fires only when the WHOLE cycle succeeded
# (set -e means any failure above skips it) — a crashing claude CLI, a parse
# reject, or a scout-trade error ALSO pages via the missed ping.
if [ -n "${SCOUT_HEADLESS_HEALTHCHECK_URL:-}" ]; then
  curl -fsS -m 10 --retry 2 "$SCOUT_HEADLESS_HEALTHCHECK_URL" >/dev/null || true
fi
