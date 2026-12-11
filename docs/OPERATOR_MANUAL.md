# Operator Manual — what runs where, and what YOU run

The one-page answer to "which box runs what": four runtimes, each with a distinct job.
Live/paper status: see the banner in the root [CLAUDE.md](../CLAUDE.md).
Design docs: [ARMED_LADDER_ARCHITECTURE.md](./ARMED_LADDER_ARCHITECTURE.md) ·
[LADDER_OPERATOR_RUNBOOK.md](./LADDER_OPERATOR_RUNBOOK.md) (switches, watcher, env) ·
[LADDER_DESK_PLAYBOOK.md](./LADDER_DESK_PLAYBOOK.md) · [LIVE_AUTO_EXIT.md](./LIVE_AUTO_EXIT.md).

```
DESKTOP / office box (you + Claude)   NAS (always-on, no keys)         CLOUD
───────────────────────────────────   ────────────────────────         ─────
ad-hoc skills (pnpm skill:*)          pnpm trader-watch (daemon)       Vercel prod: the app +
weekly desk retro                     pnpm scout:watch (triggers,        EXECUTORS (agent key lives
authoring/reviewing ladders             exit checks, pokes the           ONLY here; all real orders)
dev / validate / deploy                 prod crons, 10 min)            cron-job.org → ladder-watch ~2min
                                      crontab: nas-watch.sh every      healthchecks.io → dead-man alert
                                        5 min (health, rubric, vault,  Supabase → shared DB/realtime
                                        scout lanes, then pokes
                                        auto-exit + reconcile)
                                      Monday desk-retro reminder
```

**The rule that explains everything:** the HL agent key exists ONLY in Vercel prod env.
Desktop and NAS can *ask* (poke an endpoint, write a row); only Vercel can *sign*. A stolen
NAS or desktop cannot move money.

---

## 1. Cloud — runs itself (verify occasionally, touch never)

| Thing | Job | If it dies |
|---|---|---|
| **Vercel prod** (cockpit at `hl.iamrossi.com` behind Access; the cron and agent callers use `hyperliquid-rouge.vercel.app`) | The cockpit UI + every executor: ladder fire path, auto-exit executor, reconcile. Holds `HL_AGENT_PRIVATE_KEY` and the ladder switches (see the runbook, "The three switches"). | Nothing fires; resting HL stops still protect open positions. |
| **cron-job.org** | Pokes the ladder watcher every ~2 min. Details: runbook, "The watcher". | Ladders stop firing → **healthchecks.io pages you** (~13 min). |
| **healthchecks.io** | Dead-man's-switch on the ladder-watch pings. | You lose the dead-watcher page; check cron-job.org history manually. |
| **Supabase** | The shared DB + realtime the cockpit renders from. | Cockpit goes stale; HL-side stops unaffected. |

