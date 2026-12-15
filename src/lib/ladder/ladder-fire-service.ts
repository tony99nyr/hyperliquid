/**
 * performLadderRungFire — the ONE autonomous money-moving site for armed ladders.
 *
 * The watcher's PURE evaluator says "rung R's condition is met"; this re-validates
 * EVERYTHING server-side from the persisted row (never the request) and only then
 * executes the pre-authorized order through the same executeIntent seam every trade
 * rides. The kill-switch (LADDER_AUTOFIRE_ENABLED) is checked by the CALLER (the route)
 * before reaching here. Generalizes performRiskExit (exit-only → open/add/reduce/close).
 *
 * Guard stack, in order (each fail-closed; on doubt, SKIP — never fire):
 *   1. ladder exists, status='armed', not expired (else disarm-on-expiry), not archived (else disarm)
 *   2. author='operator' (a scout ladder can NEVER fire — defense-in-depth w/ DB CHECK)
 *   3. rung exists + status='pending'; an open/add is past neither its entry deadline
 *      nor (on a trend-follow ladder) a paused 8h stance: unreadable, absent or flipped
 *   4. precondition snapshot still matches (§3.7) — any live-state drift → auto-disarm
 *   5. fresh mark and live exposure reads before the claim; bad data stays retryable.
 *      5a: a trend-follow open/add past a pending later trigger skips (overrun).
 *   6. ATOMIC claim via ladder_fires.dedupe_key — a double-fire gets claimed=false.
 *      An OCO 'open' rung claims its whole group atomically (claim_oco_ladder_fire,
 *      migration 0045), so concurrent ticks can never fire both straddle legs. A
 *      confirmed no-fill opens release the group claim; uncertain outcomes keep it.
 *   7. ADD gates: an 'add' refuses an opposite-side live position, and fires only
 *      if its worst-case loss is covered by the position's current unrealized profit
 *   8. execute → for open/add, ATOMICALLY bracket the fill. The fill counts as 'filled'
 *      only once the stop is CONFIRMED resting (pushed + oid). A post-fill fault or
 *      unconfirmed stop FLATTENS. An explicit unfilled rejection leaves the base intact.
 *      A stale or errored
 *      position read never counts as flat: report unflattened + critical alert.
 */

import { randomUUID } from 'node:crypto';
import {
  getLadderWithRungs,
  claimRungFire,
  markFireOutcome,
  setRungStatus,
  markLadderDone,
  disarmOcoSiblings,
  disarmLadder,
  releaseOcoClaim,
} from './ladder-service';
import { isLadderAutofireEnabled, isLadderLiveEnabled } from './ladder-flags';
import {
  rungWorstCaseLoss,
  addRiskCoveredByProfit,
  buildPreconditionSnapshot,
  hashPreconditionSnapshot,
  reduceFraction,
  type LivePositionState,
} from './ladder-risk-business-logic';
import type { LadderRung, LadderWithRungs } from './ladder-types';
import { buildOpenProposal } from '@/lib/skills/open-position-business-logic';
import { buildMarketReduceOnlyClose } from '@/lib/trading/safe-exit-business-logic';
import { executeIntent } from '@/lib/trading/fill-source';
import { PreSubmitError } from '@/lib/trading/pre-submit-error';
import { placeBracketOnHl, placeStopOnHl, cancelStopOnHl } from '@/lib/trading/stop-order-service';
import { loadPosition } from '@/lib/cockpit/fill-persistence-service';
import { getActiveSession, openSession } from '@/lib/cockpit/session-service';
import { fetchAllMids, fetchClearinghouseState, type HlPosition } from '@/lib/hyperliquid/hyperliquid-info-service';
import { getTradingMode } from '@/lib/env/mode';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { validateEnv } from '@/lib/env/env';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { ladderWindowState, entryGateClosed, rungBeforeNotBefore, ACTS_ON_LIVE_POSITION, WATCH_CANDLE_MS } from './ladder-types';
import { bookHeatUsd } from './ladder-risk-business-logic';
import { checkCircuitBreaker } from '@/lib/risk/circuit-breaker-service';
import { findAllStops, findOpenStop } from '@/lib/trading/stop-order-service';
import type { CanonicalFill, OrderSide } from '@/types/fill';
import type { Position } from '@/types/position';
import { fireStopMove, alertStopMoveBlocked } from './ladder-stop-move-service';
import { fetchTrendStance } from './trend-stance-service';
import { isTrendEntryOverrun, isTrendEntryRung, trendEntryPauseReason } from './trend-entry-gate-business-logic';
import { tailBreakerSkip, tailLaneOf } from './tail-lane-business-logic';
import { claimTailAdd, claimTailOpen, tailEntryLimitPx, tailLaneEntrySkip, tailPauseReviewed } from './tail-lane-gate-service';
import { readSwingTrailStop } from './ladder-swing-trail-service';

export interface LadderFireResult {
  fired: boolean;
  /** Why nothing fired (a SKIP reason), or null when it fired. */
  skipped: string | null;
  fill?: CanonicalFill;
  /** True when a bracket reject forced a flatten (hard fault — surfaced loudly). */
  flattened?: boolean;
}

const orderSideOf = (side: 'long' | 'short'): OrderSide => (side === 'long' ? 'buy' : 'sell');
const skip = (reason: string): LadderFireResult => ({ fired: false, skipped: reason });

/** Fire-time book-heat ceiling as a fraction of live equity (EDGE_ROADMAP gap 3a).
 *  NaN-PROOF: a typo'd env value must fail CLOSED to the default, never disable the
 *  gate (bare Number('x') = NaN and `heat > NaN` is always false — the fail-open trap). */
const BOOK_HEAT_MAX_FRAC = (() => {
  const f = Number(process.env.LADDER_BOOK_HEAT_MAX_FRAC);
  return Number.isFinite(f) && f > 0 && f <= 1 ? f : 0.10;
})();

