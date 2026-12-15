/**
 * PURE read of the resting stops of one position, for the stop-move path.
 *
 * A ladder add places its own stop, so one position can rest several stop rows. A stop
 * move must judge "tighter" against the price at which the WHOLE position is covered, not
 * against the first row, and it must cancel every row that the new full-size stop makes
 * redundant. The old code compared and cancelled one row only: rows of earlier adds
 * stayed on the exchange and could close a later position of the coin.
 */

import type { LadderSide } from './ladder-types';

/** A resting stop row on the closing side of the position. */
export interface StopRow { oid: number; triggerPx: number; sz: number; isPositionTpsl?: boolean }

const SIZE_EPS = 1e-9;

/** True when a stop at `a` is closer to the market than a stop at `b`. */
const tighter = (side: LadderSide, a: number, b: number): boolean => (side === 'long' ? a > b + 1e-9 : a < b - 1e-9);

/**
 * The price at which the rows cover the whole position: walk from the tightest row to the
 * widest and stop where the summed size reaches the position. A size-0 position-attached
 * row covers everything. Null when the rows do not cover the position (part of it has no
 * stop), so any full-size stop reduces risk.
 */
export function fullCoverStopPx(side: LadderSide, rows: StopRow[], positionSz: number): number | null {
  const sorted = [...rows].sort((a, b) => (side === 'long' ? b.triggerPx - a.triggerPx : a.triggerPx - b.triggerPx));
  let covered = 0;
  for (const row of sorted) {
    covered += row.isPositionTpsl === true && row.sz === 0 ? positionSz : row.sz;
    if (covered >= positionSz - SIZE_EPS) return row.triggerPx;
  }
  return null;
}

/** A new full-size stop at `newStopPx` reduces risk when the rows do not already cover
 *  the whole position at that price or tighter. */
export function stopMoveReducesRisk(side: LadderSide, rows: StopRow[], positionSz: number, newStopPx: number): boolean {
  const cover = fullCoverStopPx(side, rows, positionSz);
  return cover == null || tighter(side, newStopPx, cover);
}

/** The rows that a new full-size stop at `newStopPx` makes redundant: every row that is
 *  not tighter than it. A tighter partial row stays (cancelling it would loosen its part). */
export function redundantStopOids(side: LadderSide, rows: StopRow[], newStopPx: number): number[] {
  return [...new Set(rows.filter((row) => !tighter(side, row.triggerPx, newStopPx)).map((row) => row.oid))];
}
