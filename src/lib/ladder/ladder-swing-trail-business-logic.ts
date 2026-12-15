/**
 * PURE logic of the live structural trail (`stop_move` with `moveTo: 'swing4h'`).
 *
 * The rule is the frozen shadow exit `swing4h-v1` of the decision ledger: the stop moves
 * to each confirmed 4h swing (two bars on each side), counted on the 4h bars that opened
 * after the entry. It only tightens, and it never moves to the wrong side of the last 4h
 * close. This module prepares the bars and calls the ledger's own `trailedStop`, so the
 * live exit and the shadow exit cannot drift apart. Do not copy that function here.
 *
 * Every doubt returns a skip reason: a gap, a late feed or a malformed bar never moves a
 * stop. A skip leaves the resting stop where it is.
 */

import { trailedStop, type Bar4h } from '@/lib/skills/decision-ledger-business-logic';
import type { LadderSide } from './ladder-types';

export const SWING_BAR_MS = 4 * 3_600_000;

/** A 4h candle as the candle service returns it. `timestamp` is the open time. */
export interface SwingCandle { timestamp: number; high: number; low: number; close: number }

/** `fault` marks a skip that a healthy feed never gives (a gap, a late, off-grid, malformed
 *  or conflicting bar). A skip with no fault is an ordinary wait. */
export type SwingBarsRead = { bars: Bar4h[]; skip: null } | { bars: null; skip: string; fault: boolean };

const positive = (value: number): boolean => Number.isFinite(value) && value > 0;

/**
 * The completed 4h bars from the first bar that opened at or after the entry up to the
 * newest completed bar. The set must be whole: aligned to the 4h grid, with no gap, no
 * malformed bar and no two different bars of one time, and its last bar must be the newest
 * completed one.
 */
export function swingTrailBars(candles: SwingCandle[], entryAtMs: number, nowMs: number): SwingBarsRead {
  if (!positive(entryAtMs) || !positive(nowMs)) return { bars: null, skip: 'swing-trail: the entry has no usable time', fault: true };
  // The open can fire in this same tick, after the tick's own start time: an ordinary wait.
  if (entryAtMs > nowMs) return { bars: null, skip: 'swing-trail: no completed 4h bar since the entry', fault: false };
  const firstT = Math.ceil(entryAtMs / SWING_BAR_MS) * SWING_BAR_MS;
  const lastT = Math.floor(nowMs / SWING_BAR_MS) * SWING_BAR_MS - SWING_BAR_MS;
  if (lastT < firstT) return { bars: null, skip: 'swing-trail: no completed 4h bar since the entry', fault: false };
  const byTime = new Map<number, SwingCandle>();
  for (const candle of candles) {
    if (candle.timestamp < firstT || candle.timestamp > lastT) continue;
    if (candle.timestamp % SWING_BAR_MS !== 0) return { bars: null, skip: 'swing-trail: a 4h bar is off the 4h grid', fault: true };
    const seen = byTime.get(candle.timestamp);
    if (seen && (seen.high !== candle.high || seen.low !== candle.low || seen.close !== candle.close)) {
      return { bars: null, skip: 'swing-trail: two different 4h bars have one time', fault: true };
    }
    byTime.set(candle.timestamp, candle);
  }
  const bars: Bar4h[] = [];
  for (let t = firstT; t <= lastT; t += SWING_BAR_MS) {
    const candle = byTime.get(t);
    if (!candle) return { bars: null, skip: 'swing-trail: the 4h bars have a gap or the feed is late', fault: true };
    if (!positive(candle.high) || !positive(candle.low) || !positive(candle.close) || candle.high < candle.low || candle.close > candle.high || candle.close < candle.low) {
      return { bars: null, skip: 'swing-trail: a 4h bar is malformed', fault: true };
    }
    bars.push({ t, h: candle.high, l: candle.low, c: candle.close });
  }
  return { bars, skip: null };
}

/**
 * The stop that the rule asks for, or null when it asks for no move. `restingStopPx` is
 * the widest resting stop on the closing side (null: no stop rests). The result is always
 * tighter than that stop.
 */
export function swingTrailStop(side: LadderSide, restingStopPx: number | null, bars: Bar4h[]): number | null {
  if (restingStopPx != null && !positive(restingStopPx)) return null;
  const base = restingStopPx ?? (side === 'long' ? 0 : Number.POSITIVE_INFINITY);
  const next = trailedStop(side, base, bars);
  if (!positive(next)) return null;
  return (side === 'long' ? next > base : next < base) ? next : null;
}

/** One account fill, as far as this module reads it. `startPosition` is the signed size of
 *  the coin's position before the fill. */
export interface PositionFill { coin: string; side: 'buy' | 'sell'; sz: number; time: number; startPosition?: number | null }

/**
 * The time of the fill that opened the position the account holds NOW on `coin`: the newest
 * fill that started from flat or crossed zero. `null` when no fill in the list opened it
 * (it is older than the list). `'unreadable'` when a fill of the coin has no usable size
 * or start position: the caller must not guess.
 *
 * The trail uses it to prove that the held position is the one this ladder opened. A
 * ladder whose campaign ended stays armed, and a later position of another lane on the
 * coin must never be trailed on the bars of the old campaign.
 */
export function heldPositionOpenedAtMs(fills: PositionFill[], coin: string): number | null | 'unreadable' {
  const own = fills.filter((fill) => fill.coin.toUpperCase() === coin.toUpperCase()).sort((a, b) => b.time - a.time);
  for (const fill of own) {
    const start = fill.startPosition;
    if (start == null || !Number.isFinite(start) || !positive(fill.sz) || !positive(fill.time)) return 'unreadable';
    const after = start + (fill.side === 'buy' ? fill.sz : -fill.sz);
    if (start === 0 || start * after < 0) return fill.time;
  }
  return null;
}
