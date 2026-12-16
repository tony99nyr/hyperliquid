# Armed Ladder — Agent Coding Guidelines

**Read this before modifying any `src/lib/ladder/**` file, the ladder API routes, the
watcher, or the ladder UI.** This is the one autonomous money-moving subsystem in the
cockpit: an operator arms a multi-rung plan, a deterministic watcher fires each
pre-authorized rung when its trigger hits on a *completed* candle. A bug here can move
real money with no human in the loop. Default to fail-closed; when in doubt, **skip,
never fire**.

For the design rationale + roadmap see [docs/ARMED_LADDER_ARCHITECTURE.md](../../../docs/ARMED_LADDER_ARCHITECTURE.md).
For operating it (arm/fire/disarm, env flags, the cron watcher) see
[docs/LADDER_OPERATOR_RUNBOOK.md](../../../docs/LADDER_OPERATOR_RUNBOOK.md). The decision that
an arm pre-authorises autonomous live fires is
[ADR-0008](../../../docs/adr/0008-autonomous-armed-ladders.md). This file is the canonical home
for the fire guard stack.

## Status
**Shipped + LIVE.** Live/paper status for the whole desk: the root `CLAUDE.md` banner.
Live-proven: single-rung `open` (2026-06-29), `reduce`, breakeven `stop_move`, multi-rung
`add` + the add-coverage gate and `'trail'` stop moves (2026-08-19, ladder `8c9573f2`).
Still never filled live: take-profit brackets (`targetPx`).

**A paper ladder never fires.** Ladders fire on the PRODUCTION Vercel deployment, and the
mode-match guard fires only ladders whose `mode` matches it. A `mode: 'paper'` ladder just
sits, so a real ladder MUST be created `mode: 'live'`. The still-paper subsystem is the
*scout*, not ladders.

## The pieces (canonical locations — don't duplicate)