/** One uncached LIVE account read for the fire path. THROWS on a stale or errored feed,
 *  and on a read with no position list: HL can answer with a margin summary and no
 *  assetPositions, and that is not a flat account. Every fire-path read must use this,
 *  so no guard ever reads an unreadable account as "no positions". */
async function readLiveAccount(address: string): Promise<{ positions: HlPosition[] }> {
  const ch = await fetchClearinghouseState(address, { uncached: true });
  if (ch.stale || ch.error) throw new Error(`clearinghouse unreadable: ${ch.error ?? 'stale feed'}`);
  if (ch.positionsListed !== true) throw new Error('clearinghouse unreadable: HL returned no position list');
  return ch;
}

/**
 * Live position state for the coins a rung depends on. FAIL-CLOSED: for a LIVE ladder
 * that depends on a position, an unreadable account (no address / stale feed) THROWS
 * rather than returning [] — otherwise "can't read live state" would hash identically to
 * "no positions" and silently bypass the §3.7 drift gate (a fire-open hole). A PAPER
 * ladder, or one with only `open` rungs (no live dependency), legitimately returns [].
 */
async function liveStateForLadder(ladder: LadderWithRungs): Promise<LivePositionState[]> {
  const dependsOnLive = ladder.rungs.some((r) => ACTS_ON_LIVE_POSITION(r.action));
  if (ladder.mode !== 'live' || !dependsOnLive) return [];
  const address = getHlAccountAddress();
  if (!address) throw new Error('cannot verify precondition: no HL account address for a live position-dependent ladder');
  const ch = await readLiveAccount(address);
  return ch.positions.map((p) => ({ coin: p.coin, side: p.side, leverage: p.leverage }));
}

/** Unrealized profit (USD) for the add-guard: the live HL truth when available, else a
 *  paper estimate from the ledger position + current mark. */
function unrealizedProfitUsd(posSide: string, avgEntryPx: number, sz: number, markPx: number, hlPos: HlPosition | null): number {
  if (hlPos) return hlPos.unrealizedPnl ?? 0;
  if (posSide === 'flat' || !(markPx > 0) || !(avgEntryPx > 0) || !(sz > 0)) return 0;
  const dir = posSide === 'long' ? 1 : -1;
  return (markPx - avgEntryPx) * dir * sz;
}

async function alert(sessionId: string, message: string): Promise<void> {
  try { await writeAnalysisLog({ sessionId, source: 'ladder-fire', severity: 'danger', message }); } catch { /* never mask the outcome */ }
  // Operator page: danger-class fire events (fault-flattens, unstopped positions) go to
  // Discord too. Best-effort — a webhook failure must never mask or break the outcome.
  await sendDiscord(`🚨 ${message}`, 'HL Ladder Watch').catch(() => {});
}

