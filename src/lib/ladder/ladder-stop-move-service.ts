/** Stop-move execution for a claimed ladder rung. The caller owns the guard stack. */
import type { Position } from '@/types/position';
import type { LadderFireResult } from './ladder-fire-service';
import type { LadderRung, LadderWithRungs } from './ladder-types';
import { markFireOutcome, setRungStatus, markLadderDone } from './ladder-service';
import { placeStopOnHl, cancelStopOnHl } from '@/lib/trading/stop-order-service';
import { fullCoverStopPx, redundantStopOids, stopMoveReducesRisk, type StopRow } from './ladder-stop-cover-business-logic';
import { closingStopRows } from './ladder-swing-trail-service';
import { setAdvisoryStop } from '@/lib/scout/scout-watch-service';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';

interface StopMoveDeps {
  loadEffectivePosition: (sessionId: string, coin: string, forcePaper: boolean) => Promise<Position | null>;
  alert: (sessionId: string, message: string) => Promise<void>;
}

const skip = (reason: string): LadderFireResult => ({ fired: false, skipped: reason });
/** The wait between two reads that look for a new stop among the resting orders. */
const CONFIRM_RETRY_MS = 250;

/**
 * STOP_MOVE — ratchet the position's RESTING stop to triggerMeta.moveTo. RISK-REDUCING
 * ONLY, enforced live at fire: the new stop must be tighter than the current one and on
 * the protective side of the fresh mark. Ordering is place-NEW-then-cancel-OLD so the
 * position is never unstopped mid-move (both stops are reduce-only; a brief overlap is
 * harmless, an unstopped gap is not). Paper ladders simulate by updating the advisory
 * stop column. Never places an entry/exit order.
 *
 * "Tighter" is judged against the price at which the resting rows cover the WHOLE
 * position (an add rests its own stop, so several rows can rest). After the new full-size
 * stop rests, every row that is not tighter than it is cancelled, so one move leaves one
 * governing stop and no row of an earlier add stays behind.
 *
 * `swingStopPx` is the destination of a `moveTo: 'swing4h'` rung, read by the fire path
 * before the claim. The two repeating modes ('trail', 'swing4h') keep the rung pending.
 */
