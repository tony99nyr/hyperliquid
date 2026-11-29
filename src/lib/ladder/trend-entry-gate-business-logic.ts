/**
 * Trend entry gate — PURE. A trend-follow ladder has one entry thesis: the iamrossi 8h
 * stance is bullish and holding. The fire path (guard 3c) asks two questions here
 * before an open or add rung of such a ladder may enter:
 *
 *  - isTrendEntryRung: is this rung an entry (open/add) on a trend-follow ladder?
 *  - trendEntryPauseReason: may it enter on this stance snapshot? Unreadable, absent
 *    for the coin, or flipped → a skip reason. Restrictive only: the ladder stays
 *    armed, its exit and stop-move rungs still fire, and the rung can enter on a
 *    later tick when the stance reads bullish again. An outage still never counts
 *    as a flip: it pauses entries and disarms nothing.
 */

import type { TrendStance, TrendStanceSnapshot } from './trend-stance-service';
import { entryGateClosed, type LadderRung, type RungAction } from './ladder-types';
import { isTrendLadderTitle } from './trend-alert-business-logic';

/**
 * A flip = the system is readable and has left the bullish-and-holding state that
 * justified the entry. Confidence merely sagging below the entry bar while still
 * bullish+holding is NOT a flip (the old unwind triggered on regime ≠ bullish only);
 * `enabled=false` (system paused) also counts — an unmanaged signal is a dead thesis.
 */
export function isRegimeFlipped(stance: TrendStance | null): boolean {
  if (stance === null) return false; // unreadable/absent = cannot verify, never a flip
  return !stance.enabled || stance.position === 'cash' || stance.regime !== 'bullish';
}

/** The title marks the ladder; each entry rung is then checked against its OWN coin's stance. */
export function isTrendEntryRung(ladderTitle: string, rung: { action: RungAction }): boolean {
  return (rung.action === 'open' || rung.action === 'add') && isTrendLadderTitle(ladderTitle);
}

/**
 * A late entry must not land past the plan it serves. When an entry was paused (or the
 * price gapped) and the price already sits beyond the trigger of a pending add or
 * management rung (reduce, close, stop move) of the same coin, firing the open would
 * fill at the extended price and then, on the same tick, fail the adds and run the
 * reduces at about the entry price. Skip instead; the open can still fire if the price
 * comes back. The same holds for a late add and the reduces beyond it (a later add
 * does not block an earlier one).
 *
 * The invariant: an entry is spent once the plan has reached a rung beyond it, that is
 * a rung whose trigger lies strictly beyond the entry's own trigger and which is either
 * pending and met at this price, or already fired. A fired one stays reached when the
 * price falls back: a ladder that banked a reduce beyond an add never buys that add
 * back. A rung at the entry level (a breakeven stop at entry, say) never blocks it, and
 * neither does an add past its own entry deadline (it can never fire).
 */
export function isTrendEntryOverrun(rungs: LadderRung[], entry: LadderRung, markPx: number, now: number): boolean {
  const counts = (r: LadderRung) => r.action !== 'open' && (entry.action === 'open' || r.action !== 'add');
  const long = entry.side === 'long';
  return rungs.some((r) => {
    if (r.id === entry.id || r.coin.toUpperCase() !== entry.coin.toUpperCase() || !counts(r) || r.triggerPx == null) return false;
    if (entryGateClosed(r, now)) return false;
    if (r.triggerKind !== (long ? 'price_above' : 'price_below')) return false;
    const beyond = long ? r.triggerPx > (entry.triggerPx ?? -Infinity) : r.triggerPx < (entry.triggerPx ?? Infinity);
    const met = long ? markPx >= r.triggerPx : markPx <= r.triggerPx;
    return beyond && (r.status === 'fired' || (r.status === 'pending' && met));
  });
}

export function trendEntryPauseReason(coin: string, snapshot: TrendStanceSnapshot | null): string | null {
  if (!snapshot) return 'trend-stance-unreadable';
  const stance = snapshot.stances.find((s) => s.asset === coin.toLowerCase());
  if (!stance) return 'trend-stance-absent';
  return isRegimeFlipped(stance) ? 'trend-stance-flipped' : null;
}