export async function performLadderRungFire(args: { ladderId: string; rungId: string; now: number }): Promise<LadderFireResult> {
  const { ladderId, rungId, now } = args;

  // 0) Belt-and-suspenders kill-switch at the SEAM (the route checks it first, but the
  // ONE money-moving site must refuse autonomous fire if autofire is off, for any caller).
  if (!isLadderAutofireEnabled()) return skip('autofire-disabled');

  // 1) Ladder must exist, be ARMED, and unexpired.
  const ladder = await getLadderWithRungs(ladderId);
  if (!ladder) return skip('ladder-not-found');
  if (ladder.status !== 'armed') return skip(`not-armed(${ladder.status})`);
  const window = ladderWindowState(ladder, now);
  if (window === 'expired') {
    await disarmLadder(ladder.id, 'expired');
    return skip('expired');
  }
  // 1a) An archived ladder is a plan the operator discarded, and the cockpit hides it.
  // It must never fire. Disarm is risk-reducing and leaves the resting stop in place.
  if (ladder.archivedAt) {
    await disarmLadder(ladder.id, 'archived');
    return skip('archived');
  }
  // 1b) Activation window (same predicate as the watcher — ladderWindowState): an armed
  // ladder is NOT yet fireable before active_from. Restrictive only — refuse, stay armed.
  if (window === 'before-window') {
    return skip('before-active-from');
  }
  // 2) Defense-in-depth with the §3.6 DB CHECK: a scout ladder can NEVER fire.
  if (ladder.author !== 'operator') return skip('not-operator');

  // 2b) MODE-MATCH: a deployment fires ONLY ladders of its OWN mode. In the shared-DB
  // topology (paper box + live box on one Supabase) this stops a PAPER deployment's
  // watcher from claiming + simulating a LIVE ladder's rung (which would spend the
  // one-shot claim so the LIVE box could never fire it — a silent loss of the operator's
  // live authorization). Skip BEFORE the claim so the matching deployment still fires it.
  const deploymentLive = getTradingMode() === 'live';
  if ((ladder.mode === 'live') !== deploymentLive) return skip('mode-mismatch');
  // 2c) LADDER_LIVE_ENABLED is a live kill-switch at FIRE too (not only at arm): flipping
  // it off must immediately stop an already-armed live ladder from firing.
  if (ladder.mode === 'live' && !isLadderLiveEnabled()) return skip('live-disabled');

  // 3) Rung must exist + still be pending.
  const rung = ladder.rungs.find((r) => r.id === rungId);
  if (!rung) return skip('rung-not-found');
  if (rung.status !== 'pending') return skip(`rung-${rung.status}`);
  // 3b) Entry deadline (same predicate as the watcher): an open/add past its
  // triggerMeta.entryDeadlineMs never enters. Restrictive only; no claim is spent.
  if (entryGateClosed(rung, now)) return skip('past-entry-deadline');
  // 3b2) Scheduled exit (same predicate as the watcher): a rung before its
  // triggerMeta.notBeforeMs does not fire yet. Restrictive only; no claim is spent.
  if (rungBeforeNotBefore(rung, now)) return skip('before-not-before');
  // A scheduled exit belongs to the entry of its own ladder. HL holds one position per
  // coin, so without this check the rung would close a short or long that another lane
  // or the operator opened. When the ladder has an open rung on the coin and none of
  // them filled, the scheduled exit never fires. Restrictive only; no claim is spent.
  if (rung.triggerMeta?.notBeforeMs !== undefined) {
    const ownOpeners = ladder.rungs.filter((r) => r.action === 'open' && r.coin.toUpperCase() === rung.coin.toUpperCase());
    if (ownOpeners.length > 0 && !ownOpeners.some((r) => r.status === 'fired')) return skip('scheduled-exit-own-entry-not-filled');
  }
  // 3c) Trend entry pause: a trend-follow open/add enters only on a readable stance that
  // has not flipped. Restrictive only (exits and stop moves never wait); no claim is spent.
  if (isTrendEntryRung(ladder.title, rung)) {
    const pause = trendEntryPauseReason(rung.coin, await fetchTrendStance(now));
    if (pause) return skip(pause);
  }

  // 4) Precondition re-check (§3.7): re-derive the snapshot from CURRENT live state and
  // compare. Any drift (side flip, position vanished, leverage change) → auto-disarm.
  // An UNREADABLE live state (live + position-dependent) throws → fail-closed skip, never
  // a silent "no drift". (PAPER / open-only ladders carry an empty, always-matching snapshot.)
  let live: LivePositionState[];
  try {
    live = await liveStateForLadder(ladder);
  } catch {
    return skip('cannot-verify-precondition');
  }
  const freshHash = hashPreconditionSnapshot(buildPreconditionSnapshot(ladder.rungs, live));
  if (ladder.preconditionHash && freshHash !== ladder.preconditionHash) {
    // Auto-disarm; disarm_reason records it (no session yet for an analysis-log line).
    await disarmLadder(ladder.id, 'precondition-drift');
    return skip('precondition-drift');
  }

  // 5) Fresh mark (uncached) — fetched BEFORE the claim so a transient bad mark skips
  // WITHOUT burning the one-shot claim (the rung stays pending, retryable next tick).
  const coin = rung.coin.toUpperCase();
  const mids = await fetchAllMids(validateEnv().HL_NETWORK, { uncached: true });
  const markPx = mids[coin];
  if (!Number.isFinite(markPx) || markPx <= 0) return skip('bad-mark');
  // 5a) A trend open or add never fires past its own plan (a late fill after a pause
  // would collapse the ladder on the same tick). Restrictive only; no claim is spent.
  if (isTrendEntryRung(ladder.title, rung) && isTrendEntryOverrun(ladder.rungs, rung, markPx, now)) {
    return skip('trend-entry-overrun');
  }

  let liveAddPosition: HlPosition | null = null;
  let preClaimPositionSize: number | null = null;
  // A tail-campaign ladder (anchored title) takes the lane's own limits in 5b, in place
  // of the account breaker and the house heat gate. Null for every other ladder.
  const tailLane = tailLaneOf(ladder.title);
  // Set when a live tail entry passed the lane gate. An open carries the equity it started at.
  let tailFire: { startEquityUsd: number | null } | null = null;

  // 5b) EXPOSURE GATES (live opens/adds only; risk-reducing rungs are NEVER blocked).
  // Both fail CLOSED on unreadable state and sit BEFORE the claim (skip = retryable).
  if ((rung.action === 'open' || rung.action === 'add') && ladder.mode === 'live' && getTradingMode() === 'live') {
    // (i) LIVE circuit breaker — a daily-loss/drawdown trip freezes autonomous
    // entries (EDGE_ROADMAP gap 3c). Exits/ratchets always pass.
    let equity: number;
    try {
      const breaker = await checkCircuitBreaker('live', now);
      const blocked = tailLane
        ? tailBreakerSkip({ equityUsd: breaker.equityUsd, dayStartEquityUsd: breaker.dayStartEquityUsd, pauseReviewed: tailPauseReviewed(), stateVerified: breaker.stateVerified })
        : breaker.blockNewEntries ? `circuit-breaker: ${breaker.reason}` : null;
      if (blocked) return skip(blocked);
      equity = breaker.equityUsd; // reuse — a second computeLiveEquity would double the reads
    } catch (e) {
      return skip(`cannot-verify-breaker: ${e instanceof Error ? e.message : String(e)}`);
    }
    // (ii) BOOK HEAT ceiling (gap 3a): slip-aware worst case of everything open +
    // THIS rung must stay under the ceiling fraction of live equity.
    try {
      const address = getHlAccountAddress();
      if (!address) return skip('cannot-verify-heat: no account address');
      const ch = await readLiveAccount(address); // a throw skips cannot-verify-heat below
      preClaimPositionSize = ch.positions.find((p) => p.coin.toUpperCase() === coin)?.size ?? 0;
      // An unstopped position weighs LESS heat than a wide stop, so an unreadable stop
      // read could let an entry through: refuse to judge the heat instead.
      const { stops, unreadableCoins } = await findAllStops();
      const unreadableHeld = ch.positions.map((p) => p.coin.toUpperCase()).filter((c) => unreadableCoins.includes(c));
      if (unreadableHeld.length > 0) return skip(`cannot-verify-heat: unreadable stop row for ${unreadableHeld.join(', ')}`);
      if (tailLane) {
        // TAIL LANE: its own heat, campaign and size limits (tail-lane-business-logic).
        const reason = await tailLaneEntrySkip({ address, ladder, rung, lane: tailLane, markPx, equityUsd: equity, positions: ch.positions, stops, mids, now });
        if (reason) {
          await writeAnalysisLog({ sessionId: (await getActiveSession())?.id ?? '', source: 'ladder-fire', severity: 'warn', message: `TAIL LANE GATE: skipped ${coin} ${rung.action}: ${reason}` }).catch(() => {});
          return skip(reason);
        }
        tailFire = { startEquityUsd: rung.action === 'open' ? equity : null };
      } else {
        // The covered part prices at the widest closing-side stop (several partial stops
        // price at the loosest); the part no stop covers prices as unstopped.
        const heatPositions = ch.positions.flatMap((p) => {
          const markPx = mids[p.coin.toUpperCase()] ?? p.entryPx ?? 0;
          const cover = stops[p.coin.toUpperCase()]?.covers[p.side === 'long' ? 'A' : 'B'];
          const stoppedSz = !cover ? 0 : cover.isPositionTpsl ? p.size : Math.min(p.size, cover.coveredSz);
          return [
            { sz: stoppedSz, markPx, stopPx: cover?.widestTriggerPx ?? null },
            { sz: p.size - stoppedSz, markPx, stopPx: null },
          ];
        });
        const gateSizeCoins =
          rung.riskUsd != null && rung.stopFrac != null && rung.stopFrac > 0
            ? rung.riskUsd / (markPx * rung.stopFrac)
            : rung.sizeCoins; // absolute-coin rungs must still weigh in (review L6)
        const gateStopPx = rung.stopFrac != null ? (rung.side === 'long' ? markPx * (1 - rung.stopFrac) : markPx * (1 + rung.stopFrac)) : rung.stopPx;
        const rungWorst = rungWorstCaseLoss({ side: rung.side, action: rung.action, entryPx: markPx, sizeCoins: gateSizeCoins ?? null, stopPx: gateStopPx ?? null });
        const heat = bookHeatUsd(heatPositions) + rungWorst;
        const ceiling = BOOK_HEAT_MAX_FRAC * equity;
        if (heat > ceiling) {
          await writeAnalysisLog({ sessionId: (await getActiveSession())?.id ?? '', source: 'ladder-fire', severity: 'warn', message: `HEAT GATE: skipped ${coin} ${rung.action} — book heat $${heat.toFixed(0)} > ceiling $${ceiling.toFixed(0)} (${(BOOK_HEAT_MAX_FRAC * 100).toFixed(0)}% of $${equity.toFixed(0)})` }).catch(() => {});
          return skip(`book-heat-exceeded ($${heat.toFixed(0)} > $${ceiling.toFixed(0)})`);
        }
      }
    } catch (e) {
      return skip(`cannot-verify-heat: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (rung.action === 'add') {
      try {
        const address = getHlAccountAddress();
        if (!address) return skip('cannot-verify-add: no account address');
        const ch = await readLiveAccount(address); // a throw skips cannot-verify-add below
        liveAddPosition = ch.positions.find((p) => p.coin.toUpperCase() === coin) ?? null;
        if (liveAddPosition?.unrealizedPnlValid === false) return skip('cannot-verify-add: invalid uPnL');
        preClaimPositionSize = liveAddPosition?.size ?? 0;
      } catch (e) {
        return skip(`cannot-verify-add: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // 5c) PRE-OPENER GUARD (Jul-17, after the THIRD occurrence): a management rung
  // (add/reduce/close/stop_move — anything that acts on the position this ladder
  // will open) whose condition prints BEFORE the ladder's own opener fills must
  // WAIT, not die. Placed BEFORE the claim so nothing is spent: the rung stays
  // PENDING and re-evaluates next candle. Without this, a stall signal during
  // pre-entry chop terminally killed the stall-exit rung — the position later
  // filled and ran the event WITHOUT its momentum exit (ETH straddle, Jul 16).
  // Once the opener has FIRED, a flat position means the trade really ended and
  // the old terminal-skip behavior below stays correct.
  if (rung.action !== 'open') {
    const ownOpenerPending = ladder.rungs.some((r) => r.action === 'open' && r.status === 'pending');
    if (ownOpenerPending) {
      try {
        const preForcePaper = !(ladder.mode === 'live' && getTradingMode() === 'live');
        const preSession = await getActiveSession();
        const prePos = preSession ? await loadEffectivePosition(preSession.id, coin, preForcePaper) : null;
        if (!prePos || prePos.side === 'flat' || prePos.sz <= 0) {
          return skip('awaiting-own-opener (management rung stays pending, no claim spent)');
        }
      } catch {
        // Unreadable position + pending opener → wait as well (fail toward pending).
        return skip('awaiting-own-opener (position unreadable)');
      }
    }
  }

  if (rung.action === 'open' && ladder.mode === 'live' && preClaimPositionSize == null) {
    return skip('cannot-verify-position-before-open');
  }

  // A fill is LIVE only when the ladder is live AND the deployment is live — a PAPER
  // ladder ALWAYS simulates (forcePaper), even on a live deployment. This is the
  // ladder-mode-respecting fill the global TRADING_MODE switch alone would not give.
  const forcePaper = !(ladder.mode === 'live' && getTradingMode() === 'live');

  // 5d) A LIVE stop_move first checks that its position and resting stop are readable.
  // A failed read (an HL error, or an incomplete order row) skips with no claim spent, so
  // the next tick retries. fireStopMove reads both again after the claim and acts on that
  // fresh read; only a failure in the moment after this good read still ends the rung.
  // 5f) A structural trail (`moveTo: 'swing4h'`) also reads its destination here: it
  // claims only when the frozen rule asks for a tighter stop, so a quiet candle spends no
  // claim and writes no fire row. A flat position goes on to the claim, where the rung ends.
  const isSwingTrail = rung.action === 'stop_move' && rung.triggerMeta?.moveTo === 'swing4h';
  if (isSwingTrail && forcePaper) return skip('swing-trail-live-only (no claim spent)');
  let swingStopPx: number | null = null;
  if (rung.action === 'stop_move' && !forcePaper) {
    try {
      const [held] = await Promise.all([loadEffectivePosition('', coin, false), findOpenStop(coin)]);
      if (isSwingTrail && held && held.side !== 'flat' && held.sz > 0) {
        if (held.side !== rung.side) return skip('swing-trail: the position is not on the side of this rung (no claim spent)');
        const swing = await readSwingTrailStop({ ladder, rung, coin, positionSz: held.sz, markPx, now });
        // The campaign of this ladder ended and another lane holds the coin: the rung ends.
        if (swing.stopPx == null && swing.ended) await setRungStatus(rung.id, 'skipped');
        if (swing.skip != null) return skip(`${swing.skip} (no claim spent)`);
        swingStopPx = swing.stopPx;
      }
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      void alertStopMoveBlocked(ladder, rung, why, now); // fail-soft; a slow webhook must not delay the next fire
      return skip(`cannot-read-stop-move-state (no claim spent): ${why}`);
    }
  }

  // 5e) TAIL LANE CLAIM: at most one tail open per candle bucket for the whole lane, so two
  // overlapping ticks cannot both see a flat account and open two campaigns.
  if (tailFire && rung.action === 'open') {
    try {
      if (!(await claimTailOpen(ladder.id, rung.id, now))) return skip('tail-campaign-active (another tail open holds the lane claim of this candle)');
    } catch (e) {
      return skip(`cannot-verify-tail-campaign: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // 5e2) TAIL ADD CLAIM: at most one add of a campaign per candle bucket. Two overlapping
  // ticks could each pass a different add before either fill shows, and both adds would
  // fire against one campaign cap. The refused add stays pending and reads the fill of
  // the other add on a later tick.
  if (tailFire && rung.action === 'add') {
    try {
      if (!(await claimTailAdd(ladder.id, rung.id, now))) return skip('tail-add-serialised (another add of this campaign holds the claim of this candle)');
    } catch (e) {
      return skip(`cannot-verify-tail-add: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 6) ATOMIC claim — the double-fire guard. Only the inserter proceeds. TRAIL
  // stop_move rungs ('trail' and 'swing4h') claim PER COMPLETED CANDLE (they re-fire as
  // price or structure advances); everything else stays strictly one-shot.
  const isTrail = rung.action === 'stop_move' && (rung.triggerMeta?.moveTo === 'trail' || isSwingTrail);
  const suffix = isTrail ? String(Math.floor(now / WATCH_CANDLE_MS)) : undefined;
  const claim = rung.action === 'open' && ladder.ocoGroupId
    ? await claimRungFire(ladder.id, rung.id, suffix, ladder.ocoGroupId)
    : await claimRungFire(ladder.id, rung.id, suffix);
  if (!claim.claimed || !claim.fireId) return skip('already-fired');
  const fireId = claim.fireId;

  try {
    const session = (await getActiveSession()) ?? (await openSession({ mode: ladder.mode, title: `ladder ${ladder.id.slice(0, 8)}`, leaderAddress: null }));
    if (rung.action === 'reduce' || rung.action === 'close') {
      return await fireReduce(ladder, rung, session.id, coin, fireId, forcePaper);
    }
    if (rung.action === 'stop_move') {
      return await fireStopMove(ladder, rung, session.id, coin, fireId, forcePaper, markPx, { loadEffectivePosition, alert }, swingStopPx);
    }
    // Defense-in-depth (arm validation is the first gate): a SIGNAL-driven trigger must
    // be structurally incapable of opening/adding — refuse here too, so a direct DB
    // insert or a future arm-validation regression can never invert exit-only into entry.
    if (rung.triggerKind === 'indicator') {
      await markFireOutcome(fireId, 'failed', 'indicator-cannot-open');
      await setRungStatus(rung.id, 'failed');
      return skip('indicator triggers are exit-only — refusing open/add');
    }
    return await fireOpenOrAdd(ladder, rung, session.id, coin, markPx, fireId, forcePaper, liveAddPosition, preClaimPositionSize, tailFire);
  } catch (e) {
    await markFireOutcome(fireId, 'failed', e instanceof Error ? e.message : String(e));
    await setRungStatus(rung.id, 'failed');
    throw e;
  }
}

/** OPEN / ADD increases exposure. The add gate checks profit coverage.
 *  Both actions bracket a fill; an unconfirmed stop triggers the flatten fault path. */
async function fireOpenOrAdd(ladder: LadderWithRungs, rung: LadderRung, sessionId: string, coin: string, markPx: number, fireId: string, forcePaper: boolean, liveAddPosition: HlPosition | null, preClaimPositionSize: number | null, tailFire: { startEquityUsd: number | null } | null = null): Promise<LadderFireResult> {
  const side = rung.side;
  // Size + stop come from the rung's risk inputs, computed at the CURRENT mark.
  const stopFrac = rung.stopFrac ?? (rung.stopPx != null && rung.stopPx > 0 ? Math.abs(markPx - rung.stopPx) / markPx : null);
  const riskUsd = rung.riskUsd;
  if (riskUsd == null || riskUsd <= 0 || stopFrac == null || !(stopFrac > 0)) {
    await markFireOutcome(fireId, 'failed', 'rung-missing-risk-or-stop');
    await setRungStatus(rung.id, 'failed'); // terminal — the claim is spent
    return skip('rung-missing-risk-or-stop');
  }

  // Build the OPEN intent FIRST (risk-sized at the mark; reduceOnly:false) so every guard
  // measures the ACTUAL order (size = riskUsd/(mark·stopFrac), stop = proposal.stopPx) —
  // not a trigger-derived size that could understate the add's real worst-case loss.
  const proposal = buildOpenProposal({
    sessionId, coin, side: orderSideOf(side), entryPx: markPx, riskUsd, stopDistanceFrac: stopFrac,
    // A tail entry is a limit order: the lane gate priced its loss at this worst fill.
    ...(tailFire ? { limitPx: tailEntryLimitPx(side, markPx) } : {}),
    leverage: rung.leverage ?? 1, clientIntentId: randomUUID(), now: Date.now(),
    thesis: `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq} ${rung.action} ${coin}`,
  });
  if (proposal.warnings.length > 0) {
    await markFireOutcome(fireId, 'failed', `unsafe: ${proposal.warnings.join(' ')}`);
    await setRungStatus(rung.id, 'failed');
    return skip('unsafe-setup');
  }

  // RUNTIME pyramiding guard (§2) for an ADD: the worst-case loss of THIS ORDER must be
  // covered by the existing position's CURRENT unrealized profit, else it's a martingale
  // add — refuse (BEFORE executeIntent, so a refused add never touches the exchange).
  if (rung.action === 'add') {
    const pos = await loadPosition(sessionId, coin);
    let hlPos: HlPosition | null = null;
    // Read the live clearinghouse ONLY for a genuine live fire (!forcePaper = live ladder on
    // a live deployment). A paper ladder must never source its add-coverage profit from the
    // LIVE account's same-coin position — it uses its own paper position (lane consistency).
    if (!forcePaper) {
      hlPos = liveAddPosition;
      if (!hlPos || hlPos.side !== side || !(hlPos.size > 0)) {
        await markFireOutcome(fireId, 'skipped', 'add-opposite-side-position');
        await setRungStatus(rung.id, 'skipped');
        return skip('add-opposite-side-position');
      }
    }
    const profit = pos ? unrealizedProfitUsd(pos.side, pos.avgEntryPx, pos.sz, markPx, hlPos) : (hlPos?.unrealizedPnl ?? 0);
    const addRisk = rungWorstCaseLoss({ side, action: 'add', entryPx: markPx, sizeCoins: proposal.intent.sz, stopPx: proposal.stopPx });
    if (!addRiskCoveredByProfit(addRisk, profit)) {
      await markFireOutcome(fireId, 'failed', `add-risk-not-covered (risk $${addRisk.toFixed(0)} > profit $${profit.toFixed(0)})`);
      await setRungStatus(rung.id, 'skipped');
      return skip('add-risk-not-covered');
    }
  }

  // (1) EXECUTE the open. executeIntent does liveFill → persistFill → applyFillToPosition,
  // so a Supabase write throwing AFTER a live fill leaves a real open position → FLATTEN
  // (never leave it unstopped). filledSize defaults to the intended size for that flatten.
  let filledSize = proposal.intent.sz;
  const sizeBefore = forcePaper ? 0 : preClaimPositionSize;
  let fill;
  try {
    fill = await executeIntent(proposal.intent, { forcePaper });
  } catch (err) {
    const reason = `open-threw: ${err instanceof Error ? err.message : String(err)}`;
    if (err instanceof PreSubmitError) {
      await releaseNoFillOcoClaim(ladder, rung, sessionId, 'rejected open');
      await markFireOutcome(fireId, 'failed', reason);
      await setRungStatus(rung.id, 'failed');
      await alert(sessionId, `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: open rejected with no fill. ${reason}`);
      return skip('open-rejected');
    }
    let pos: Position | null;
    try {
      pos = await loadEffectivePosition(sessionId, coin, forcePaper);
    } catch {
      return await flattenAfterFault(ladder, rung, sessionId, coin, fireId, forcePaper, filledSize, reason);
    }
    const unchanged = forcePaper ? !pos || pos.side === 'flat' || !(pos.sz > 0) : (pos?.sz ?? 0) === sizeBefore;
    const parsedRejection = forcePaper || (err instanceof Error && (err.message.startsWith('HL order error:') || err.message.startsWith('HL exchange rejected:')));
    if (unchanged && parsedRejection) {
      await releaseNoFillOcoClaim(ladder, rung, sessionId, 'rejected open');
      await markFireOutcome(fireId, 'failed', reason);
      await setRungStatus(rung.id, 'failed');
      await alert(sessionId, `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: open rejected with no fill. ${reason}`);
      return skip('open-rejected');
    }
    if (unchanged) {
      await markFireOutcome(fireId, 'failed', `CRITICAL outcome unknown — possible late fill and UNSTOPPED position: ${reason}`);
      await setRungStatus(rung.id, 'failed');
      await alert(sessionId, `CRITICAL: Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq} outcome unknown; OCO claim retained. Check ${coin} for a late fill and resting stop. ${reason}`);
      return { fired: false, skipped: 'fault-flatten-failed', flattened: false };
    }
    return await flattenAfterFault(ladder, rung, sessionId, coin, fireId, forcePaper, filledSize, reason);
  }

  // (2) Zero-fill (IOC didn't cross): no exposure opened — nothing to bracket or fire.
  if (!(fill.sz > 0)) {
    await releaseNoFillOcoClaim(ladder, rung, sessionId, 'no-fill');
    await markFireOutcome(fireId, 'failed', 'no-fill');
    await setRungStatus(rung.id, 'failed');
    return skip('no-fill');
  }
  filledSize = fill.sz;
  // stopPx is the planned stop. The expectancy report measures gap-past-stop against it, and
  // the tail lane gate compares the resting stop of an add with the stopPx of the open.
  const orderDetail = { entryOid: fill.hlOrderId == null ? null : Number(fill.hlOrderId), stopOid: null as number | null, tpOid: null as number | null, stopPx: proposal.stopPx,
    // Tail-campaign opens only: the equity that an add measures the campaign loss against.
    ...(tailFire?.startEquityUsd != null ? { campaignStartEquityUsd: tailFire.startEquityUsd } : {}) };
  // (3) Bracket the fill ATOMICALLY (invariant §3.3) — but ONLY a live fill. A PAPER
  // ladder places NO real exchange orders (placeBracket/placeStop gate on the GLOBAL
  // TRADING_MODE, so without this guard a paper ladder on a live deployment would rest a
  // REAL stop/TP). A bracket reject → FLATTEN (filled-but-unstopped fault).
  if (!forcePaper) {
    try {
      if (rung.targetPx != null && rung.targetPx > 0) {
        const bracket = await placeBracketOnHl(coin, proposal.stopPx, rung.targetPx, filledSize, side);
        orderDetail.stopOid = bracket.stopOid;
        orderDetail.tpOid = bracket.tpOid;
        if (!bracket.pushed || bracket.stopOid == null) throw new Error('bracket stop not confirmed resting');
      } else {
        const stop = await placeStopOnHl(coin, proposal.stopPx, filledSize, side);
        orderDetail.stopOid = stop.oid;
        if (!stop.pushed || stop.oid == null) throw new Error('stop not confirmed resting');
      }
    } catch (err) {
      return await flattenAfterFault(ladder, rung, sessionId, coin, fireId, forcePaper, filledSize, `bracket-reject: ${err instanceof Error ? err.message : String(err)}`, orderDetail);
    }
  }
  // (4) SUCCESS telemetry — OUTSIDE any flatten-guarded try. The fill is in and (if live)
  // stopped; a transient telemetry/Supabase failure here must NOT flatten a good position.
  const detailJson = JSON.stringify(orderDetail);
  await markFireOutcome(fireId, 'filled', detailJson).catch(async () => {
    // A tail open keeps its starting equity and planned stop in this detail: try once more, then page.
    if (tailFire?.startEquityUsd == null) return;
    await markFireOutcome(fireId, 'filled', detailJson).catch(() => alert(sessionId, `Tail ladder ${ladder.id.slice(0, 8)}: the open filled and its stop rests, but its fire detail (starting equity, planned stop) was not recorded. Its adds will not fire.`));
  });
  await setRungStatus(rung.id, 'fired').catch(() => {});
  // OCO one-cancels-other: this leg committed → auto-disarm its straddle sibling(s) so a
  // whipsaw can't also fire the opposite side (which would net against this fill on HL).
  // Disarm-only (removes authorization, never moves money) + .catch'd — can't harm the fill.
  if (ladder.ocoGroupId) {
    await disarmOcoSiblings(ladder.ocoGroupId, ladder.id, `oco: ${ladder.id.slice(0, 8)} fired rung ${rung.seq}`).catch(() => {});
  }
  // If every rung is now terminal, the ladder's plan is fully executed → mark it DONE so the
  // UI shows completion and the watcher stops considering it. This rung just became 'fired'
  // (terminal); the others reflect their loaded status. markLadderDone is armed-guarded +
  // .catch'd — it runs AFTER the fill+bracket and can never harm the live position.
  const TERMINAL_RUNG = new Set(['fired', 'skipped', 'failed', 'cancelled']);
  if (ladder.rungs.every((r) => r.id === rung.id || TERMINAL_RUNG.has(r.status))) {
    await markLadderDone(ladder.id).catch(() => {});
  }
  await writeAnalysisLog({ sessionId, source: 'ladder-fire', severity: 'info', message: `FIRED ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: ${rung.action} ${side} ${filledSize} ${coin} @ ~${markPx} (${ladder.mode}${forcePaper ? ' · paper' : ''}).` }).catch(() => {});
  // Operator push: every committed fire pages Discord (the operator asked for ALL hits).
  await sendDiscord(
    `🔥 **LADDER FIRE** ${ladder.title.slice(0, 60)} — rung ${rung.seq} ${rung.action.toUpperCase()} ${side} ${filledSize} ${coin} @ ~$${fill.px} (${ladder.mode}${forcePaper ? ' · paper' : ''}). Stop ~$${proposal.stopPx}.`,
    'HL Ladder Watch',
  ).catch(() => {});
  return { fired: true, skipped: null, fill };
}

async function releaseNoFillOcoClaim(ladder: LadderWithRungs, rung: LadderRung, sessionId: string, reason: string): Promise<void> {
  if (rung.action !== 'open' || !ladder.ocoGroupId) return;
  await releaseOcoClaim(ladder.ocoGroupId, ladder.id, rung.id).catch(async (err) => {
    await alert(sessionId, `CRITICAL: ladder ${ladder.id.slice(0, 8)} ${reason} could not release its OCO group; the sibling straddle leg cannot fire. Re-prep the straddle. ${err instanceof Error ? err.message : String(err)}`);
  });
}

/**
 * The just-fired open/add faulted AFTER a possible fill (post-fill DB error or a bracket
 * reject). Flatten the exposure reduce-only and record the outcome. Reads the EFFECTIVE
 * position (live HL when not paper) so it closes what's really open. If the flatten ALSO
 * fails, record a distinct CRITICAL "UNSTOPPED" fault + page — never mislabel it 'flattened'.
 */
async function flattenAfterFault(ladder: LadderWithRungs, rung: LadderRung, sessionId: string, coin: string, fireId: string, forcePaper: boolean, reduceSize: number, detail: string, knownOrders?: { stopOid: number | null; tpOid: number | null }): Promise<LadderFireResult> {
  let flattenOk = false;
  let flattenOid: number | null = null;
  let cancelError: string | null = null;
  try {
    const pos = await loadEffectivePosition(sessionId, coin, forcePaper);
    if (pos && pos.side !== 'flat' && pos.sz > 0) {
      const fraction = reduceSize > 0 ? Math.min(1, reduceSize / pos.sz) : 1; // close just this rung's add; base keeps its own stop
      const closeIntent = buildMarketReduceOnlyClose(pos, { sessionId, clientIntentId: randomUUID(), now: Date.now(), fraction });
      if (closeIntent) {
        const closeFill = await executeIntent(closeIntent, { forcePaper });
        flattenOid = closeFill.hlOrderId == null ? null : Number(closeFill.hlOrderId);
        flattenOk = closeFill.sz >= closeIntent.sz - 1e-9;
      } else flattenOk = true;
    } else {
      flattenOk = true; // nothing open to flatten (rejected pre-fill / already flat)
    }
  } catch { flattenOk = false; }
  // Keep a known protective stop if the market close failed. A successful close
  // leaves these reduce-only trigger orders orphaned unless we cancel each oid.
  if (flattenOk && !forcePaper && knownOrders) {
    for (const oid of new Set([knownOrders.stopOid, knownOrders.tpOid].filter((value): value is number => value != null))) {
      try {
        const cancelled = await cancelStopOnHl(coin, oid);
        if (!cancelled.pushed) throw new Error(`cancel not confirmed for oid ${oid}`);
      } catch (err) {
        cancelError = `${cancelError ? `${cancelError}; ` : ''}oid ${oid}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }
  await setRungStatus(rung.id, 'failed');
  if (cancelError) {
    await markFireOutcome(fireId, 'failed', `CRITICAL possible orphan stop/TP after fault flatten: ${cancelError}; ${detail}`);
    await alert(sessionId, `🚨 Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: exposure flattened but stop/TP cancel failed. Check ${coin} open orders. ${cancelError}`);
    return { fired: false, skipped: 'fault-cancel-failed', flattened: true };
  }
  if (flattenOk) {
    await markFireOutcome(fireId, 'flattened', JSON.stringify({ reduceOid: flattenOid, reason: `fault-flattened: ${detail}` }));
    await alert(sessionId, `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: fault after fill — FLATTENED (filled-but-unstopped fault). ${detail}`);
    return { fired: false, skipped: 'fault-flattened', flattened: true };
  }
  await markFireOutcome(fireId, 'failed', `CRITICAL fault AND flatten-FAILED — possible UNSTOPPED position: ${detail}`);
  await alert(sessionId, `🚨 Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: fault AND flatten FAILED — ${coin} may be UNSTOPPED. Manual intervention required. ${detail}`);
  return { fired: false, skipped: 'fault-flatten-failed', flattened: false };
}

/** The position to size a close against: the LIVE HL position when not paper, else the
 *  paper ledger. Returns null only when the read SUCCEEDS and the coin is genuinely flat.
 *  THROWS when a LIVE position can't be read (readLiveAccount) — callers MUST
 *  fail-closed: the ledger could miss a just-placed-but-unpersisted live fill, so treating
 *  an unreadable live account as "flat" would let a flatten mark 'flattened' over a real
 *  naked position (the CRIT-B hole). */
async function loadEffectivePosition(sessionId: string, coin: string, forcePaper: boolean): Promise<Position | null> {
  if (forcePaper) return loadPosition(sessionId, coin);
  const address = getHlAccountAddress();
  if (!address) throw new Error('cannot read live position: no HL account address');
  const ch = await readLiveAccount(address); // throws on an unreadable account → caller fails closed
  const hl = ch.positions.find((p) => p.coin.toUpperCase() === coin.toUpperCase());
  if (!hl || !(hl.size > 0)) return null; // read succeeded, genuinely flat
  return { coin: coin.toUpperCase(), side: hl.side, sz: hl.size, avgEntryPx: hl.entryPx ?? 0, realizedPnlUsd: 0, feesPaidUsd: 0 };
}

/** REDUCE / CLOSE — reduce-only, sized from the EFFECTIVE (live-when-live) position so a
 *  ledger that lags the venue can't under-close. Can never open/flip (reduceOnly). */
async function fireReduce(ladder: LadderWithRungs, rung: LadderRung, sessionId: string, coin: string, fireId: string, forcePaper: boolean): Promise<LadderFireResult> {
  let pos: Position | null;
  try {
    pos = await loadEffectivePosition(sessionId, coin, forcePaper);
  } catch (e) {
    // Can't read the live position → don't blindly reduce. Skip (the position keeps its
    // existing protection); the claim is spent (one-shot), operator can re-arm.
    await markFireOutcome(fireId, 'failed', `cannot-read-position: ${e instanceof Error ? e.message : String(e)}`);
    await setRungStatus(rung.id, 'skipped');
    return skip('cannot-read-position');
  }
  if (!pos || pos.side === 'flat' || pos.sz <= 0) {
    await markFireOutcome(fireId, 'failed', 'flat');
    await setRungStatus(rung.id, 'skipped');
    return skip('flat');
  }
  // RESTRICTIVE: a reduce/close manages a position of the RUNG's side. A position on the
  // other side is not this ladder's (its own entry stopped out, and the operator or another
  // ladder opened the opposite way), so the rung must not trim or close it. Terminal, same
  // as flat: the position keeps its own protection.
  if (pos.side !== rung.side) {
    await markFireOutcome(fireId, 'failed', 'opposite-side-position');
    await setRungStatus(rung.id, 'skipped');
    return skip('opposite-side-position');
  }
  // 'reduce' trims a fraction of the CURRENT position — reduceFrac (path-independent) is
  // preferred, else the absolute sizeCoins/position, else full; 'close' = full.
  const fraction = reduceFraction({ action: rung.action, reduceFrac: rung.reduceFrac, sizeCoins: rung.sizeCoins, positionSz: pos.sz });
  const intent = buildMarketReduceOnlyClose(pos, { sessionId, clientIntentId: randomUUID(), now: Date.now(), fraction });
  if (!intent) {
    await markFireOutcome(fireId, 'failed', 'no-close-intent');
    await setRungStatus(rung.id, 'failed');
    return skip('no-close-intent');
  }
  const fill = await executeIntent(intent, { forcePaper });
  await markFireOutcome(fireId, 'filled', JSON.stringify({ reduceOid: fill.hlOrderId == null ? null : Number(fill.hlOrderId) }));
  await setRungStatus(rung.id, 'fired');
  await writeAnalysisLog({ sessionId, source: 'ladder-fire', severity: 'info', message: `FIRED ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: ${rung.action} ${coin} (frac ${fraction.toFixed(2)}, ${ladder.mode}${forcePaper ? ' · paper' : ''}).` }).catch(() => {});
  await sendDiscord(
    `💰 **LADDER BANK** ${ladder.title.slice(0, 60)} — rung ${rung.seq} ${rung.action.toUpperCase()} ${(fraction * 100).toFixed(0)}% of ${coin} (${ladder.mode}${forcePaper ? ' · paper' : ''}).`,
    'HL Ladder Watch',
  ).catch(() => {});
  return { fired: true, skipped: null, fill };
}