export async function fireStopMove(ladder: LadderWithRungs, rung: LadderRung, sessionId: string, coin: string, fireId: string, forcePaper: boolean, markPx: number, deps: StopMoveDeps, swingStopPx: number | null = null): Promise<LadderFireResult> {
  const mv = rung.triggerMeta?.moveTo;
  const isSwing = mv === 'swing4h';
  // A repeating rung stays pending: it fires again as the price or the structure moves.
  // One failed read after its claim must not end it: the next candle tries again.
  const isTrail = mv === 'trail' || isSwing;
  const unreadablePosition = async (e: unknown): Promise<LadderFireResult> => {
    await markFireOutcome(fireId, 'failed', `cannot-read-position: ${e instanceof Error ? e.message : String(e)}`);
    if (!isTrail) await setRungStatus(rung.id, 'skipped');
    return skip('cannot-read-position');
  };
  let pos: Position | null;
  try {
    pos = await deps.loadEffectivePosition(sessionId, coin, forcePaper);
  } catch (e) {
    return unreadablePosition(e);
  }
  if (!pos || pos.side === 'flat' || pos.sz <= 0) {
    await markFireOutcome(fireId, 'failed', 'flat');
    await setRungStatus(rung.id, 'skipped');
    return skip('flat');
  }
  const trailD = rung.triggerMeta?.trailDistancePx;
  const newStop = isSwing
    ? (swingStopPx ?? NaN)
    : mv === 'trail'
    ? (typeof trailD === 'number' && trailD > 0 ? (pos.side === 'long' ? markPx - trailD : markPx + trailD) : NaN)
    : mv === 'breakeven' ? pos.avgEntryPx : typeof mv === 'number' ? mv : NaN;
  if (!(Number.isFinite(newStop) && newStop > 0)) {
    // An invalid destination is a PERMANENT config error — terminate the rung even for
    // trails (only the benign not-tighter-yet case may keep a trail pending; review L5).
    await markFireOutcome(fireId, 'failed', 'invalid-moveTo');
    await setRungStatus(rung.id, 'failed');
    return skip('invalid-moveTo');
  }
  // Protective-side check vs the FRESH mark: a stop at/through the mark would fire
  // instantly (a disguised market close — that's a reduce rung's job, not ours).
  const rightSideOfMark = pos.side === 'long' ? newStop < markPx : newStop > markPx;
  if (!rightSideOfMark) {
    await markFireOutcome(fireId, 'failed', `stop ${newStop} not protective vs mark ${markPx}`);
    if (!isTrail) await setRungStatus(rung.id, 'skipped');
    return skip('stop-would-trigger');
  }

  if (forcePaper) {
    // Paper: no exchange orders — simulate the ratchet on the advisory stop column.
    // (No tighter-than-old check here: the advisory column has no authoritative "old"
    // to compare against exchange-side; paper exists to exercise the flow, not P&L.)
    await setAdvisoryStop(sessionId, coin, newStop).catch(() => false);
    await markFireOutcome(fireId, 'filled', `paper stop→${newStop}${isTrail ? ' (trail)' : ''}`);
    if (!isTrail) {
      await setRungStatus(rung.id, 'fired').catch(() => {});
      const PAPER_TERMINAL = new Set(['fired', 'skipped', 'failed', 'cancelled']);
      if (ladder.rungs.every((r) => r.id === rung.id || PAPER_TERMINAL.has(r.status))) {
        await markLadderDone(ladder.id).catch(() => {});
      }
    } // trail rungs stay PENDING on paper too — they re-fire per candle
    await writeAnalysisLog({ sessionId, source: 'ladder-fire', severity: 'info', message: `STOP-MOVE (paper) ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: ${coin} advisory stop → ${newStop}.` }).catch(() => {});
    return { fired: true, skipped: null };
  }

  // RISK-REDUCING vs the resting stops (if any): long may only RAISE, short only LOWER.
  // The comparison is with the price at which the rows cover the whole position.
  let rows: StopRow[];
  try {
    rows = await closingStopRows(coin, pos.side);
  } catch (e) {
    await markFireOutcome(fireId, 'failed', `cannot-read-resting-stop: ${e instanceof Error ? e.message : String(e)}`);
    if (!isTrail) await setRungStatus(rung.id, 'skipped');
    return skip('cannot-read-resting-stop');
  }
  // The size comes from a read AFTER the stop rows. An add that filled before this read is
  // in the size. An add that fills after it rests a stop that `rows` does not hold. So no
  // cancel below can remove the stop of a size that the new stop does not cover.
  let sz: number;
  try {
    const fresh = await deps.loadEffectivePosition(sessionId, coin, false);
    if (!fresh || fresh.side !== pos.side || !(fresh.sz > 0)) throw new Error('the position changed during the stop move');
    sz = fresh.sz;
  } catch (e) {
    return unreadablePosition(e);
  }
  const oldPx = fullCoverStopPx(pos.side, rows, sz);
  if (!stopMoveReducesRisk(pos.side, oldPx, newStop)) {
    await markFireOutcome(fireId, 'failed', isTrail ? `trail-noop (stop ${oldPx} already tighter than ${newStop} — benign, waiting)` : `not-risk-reducing (old ${oldPx} → new ${newStop}, ${pos.side})`);
    // A TRAIL that isn't tighter this candle simply waits for the next one (the rung
    // stays pending); a fixed-destination move that isn't tighter is done for good.
    if (!isTrail) await setRungStatus(rung.id, 'skipped');
    return skip('not-risk-reducing');
  }
  // Place the NEW stop first (full current size), THEN cancel the old — never unstopped.
  let newStopOid: number | null = null;
  try {
    const placed = await placeStopOnHl(coin, newStop, sz, pos.side);
    if (!placed.pushed || placed.oid == null) throw new Error('the new stop has no order id');
    newStopOid = placed.oid;
  } catch (e) {
    await markFireOutcome(fireId, 'failed', `stop-place-failed: ${e instanceof Error ? e.message : String(e)}`);
    // A fixed move is one-shot and ends here. A repeating rung stays pending: its next
    // candle claim tries again, so one exchange error does not end the trail.
    if (!isTrail) await setRungStatus(rung.id, 'failed');
    await deps.alert(sessionId, `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: stop_move FAILED to place the new ${coin} stop @ ${newStop} — the OLD stop still rests (position protected; ${isTrail ? 'the trail tries again on the next candle' : 'ratchet lost'}).`);
    return skip('stop-place-failed');
  }
  // Cancel nothing until a read shows the new stop RESTING at the full size: an accepted
  // order that filled or rests short must not cost the position its older stops.
  // The open-orders read can lag the placement by a moment: read up to three times.
  let confirmed = false;
  for (let attempt = 0; !confirmed && attempt < 3; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, CONFIRM_RETRY_MS));
    const resting = await closingStopRows(coin, pos.side).catch(() => [] as StopRow[]);
    confirmed = resting.some((row) => row.oid === newStopOid && (row.sz >= sz * (1 - 1e-9) || (row.isPositionTpsl === true && row.sz === 0)));
  }
  if (!confirmed) {
    await deps.alert(sessionId, `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: the new ${coin} stop @ ${newStop} (oid ${newStopOid}) was accepted but a read does not show it resting at the full size. No old stop was cancelled. Check the ${coin} stops.`);
  }
  // Cancel every row that the new full-size stop makes redundant (the old stop, and the
  // own stops of earlier adds). A failed cancel leaves two reduce-only stops resting: the
  // tighter one governs. Not a fault; page the operator to clean up the stale order.
  const cancelledOids: number[] = [];
  for (const oid of confirmed ? redundantStopOids(pos.side, rows, newStop) : []) {
    try {
      await cancelStopOnHl(coin, oid);
      cancelledOids.push(oid);
    } catch {
      await deps.alert(sessionId, `Ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: new ${coin} stop @ ${newStop} placed but an OLD stop (oid ${oid}) failed to cancel — cancel it manually; the tighter stop governs.`);
    }
  }
  await markFireOutcome(fireId, 'filled', JSON.stringify({ stopOid: newStopOid, stopPx: newStop, oldStopOid: cancelledOids[0] ?? null, cancelledStopOids: cancelledOids, restingConfirmed: confirmed })).catch(() => {});
  if (!isTrail) {
    await setRungStatus(rung.id, 'fired').catch(() => {});
    const TERMINAL_RUNG = new Set(['fired', 'skipped', 'failed', 'cancelled']);
    if (ladder.rungs.every((r) => r.id === rung.id || TERMINAL_RUNG.has(r.status))) {
      await markLadderDone(ladder.id).catch(() => {});
    }
  } // trail rungs stay PENDING — they re-fire per candle until expiry or a flat position
  await writeAnalysisLog({ sessionId, source: 'ladder-fire', severity: 'info', message: `STOP-MOVE ladder ${ladder.id.slice(0, 8)} rung ${rung.seq}: ${coin} ${pos.side} resting stop → ${newStop}${oldPx != null ? ` (from ${oldPx})` : ''}.` }).catch(() => {});
  await sendDiscord(
    `🔒 **STOP RATCHET** ${ladder.title.slice(0, 60)} — ${coin} ${pos.side} stop moved to $${newStop}${oldPx != null ? ` (from $${oldPx})` : ''}${mv === 'breakeven' ? ' (breakeven)' : isSwing ? ' (4h swing)' : ''}. Worst case now locked.`,
    'HL Ladder Watch',
  ).catch(() => {});
  return { fired: true, skipped: null };
}