**Cloudflare Access (P1.9).** The cockpit is served on `hl.iamrossi.com` behind its own
Access application (Tony's email, one-time PIN). Vercel Hobby cannot protect the production
`*.vercel.app` URL, so `src/proxy.ts` checks the Access JWT on every request. The rules are
in `src/lib/infrastructure/auth/access-gate-business-logic.ts`. Production env:

- `HL_ACCESS_MODE`: `off` (unset), `report` (log each failed check as `[access] ...`, refuse
  nothing) or `enforce` (API calls and build files under `/_next/` get 403, and a page on
  another host goes to the same path on `hl.iamrossi.com`). An unknown value means `enforce`.
  The check runs on `/_next/static` because the client JS holds the Supabase anon key. Do not
  roll production back to a deployment older than d09d2d5: an older build serves that JS on
  the `*.vercel.app` URL with no check.
- `HL_ACCESS_AUD`: the AUD of the hl Access application.
- `HL_ACCESS_ADMIN_EMAILS`: the allowed sign-in emails, comma-separated.
- `HL_ACCESS_HOST`: optional, default `hl.iamrossi.com`.

The check skips `/api/cron/*`, `/api/agent/action` and `/api/agent/arm-tail`: those keep their bearer secrets, and
their callers keep using the `vercel.app` URL. The PIN gate stays as a second layer.
Under enforce, `/api/cockpit/risk-exit` takes only a signed-in browser: its cron-bearer path
no longer works from outside (no machine calls it today). No script calls a checked
route; `review-ladder` reads the resting stop straight from HL.

If the cockpit returns 503 to every request under enforce, the proxy cannot load the Access
keys. The HL stops and the exempt crons still run. Set `HL_ACCESS_MODE=off` in Vercel
production and redeploy, then find the cause.

**Cron heartbeats.** The auto-exit and reconcile routes write `scout_heartbeat` rows
(`source` = `auto-exit-cron` and `reconcile`). The ladder-watch tick pages Discord when a
row is older than 30 min (re-page at most every 6h). `desk-review` also flags them STALE.
The reconcile route also writes `reconcile-ok`, but only on a run that healed: the
reconcile and the fill backfill both completed, on a fresh HL read, with every fill
booked. The tick pages RECONCILE DEGRADED when `reconcile` is fresh but its last run came
30+ min after the last `reconcile-ok`, so one skipped run does not page. The watchdog
seeds an absent `reconcile-ok` row, and the first degraded run after an outage of 30+ min
moves it up to now, so the outage does not count as degraded. A second degraded episode
within 6h of a page stays quiet.
The Scout tab shows only the scout rows (`scout-watch`, `scout-cycle`).

**Monthly spot-check:** healthchecks.io shows green · cron-job.org history shows 200s ·
`vercel logs hyperliquid-rouge.vercel.app | grep ladder-watch` shows 200 not 401 · the
`reconcile` and `auto-exit-cron` heartbeat rows are fresh.

## 2. NAS — always-on plumbing (start once, survives reboots)

The NAS is a *scheduler + feed box*. It holds a poke-only bearer (`AUTO_EXIT_CRON_SECRET`,
in the env or the repo file `.auto-exit-secret`), never admin or signing keys. NAS loops
launch Node 24 via `ops/node-env.sh` (see `services/trader-watch/README.md`).

**Crontab (already installed; the reference):**
```cron
*/5 * * * * /volume1/home/admin/hyperliquid/scripts/nas-watch.sh >> /volume1/home/admin/hyperliquid/logs/nas-watch.log 2>&1
```
The installed line on 2026-12-06 writes `nas-watch.log` at the repo root instead.
`scripts/nas-doctor.sh` reads the newer of the two, and `nas-watch.sh` trims either
one to its last 5 MB when it passes 20 MB.
One `nas-watch.sh` tick runs these steps (see the script header):
1. `pnpm watch --once`: health/P&L snapshots + alerts (incl. the time-stop advisory).
2. `pnpm rubric --once`: opportunity scan + position reviews + `market_snapshots`.
3. `pnpm vault-watch --once`: vault NAV snapshots for the scout lanes.
4. `pnpm scout:lanes`: per-lane scorecard snapshot for the Scout tab.
5. `pnpm cron:nas`: pokes `/api/cron/reconcile-positions` with the bearer, then pokes
   `/api/cron/auto-exit` unless the reconcile ran with no skip and no live position is open.
   Then it stamps the auto-exit heartbeat itself, except on the first tick of each hour,
   which pokes anyway so a broken route still pages. On a failed poke it marks both
   heartbeats `nas-poke-failed`, so `scout:watch` pokes instead. Vercel Hobby caps
   Active CPU at 4 hours a month (hit 2026-11-22).

- **auto-exit**: the Layer-1 risk-exit detector. LIVE in production; the kill-switch is
  `AUTO_EXIT_ENABLED`. See [LIVE_AUTO_EXIT.md](./LIVE_AUTO_EXIT.md).
- **reconcile-positions** — keeps cockpit positions in lock-step with the REAL HL account
  (manual closes in the HL app, liquidations, partials), and backfills exchange-side
  fills into the `fills` ledger (dedupe by `hl_order_id`, 0036). Never trades.

**Two pokers.** `scout:watch` on the office box ALSO pokes both routes every 10 min with
`AUTO_EXIT_CRON_SECRET` from its `.env.local`. Either poker alone keeps the routes alive.

**Long-lived daemon:**

| Command | Job | Why you care |
|---|---|---|
| `pnpm trader-watch` | Polls top-rated leaders' HL positions → writes `leader_positions` / `leader_actions`. | **The leader guard depends on this feed.** If it's down, a `leader_address`-tagged ladder can't auto-disarm on a leader exit (the guard fails safe: it never disarms blind — you just lose the protection). |

**After a NAS reboot:** confirm crontab is live (`crontab -l`) and the daemon is up
(`pgrep -f trader-watch`).

## 3. Desktop / office box: where YOU (and Claude) work

**Scout daemon:** since 2026-11-23, `pnpm scout:watch` runs on the NAS from root's
crontab as admin (`ops/nas/install.sh`; steps and rollback in
`services/scout-watch/README.md`, "Run it on the NAS"). It writes triggers to Supabase `scout_triggers`, runs
exit enforcement, and pokes the prod crons. Its NAS `.env` sets
`SCOUT_CONSUMER_INTERVAL_MIN=0`: since 2026-11-24 the HTPC runs the scout consumer
(`scripts/scout-headless.sh`, the Sonnet step) from a 5-minute systemd timer
(`ops/htpc/README.md`). **Run one consumer only:** two consumers can both open on the
same directive. Consumer liveness is
the `scout_heartbeat` row `source='scout-cycle'`. The office box runs no always-on job, so it can sleep at night. Never start a second
scout-watch on it: two copies double-write.

**Timers:** the NAS sends the Discord ping on Mondays at 12:57 New York time that the
weekly retro is due (`ops/nas/install.sh install-retro`). The office
`desk-retro-reminder.timer` is off and stays only as a rollback. Per-event straddle prep timers (`<event>-prep.timer`) are installed per event.

**Ad-hoc skills (run in a Claude session or a terminal).** The full roster is the Skills
section of the root [CLAUDE.md](../CLAUDE.md). The commands you run most:

| Command | When |
|---|---|
| `pnpm skill:analyze-market --coin X` | Before any thesis — regime/divergence read. |
| `pnpm skill:analyze-traders --addresses 0x…` | Before copying any wallet (INSUFFICIENT_HISTORY gate). |
| `pnpm skill:review-ladder --equity <usd>` | **Before every arm** + any time you want the 0/10 scorecard on armed/draft ladders. |
| `pnpm skill:ladder-expectancy` | After any ladder closes (the weekly run is part of `desk-retro`). |
| `pnpm rubric` | Refresh `rubric_scores` (feeds the review-ladder thesis pillar). |
| `pnpm skill:assess-health / advise-exit / open-position / run-session` | Position management lane (all confirm-gated). |
| `pnpm skill:agent-action` | Scoped live action from the agent's machine: tighten a stop, close reduce-only or place a take-profit, after the operator's yes (ADR-0009). Needs `AGENT_ACTIONS_ENABLED` and `AGENT_ACTION_TOKEN` in production. |
| `pnpm skill:arm-tail` | The desk agent arms one draft tail-lane ladder when every check passes (ADR-0010). Needs `AGENT_ARM_ENABLED` and `AGENT_ARM_TOKEN` in production, and `AGENT_ARM_TOKEN` in the agent's `.env.local`. Turn `AGENT_ARM_ENABLED` off to withdraw the authority. |
| `pnpm perf:report --since last-retro --md` | Lane performance report (the Lanes tab shows the same data). |
| `pnpm perf:marker propose --kind … --title … --write` | Propose a change marker. **Only a marker you confirm splits lane statistics:** confirm it in the Lanes tab change log (admin PIN). |
| `pnpm env:pull` | Refresh `.env.local` from Vercel (after env changes). |

**Dev loop:** see Build & Validation in the root [CLAUDE.md](../CLAUDE.md). Deploy = push
to `main` (Vercel auto-deploys).

**CI does not gate deploys yet.** GitHub Actions runs `pnpm validate` on every push and
PR, but Vercel deploys on push whatever the result. To gate, configure Vercel's
**Ignored Build Step** to skip the build unless the `Validate` check passed, or make
`Validate / validate` a required check and deploy only from a protected `main`.

**Remember (dev gotchas):** local `.env.local` has NO signing key, NO ladder flags and no
`TRADING_MODE` (so local runs resolve to paper). You can author/review ladders from the
desktop, but arming/firing is prod-only. `localhost:3000` is iamrossi.com, not this app.

## 4. The rituals (the part that makes money)

| Cadence | Do |
|---|---|
| **Before any new ladder** | `analyze-market` → (if copy) `analyze-traders` → author draft (playbook §2) → `review-ladder` until RISK ≥ ~7, no blockers → arm in the cockpit (typed phrase). Tag copy trades with `leader_address`. |
| **Daily-ish (2 min)** | Cockpit glance: armed ladders' distance-to-trigger, open positions' health, any Discord alerts (leader-exit disarm / expiry page / time-stop / stale heartbeat). |
| **Weekly (Mondays)** | Run the `desk-retro` skill (`.claude/skills/desk-retro/SKILL.md`). It bundles the scout review, shadow replay, ladder expectancy, the discard vet and `perf:*`. Confirm healthchecks green. |
| **Monthly** | Spot-check the cloud row (§1). Rotate secrets if due (see below). |

**Secret rotation.**
- `LADDER_CRON_SECRET`: update the cron-job.org request header to match.
- `AUTO_EXIT_CRON_SECRET` (bearer for auto-exit + reconcile): update BOTH pokers, the NAS
  `.auto-exit-secret` file AND `.env.local` on the scout box, then restart `scout:watch`.
  A stale NAS secret once left both routes dead for six weeks.
- After any rotation, check that the `reconcile` and `auto-exit-cron` heartbeats refresh.
- Supabase keys (`HL_TRADERS_SUPABASE_SECRET_KEY`, the publishable key): five places hold
  them. Update and check each one before you turn off an old key in Supabase:
  1. The Vercel project env (Production and Preview), then redeploy.
  2. `.env.local` on the desk.
  3. The NAS checkout and its `.env.local` (trader-watch, research worker, scout-watch,
     `nas-watch.sh`, `nas-rerank.sh`). Run each `services/<name>/update.sh` as admin, then
     `ops/nas/install.sh check`.
  4. The HTPC checkout and its `.env.local` (the scout consumer, `ops/htpc/README.md`).
     Pull it too: on 2026-12-06 an old HTPC checkout still read the legacy key, and
     every scout tick failed for 1.6 hours.
  5. The cron-job.org callers need no key, but check that ladder-watch still gets 200.

**Read-only viewer access.** A second PIN, `VIEWER_PIN`, lets a person see the whole
cockpit (positions, ladders, performance, lanes, scout, traders) and change nothing.
A viewer session gets a "READ-ONLY" banner and no action controls. The server is the real
control: every mutating route calls `verifyAdminAuth`, which refuses a viewer session.
`tests/lib/api/viewer-deny-by-default.test.ts` fails if a non-GET route accepts a viewer.
A viewer may call only 13 cockpit read routes and the two market-data proxies
(`/api/hl/candles`, `/api/hl/regime`), all GET.
A viewer does not see the approval popup, so a viewer does not see pending previews. A
viewer also gets no favourite, follow, copy, stage, mirror or vet controls in the trader
views.

To give access:
1. Make a new PIN. Use at least 12 random characters. Do not reuse `ADMIN_PIN` or
   `ADMIN_SECRET`: the app ignores a `VIEWER_PIN` that equals either of them.
2. In the Vercel dashboard, open the project, then Settings → Environment Variables. Add
   `VIEWER_PIN` for Production only. Mark it Sensitive.
3. Redeploy production. Vercel applies a new variable only to a new deployment.
4. Send the PIN to the viewer through a private channel, for example a password manager
   share or Signal. Do not post it in a group chat or an email thread.
5. The viewer opens `/cockpit` and types the PIN at the PIN gate.

To revoke access, remove `VIEWER_PIN` or change its value, then redeploy. The viewer
session token carries a hash of the PIN, so the change ends every open viewer session at
once. A rotation of `ADMIN_SECRET` also ends every session, the admin session included.
The login route shares the per-IP rate limit with the admin login.

## 5. Emergency card

This is the canonical emergency card for the whole desk.

| Want | Do |
|---|---|
| **Stop ALL autonomous firing NOW** | Vercel env → `LADDER_AUTOFIRE_ENABLED=false` (fire path re-checks every fire). Armed ladders stay armed but nothing fires. |
| Stop ONE ladder | Cockpit → Ladders → row → **Disarm**. Disarm stops future fires; it does NOT cancel resting orders (stops stay on the position). |
| Stop the auto-exit | Vercel env → `AUTO_EXIT_ENABLED=false`. |
| Flatten a position | Cockpit **Safe-Exit** button (always armed with a fresh plan), or the HL app directly — reconcile will resync the cockpit. |
| Watcher dead? | healthchecks.io page → check cron-job.org history → check Vercel logs. |
| Something fired that shouldn't | Read `ladder_fires` + the detail modal; every fire re-validated the full guard stack server-side — the audit trail is in the DB. |