| File | Role |
|---|---|
| `ladder-types.ts` | The shared shape (mirror of migration 0023). ONE contract for persistence, evaluator, routes, watcher, UI. |
| `ladder-trigger-evaluator.ts` | **PURE, authority-free.** `evaluateLadderRungs` → `{rungId, conditionMet, reason}` and nothing else. Holds zero execution authority by design. |
| *(stop_move rungs)* | Action `stop_move` (0035): when its price trigger fires, ratchet the position's RESTING stop to `triggerMeta.moveTo` (price, `'breakeven'` = live avg entry, or `'trail'` + `trailDistancePx` = follow the mark per completed candle, only-tighten, rung stays pending; or `'swing4h'` = the structural trail, see its row below). RISK-REDUCING ONLY: arm validates the destination is on the protective side of the trigger; fire re-verifies vs the fresh mark AND the resting stops (long only raises, short only lowers), places the NEW full-size stop BEFORE canceling the old (never unstopped; both reduce-only). An add rests its own stop, so "tighter" is judged against the price at which the rows cover the WHOLE position (`ladder-stop-cover-business-logic.ts`), and the move then cancels every row that is not tighter than the new stop: one move leaves one governing stop. A tighter partial row stays. The move reads the stop rows FIRST and the position size SECOND (an add that fills between the two reads is then in the size, never only in the rows), and it cancels nothing until a read shows the new stop resting at the full size. Keep that order. Paper simulates via the advisory stop column. Zero worst-case contribution in the risk read. |
| `ladder-swing-trail-business-logic.ts` + `ladder-swing-trail-service.ts` | The LIVE structural trail (`stop_move` with `moveTo: 'swing4h'`, 2026-12-15). The rule is the frozen shadow exit `swing4h-v1`: the stop moves to each confirmed 4h swing (two bars on each side) on the 4h bars that opened after the fill of this ladder's own open. The pure module calls the decision ledger's own `trailedStop`; never copy or edit that function here. The service reads before the claim (guard 5f) and never places an order. Fail closed: a gap, a late or stale feed, an off-grid, malformed or conflicting bar, no filled open of the rung's side, a swing at or through the mark, or a position of the other side leaves the resting stop alone and spends no claim. A stale feed, or a bar fault more than 10 min after the 4h close, pages `STOP MOVE BLOCKED` (once per rung per 30 min). Before a move, the account fills since the open must show the fill that opened the held position within 3 min of this ladder's open claim (`heldPositionOpenedAtMs`), and the bars are then counted from that real fill time: the rung can stay pending after its campaign ended, and it must never trail a later position of another lane on old bars. Such a position ends the rung (`skipped`); fills that do not read in full move nothing. LIVE only (a paper ladder skips `swing-trail-live-only`). The rung stays pending; a flat position ends it. Give the rung a price trigger that is met while the position lives (the level of the open's own stop), or the trail pauses while the price is on the wrong side of the trigger. Terms: `docs/scout/PREREGISTRATION_tail-live-trail.md`. |
| *(activation window)* | `ladders.active_from` (0034, nullable): an ARMED ladder's triggers evaluate only inside `[active_from, expires_at]` — arm an event straddle hours early, it goes hot at the window. PURELY RESTRICTIVE (watcher skips + fire path refuses `before-active-from`, ladder stays armed). `momentumConfirm` on price OPEN/ADD rungs = entry filter: fires only when `momentum-stall-<side>` ≤ momentumMaxFlips (default 0); missing data fails closed. An OPEN/ADD rung may also carry `triggerMeta.entryDeadlineMs`: after it the rung can no longer enter, while the ladder stays armed to manage a fired entry (guard 3b). The event-straddle template sets it to print + 120 min. |
| `ladder-momentum-service.ts` | Publishes the momentum-stall composite (pure math in `src/lib/health/momentum-stall-business-logic.ts`) as snapshot indicators `momentum-stall-long`/`-short` (0–3 flipped signals: volume fade, CVD non-confirmation, book-against). **Indicator rungs are EXIT-ONLY** (arm-time enforced: reduce/close, supported name, side-consistent; `SUPPORTED_INDICATOR_NAMES` = the two momentum names plus `htf-channel-exit-long`/`-short`) and support `triggerMeta.floorPx` — "exit on stall, but only beyond this price". Missing series data → indicator absent → evaluator fails closed. Funding triggers remain rejected at arm (nothing publishes them). |
| `ladder-htf-exit-business-logic.ts` + `ladder-htf-exit-service.ts` | Completed-DAILY read (by timestamp) feeding the indicators `htf-channel-exit-long`/`-short` (1 = daily close through the opposite 10-day channel). EXIT-ONLY, fail closed (late/gapped/thin feed, or the first 60 s after 00:00 UTC → indicator absent → no fire). Pure logic imports the frozen scout read `htfTrendRead`; never edit it here. Also serves the htf-trend drafter. |
| `ladder-risk-business-logic.ts` | **PURE** consent math: `computeLadderRisk` (no-netting worst-case w/ 10% stop slippage), per-(coin,side) liq, `addRiskCoveredByProfit`, `buildPreconditionSnapshot`/`hashPreconditionSnapshot`. |
| `ladder-arm-business-logic.ts` | **PURE** arm-readiness: `validateLadderForArm` (pyramiding guardrails), `resolveArmRung` (the canonical sizing), `ladderArmConfirmPhrase`. |
| `ladder-reanchor-business-logic.ts` | **PURE** draft re-price: `reanchorLadderRungs` scales every price level by (live mark / `ladders.anchor_px`, 0043) so a stale drafter draft arms instead of dying to the instant-fire guard. DRAFT-ONLY (`applyDraftReanchor` in the service refuses non-drafts and fail-closed-disarms on an arm race); a manual draft (null anchor) is refused — its levels are structural. Route: `api/cockpit/ladder/reanchor`. |
| `ladder-projection-business-logic.ts` | **PURE** display math: `projectRung`, `rungProximity`, `buildLadderChartLines`. UI-only — see the parity rule below. |
| `ladder-crud-service.ts` | Service-role draft creation and ladder reads (server-only). |
| `ladder-service.ts` | Stable public exports and state transitions: `armLadder` (race-safe), `claimRungFire` (atomic dedupe), `setRungStatus`, `markLadderDone`, `disarmLadder`. |
| `ladder-fire-service.ts` | **The one money-moving site.** `performLadderRungFire` = the guard stack below. |
| `ladder-watch-service.ts` + `ladder-watch-business-logic.ts` | The tick: load armed → build completed-candle snapshots → evaluate → fire met rungs. A fire that throws is recorded as a skip: the other ladders still fire, and the rest of that ladder waits for the next tick. The cron route then pings the healthcheck `fail` (`fireErrors`), because a throw after the claim can follow a real fill, and `ladder-fire-threw-alert-service.ts` posts one Discord line that names the ladder and rung (once per rung per 30 min on an instance). |
| `ladder-flags.ts` | The two kill-switches, the drafter alert flags (reversion, trend, runaway, htf-trend, listing-short), the htf-trend auto-arm flag + the cron secret resolver. |
| `ladder-outcome-business-logic.ts` + `ladder-outcome-service.ts` | Lot-based outcome attribution for the expectancy ledger (`ladder-expectancy`, `pnpm ladder:backfill-outcomes`). |
| `ladder-leader-guard-*` | DISARM-ONLY: disarms a `leader_address`-tagged ladder when the leader exits. |
| `tail-lane-business-logic.ts` + `tail-lane-gate-service.ts` | The tail lane (`tail-campaign` title): **PURE** limits (`tailLaneOf`, `tailArmProblems`, `tailBreakerSkip`, `tailEntrySkip`) and the read-only gate service the fire path calls in 5b. Contract: `docs/LADDER_DESK_PLAYBOOK.md`, "Tail lane contract". The values are constants on purpose (no env), except the operator's pause review flag. |
| `trend-flip-guard-service.ts` + `trend-stance-service.ts` | DISARM-ONLY 8h-regime guard for trend-follow ladders, fed by the iamrossi stance API. It runs before each fire pass. It matches a trend ladder on the anchored title alone and checks the stance of each entry (open/add) rung's own coin, the same as guard 3c. A trend ladder with no entry rung is never disarmed: it has no entry thesis for a flip to end. A flipped ladder whose disarm throws stays armed, so the cron route passes it to `runLadderWatchTick` as `skipLadderIds` and that tick never fires it, and the guard posts one `DISARM BY HAND` alert per ladder per 30 min. The stance URL must be https (plain http only for localhost and 127.0.0.1). |
| `trend-entry-gate-business-logic.ts` | **PURE** guard 3c: `isTrendEntryRung` + `trendEntryPauseReason` (unreadable, absent or flipped stance → skip). Also home of `isRegimeFlipped`. |
| `trend-entry-held-business-logic.ts` + `trend-entry-held-alert-service.ts` | ADVISORY: one `⏸️ Trend entry HELD` Discord line the first time a met trend open/add is held for each reason (`trend-stance-flipped`, `trend-entry-overrun`; not `-unreadable` or `-absent`, which the debounced outage alert covers). At most 8 lines per message, up to 5 messages per tick. Sent by the watcher after the fire pass; the alerted keys live on the `trend-entry-held` scout_heartbeat row. |
| `ladder-expiry-alert-*` | Advisory pages: expiry approaching, and a residual live position at expiry. |
| `ladder-stop-hygiene-business-logic.ts` | **PURE** stop-placement checks (round numbers, recent wick extremes). |
| `htf-trend-alert-business-logic.ts` + `htf-trend-alert-service.ts` | The htf-trend drafter (flag `HTF_TREND_ALERT_ENABLED`, default OFF): one LIVE low-size draft per new daily breakout, drafting 00:01-03:00 UTC, entry deadline 04:00 UTC; the flag gates drafting only: housekeeping runs on every full tick, flag on or off (`runHtfTrendAlertCycle(now, { draft })`). Draft only by default. With `HTF_TREND_AUTO_ARM_ENABLED` (default OFF, ADR-0011, `htf-trend-auto-arm-*`) the cycle ARMS the draft it created in the same run when the persisted ladder is exactly the plan, the arm validation has no warning, the funding and a flat coin read, and the deadline is more than 5 min away; a refusal leaves the draft and says why in the ping. It never arms another draft. Its other write on an armed ladder is the `htf-trend-spent` disarm (15 min past the deadline; an entered ladder needs two flat account reads; each disarm pings Discord; an account read without `positionsListed` is unusable, so nothing is drafted or disarmed). Recognises its ladders by the exact full title. Residual: HL holds one position per coin, so the close rung closes any same-side position. Terms: `docs/scout/PREREGISTRATION_htf-trend-live.md`. |
| `listing-short-alert-business-logic.ts` + `listing-short-alert-service.ts` | The listing-short drafter (flag `LISTING_SHORT_ALERT_ENABLED`, default OFF): one LIVE low-size short draft per new native perp. The entry is a TIME (`active_from` = first 4h boundary after the first funding hour + 24 h, entry deadline one hour later) and the cover is a TIME (close rung with `notBeforeMs` = entry + 6 days). Both price gates are always met on purpose, so the arm asks for the instant-fire confirmation. Draft only, never arms. The flag gates drafting only: on every full tick, flag on or off, it disarms its own spent armed ladders (`listing-short-spent`: never entered 15 min past the deadline, or entered and flat on two account reads), because the close rung would close any later short on the coin. With the flag on it also archives its own stale drafts. A coin is marked handled only after a final decision and a delivered ping. The handled coins live on the `listing-short` scout_heartbeat row; the first run stores the universe and drafts nothing. Dedupe is the exact title. It skips mixed-case coin names (the fire path reads marks by the upper-case name). Terms: `docs/scout/PREREGISTRATION_listing-short-live.md`. |
| `event-prep-alert-service.ts`, `price-alert-*`, `reversion-alert-*`, `runaway-alert-*`, `trend-alert-*` | Advisory alerts and auto-DRAFTERS run from the ladder-watch tick. Draft only, never arm; fail-soft. |

Routes: `api/cockpit/ladder/{route,[id],arm,disarm,fire-rung}` + `api/cron/ladder-watch`.
UI: `app/cockpit/components/ladders/{LaddersView,LadderBuilderModal,LadderDetailModal,LadderChart}` + `app/cockpit/components/ArmedLaddersPanel`.

## The fire guard stack — `performLadderRungFire` (memorize this order)

Every step is fail-closed; a failed check SKIPs (rung stays pending, retryable) or
auto-disarms. **Do not reorder, weaken, or short-circuit these.**

0. **`LADDER_AUTOFIRE_ENABLED`** — the belt-and-suspenders kill-switch at the seam (the route checks it first; this is the single enforcement point for *any* caller).
1. Ladder exists, `status='armed'`, not expired (else `disarmLadder('expired')`), not archived (else `disarmLadder('archived')`: an archived ladder is a discarded plan). `listLadders` never hides an armed row, so the watcher sees an archived armed ladder, expires or disarms it, and never evaluates it.
2. **`author='operator'`** — a scout ladder can NEVER fire (defense-in-depth with the DB CHECK).
   - 2b. **mode-match** — a deployment fires only its OWN mode's ladders (`(mode==='live') === (getTradingMode()==='live')`). Checked BEFORE the claim so the matching deployment still fires it.
   - 2c. **`LADDER_LIVE_ENABLED`** re-checked at fire (live kill-switch, not only at arm).
3. Rung exists + `status='pending'`.
   - 3b. **Entry deadline**: an `open`/`add` whose `triggerMeta.entryDeadlineMs` has passed skips `past-entry-deadline` (`entryGateClosed`, the same predicate the watcher uses to drop the rung before evaluation). Restrictive only: it never gates a reduce, close or stop move, a malformed deadline counts as closed, and no claim is spent. The ladder stays armed so the management rungs of an entry that fired in time keep working until `expires_at`. Do not disarm on it from rung status (see "Idempotency is the claim").
   - 3b2. **Scheduled exit**: a `reduce`/`close` whose `triggerMeta.notBeforeMs` is still in the future skips `before-not-before` (`rungBeforeNotBefore`, the same predicate the watcher uses to drop the rung before evaluation). Restrictive only: it can delay an exit, never cause one; a malformed time counts as "not yet"; no claim is spent. Arm validation allows it on reduce/close only, and only before the expiry. The exchange stop protects the position while the rung waits. A scheduled exit also never fires when its ladder has an open rung on the coin and none of them is `fired` (skip `scheduled-exit-own-entry-not-filled`): it must not close a position of another lane.
   - 3c. **Trend entry pause** (2026-11-29, operator-approved): an `open`/`add` on a trend-follow ladder (`isTrendLadderTitle`) fires only when the iamrossi 8h stance reads, has the coin, and has not flipped; else skip `trend-stance-unreadable`/`-absent`/`-flipped`. Restrictive only: no claim is spent, nothing is disarmed, exits and stop moves never wait. An outage pauses entries; it is still never a flip. The stance module caches a good read for 2 min and a failed read for 60 s, so a hung endpoint costs one timeout per tick. The title marks the ladder; each entry rung is checked against its own coin.
4. **Precondition re-check** — re-derive `hashPreconditionSnapshot(buildPreconditionSnapshot(...))` from *current* live state; any drift → `disarmLadder('precondition-drift')`. An unreadable live state (live + position-dependent) THROWS → skip `cannot-verify-precondition` (never a silent "no drift").
5. **Fresh uncached mark** fetched BEFORE the claim — a bad mark skips without burning the one-shot claim.
   - 5a. **Trend overrun:** a trend-follow `open` skips `trend-entry-overrun` when the fresh mark is already past the trigger of a pending add, reduce, close or stop_move of the same coin, beyond the open's own trigger (a late fill would fail the adds and run the reduces on the same tick). A trend `add` skips the same way on a pending reduce, close or stop_move beyond it (a later add does not count). A rung beyond the entry that already FIRED also spends the entry, whatever the price: a ladder that banked a reduce beyond an add never buys that add back (`isTrendEntryOverrun`). The watcher applies the same check to the completed close before it calls the fire path, because those rungs are met on that tick too.
   - 5b. **EXPOSURE GATES (live opens/adds only; risk-reducing rungs NEVER gated):**
     (i) the LIVE circuit breaker (`checkCircuitBreaker('live')` — unified-account equity =
     spot USDC + Σ uPnL; a daily-loss/drawdown trip skips `circuit-breaker:*`); (ii) the
     BOOK-HEAT ceiling (`bookHeatUsd` of all open positions + this rung ≤
     `LADDER_BOOK_HEAT_MAX_FRAC` × live equity (code default 0.10; prod value: runbook) → skip `book-heat-exceeded`).
     Both fail CLOSED on unreadable state (`cannot-verify-*`) and sit BEFORE the claim.
     A live `add` also reads its position before the claim. A stale, errored, or invalid-uPnL read
     skips `cannot-verify-add` and leaves the rung pending.
     **Tail lane (2026-12-05, operator-confirmed contract):** an `open`/`add` of a ladder whose
     title matches `tailLaneOf` (`<BTC|ETH|SOL> tail-campaign <long|short>`) takes the lane's
     limits IN PLACE OF (i) and (ii): `tailBreakerSkip` (10% daily halt, pause at $500 until
     `TAIL_LANE_PAUSE_REVIEWED=true`, stop below $100) and `tailLaneEntrySkip` (5% starter and
     campaign loss, 10% heat with pending entry rungs, one campaign, two adds, 3x gross; cost
     model: a 0.5% entry limit, 0.5% stop slippage, taker fees). A tail entry is sent with
     `limitPx` 0.5% beyond the mark, so the fill cannot be worse than the gate priced. The
     tail breaker also needs `stateVerified` from `checkCircuitBreaker` (state read and
     stored), or it skips. This is the ONLY place a ladder gets a looser limit than
     (i)/(ii), and only by that anchored title: never widen the match, and never route
     another lane through it. Every tail check fails closed before the claim. A tail open
     writes `campaignStartEquityUsd` into its fire detail; an add reads it back. An add also
     reads the open's planned `stopPx` from that detail and waits (`tail-add-stop-not-moved`)
     until the resting stop is tighter by 0.05% or more. The campaign loss cap of an add
     uses the lower of the account equity and (starting equity + the position's open profit
     + the losing HL fills of the coin since the open, `tailRealisedLossUsd`), so gains in
     another lane never widen it and no profit offsets a loss. The fills read is uncached
     (`fetchAllFills`); an errored, truncated or incomplete read skips with the rung pending.
   - 5d. **Stop-move reads (live `stop_move` only):** before the claim the fire path checks that the coin's position and resting stop read. A failed read, or an incomplete HL order row, skips `cannot-read-stop-move-state` with the rung pending, so the next tick retries, and pages `STOP MOVE BLOCKED` once per rung per 30 min. `fireStopMove` reads both again after the claim and acts on that fresh read.
   - 5f. **Structural trail read (live `stop_move` with `moveTo: 'swing4h'`):** in the same block as 5d, before the claim, `readSwingTrailStop` computes the stop that the frozen rule asks for. No move due → skip with no claim spent and no fire row (a quiet candle writes nothing). A failed read skips `cannot-read-stop-move-state`. The destination goes to `fireStopMove`, which re-reads the position and the stops after the claim.
   - 5e2. **Tail add claim (tail `add` only, task p42):** `claimTailAdd` inserts the unique key `tail-add:<ladderId>:<15m bucket>` (a marker, status `failed`), then reads both neighbour buckets and backs off when another rung of the campaign holds one. So at most one add of a campaign fires per candle, and two overlapping ticks cannot fire both adds against one campaign cap. A refused or unreadable claim skips with the rung pending. A reader that counts fire rows must leave both markers out (`isTailClaimKey`).
   - 5e. **Tail lane claim (tail `open` only):** just before the rung claim, `claimTailOpen`
     inserts the unique key `tail-open:<15m bucket>` into `ladder_fires` (status `failed`, a
     marker and not an order), THEN reads both neighbour buckets and backs off when another
     ladder holds one. Insert first, read second: of two racing ticks at least one sees the
     other, so two campaigns can never open. A refused or unreadable claim skips with the
     rung pending. A reader that counts fire rows must leave the marker out
     (`isTailClaimKey`; outcome attribution reads `filled` rows only).
6. **Atomic claim** via `claimRungFire` (`ladder_fires.dedupe_key` unique). `claimed=false` → skip `already-fired`. **OCO `open` rungs claim their whole group** through the `claim_oco_ladder_fire` RPC (migration 0045), so concurrent ticks can never fire both straddle legs. A **confirmed no-fill** open releases the group claim before outcome telemetry; a fill or unknown outcome keeps it. `releaseOcoClaim` keeps a claim if another open rung in the ladder fired or has a filled fire. Release failure raises a critical alert naming the dead straddle. **TRAIL stop_move rungs (`'trail'` and `'swing4h'`) claim PER COMPLETED CANDLE** (`:${15m-bucket}` suffix) — the only non-one-shot rung class; they stay `pending` and re-fire as price or structure advances (only-tighten makes repeats idempotent). A repeating rung also stays pending when the new stop is rejected or the stops do not read after the claim: the next candle tries again, and the old stop rests.
7. Execute: `fireReduce` (reduce/close) or `fireOpenOrAdd` (open/add).
   - **Add gate (§2):** an `add` fires only if `addRiskCoveredByProfit(worstCaseLoss, unrealizedProfit)` — a flat/losing position can't cover an add → `skipped` (anti-martingale; the single most important multi-rung check).
   - **Opposite-side gate:** a live `add` refuses an opposite-side live position.
   - **Reduce/close side check (`fireReduce`):** a reduce/close acts only on a position of the rung's side. An opposite-side position skips `opposite-side-position`: the rung ends `skipped` and the fire row ends `failed`.
   - **Atomic bracket:** open/add bracket the fill (`placeBracketOnHl`/`placeStopOnHl`). The fill counts as `filled` only once the stop is CONFIRMED resting (`pushed` + an oid). Any post-fill throw, bracket reject, or unconfirmed stop → `flattenAfterFault` (the "filled-but-unstopped" hard fault). `loadEffectivePosition` THROWS fail-closed if the live position is unreadable — never falls back to the ledger; a stale or errored read never counts as flat (report unflattened + critical alert, no blind close).
   - A grouped bracket may return a waiting status without an oid. Snapshot existing stop IDs before submission, then read back up to three times, roughly 250 ms apart. Match a zero-size position-attached TP/SL stop only when its side, trigger price, and protective flags match. If neither response nor read-back confirms it, take the fault path.
   - Snapshot the live coin position size before execution. A parsed HL rejection with unchanged size is unfilled: mark failed, release its OCO claim, and alert. A changed size takes the flatten fault path. A transport error or timeout keeps the claim and raises an unknown-outcome alert, even when the size remains unchanged; never flatten an unchanged healthy base.
   - **Disarm never cancels resting orders.** The protective stop belongs to the POSITION, not the ladder, and must survive a disarm (pinned by `tests/lib/api/ladder-disarm-route.test.ts`).
8. On success: `markFireOutcome('filled')` + `setRungStatus('fired')`, then **if every rung is now terminal → `markLadderDone`** (armed-guarded, `.catch`'d, runs AFTER the fill+bracket — can't harm the position).

## Invariants you must not break

- **Parity (with one documented exception; operator view in the runbook, "When a rung fires").** `projectRung` (display) must reuse
  `resolveArmRung` so the card/preview shows exactly what ARM consents to. **The
  exception, intentional:** the fire path sizes off the live **candle-close mark**, not
  the trigger (`fireOpenOrAdd` → `buildOpenProposal({ entryPx: markPx })`). Since a rung
  fires when the completed candle *closes through* the trigger, the real fill overshoots
  it — so **entry, stop, and size-in-coins drift from the previewed trigger values, but
  the dollar `riskUsd` and the notional (`riskUsd/stopFrac`) are fill-invariant.** The UI
  says so ("fills at the 15m close (may overshoot); dollar risk & notional are fixed").
  If you change either sizing path, keep this relationship and the copy honest.
- **The evaluator holds zero authority.** `ladder-trigger-evaluator.ts` is PURE and emits
  only `{conditionMet}`. NEVER add I/O, keys, or "fire" logic to it — the paper sink
  (scout) and live sink (fire route) are physically separate so a routing bug can't move
  money. The live sink re-validates everything server-side from the persisted row.
- **Completed candle only, fail-closed.** Triggers evaluate on `candles[-2]` (the last
  COMPLETED bar; `[-1]` is in-progress). A stale/lagging/short feed → `stale=true` →
  evaluator never reports met. The in-progress bar must never reach the evaluator.
- **Expiry leaves the exchange stop alone.** The watcher marks an overdue ladder
  `expired` and stops evaluating its rungs. The latest resting stop, including a
  `stop_move` replacement, remains on HL. The expiry side lane alerts once for a
  live residual position, or when the live position cannot be verified. Trailing,
  adds, and reduces stop at expiry. The operator decides how to manage the exit.
- **Server re-reads the persisted row, never the request.** `mode`/`author`/`status`/
  rung params all come from `getLadderWithRungs`, not the POST body.
- **Two orthogonal kill-switches + TRADING_MODE** (operator table: runbook, "The three
  switches"). `LADDER_LIVE_ENABLED` = a live ladder may be *armed*; `LADDER_AUTOFIRE_ENABLED`
  = the watcher may *autonomously fire*. Both default OFF and are independent of `TRADING_MODE`. "Go live for manual trading" must
  never imply "let the watcher fire." `forcePaper = !(ladder.mode==='live' && getTradingMode()==='live')` — a paper ladder NEVER touches the live exchange (bracket placement is gated on `!forcePaper`).
- **Money math separation.** `computeLadderRisk` is the *consent* surface (worst-case,
  caps, breaches) — it must stay self-defending against understatement (a stopless rung
  flags UNBOUNDED, not $0). `projectRung` is *display only*. Don't move consent logic into
  the projection or vice-versa.
- **Idempotency is the claim, not the status.** The double-fire guard is the atomic
  `ladder_fires` insert, fetched-fresh-mark-then-claim ordering, and the deterministic
  `cloid = ladderId:rungId`. Don't gate firing on rung status alone.

## Gotchas

- `pickLadders` in `ArmedLaddersPanel` is module-scope ON PURPOSE — an inline `pick`
  passed to `usePolledEndpoint` changes identity every render and re-fires the poll on
  every ws tick (a fetch storm). Keep poll callbacks stable.
- `LadderDetailModal` portals to `document.body` so its inert-siblings focus trap covers
  the whole app (it's rendered from deep inside the cockpit aside). Keep the
  `typeof document === 'undefined'` guard AFTER all hooks.
- A fully-fired ladder transitions to `done` and drops out of `ArmedLaddersPanel` (polls
  `status=armed`); the position lives on in Open Positions with its resting stop. That's
  the intended hand-off, not a disappearance bug.
- Tests: `tests/lib/ladder/**` (290+). When you add a `ladder-service` export that the
  fire path calls, add it to the fire-service test's `vi.mock('@/lib/ladder/ladder-service')`
  or the mocked module returns `undefined` and the `.catch` chain throws.

## Validate
The general commands are in the root `CLAUDE.md` (Build & Validation). Ladder fast loop:
`pnpm vitest run tests/lib/ladder/`. For UI changes also proofshot
(`scripts/_proof-ladder-detail.ts`). The smoke harness waits for the `cockpit-view` test id
instead of networkidle because realtime connections stay open.