const STOP_MOVE_BLOCKED_ALERT_MS = 30 * 60_000;
const blockedAlertAt = new Map<string, number>();

/** Test hook: forgets the blocked-move pages this instance sent. */
export function clearStopMoveBlockedAlerts(): void {
  blockedAlertAt.clear();
}

/**
 * Pages the operator when a met live stop_move cannot read its position or resting stop.
 * The rung stays pending and retries every tick, so without this page a stop that never
 * moves leaves no trace. One page per rung per 30 min on one instance; a failed send
 * gives the slot back. Fail-soft: it never throws.
 */
export async function alertStopMoveBlocked(ladder: LadderWithRungs, rung: LadderRung, why: string, now: number): Promise<void> {
  const at = blockedAlertAt.get(rung.id);
  if (at != null && now - at < STOP_MOVE_BLOCKED_ALERT_MS) return;
  blockedAlertAt.set(rung.id, now);
  const msg = `⚠️ **STOP MOVE BLOCKED** ${ladder.title.slice(0, 60)}: rung ${rung.seq} cannot read the ${rung.coin} position, resting stop or trail data, so the stop did not move. The rung retries every tick; move the stop by hand if it must move now. (${why.slice(0, 160)})`;
  const sent = await sendDiscord(msg, 'HL Ladder Watch').catch(() => false);
  if (!sent) blockedAlertAt.delete(rung.id);
}
