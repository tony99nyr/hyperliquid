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

export type SwingBarsRead = { bars: Bar4h[]; skip: null } | { bars: null; skip: string };

const positive = (value: number): boolean => Number.isFinite(value) && value > 0;

/**
 * The completed 4h bars from the first bar that opened at or after the entry up to the
 * newest completed bar. The set must be whole: aligned to the 4h grid, with no gap, no
 * duplicate and no malformed bar, and its last bar must be the newest completed one.
 */
export function swingTrailBars(candles: SwingCandle[], entryAtMs: number, nowMs: number): SwingBarsRead {
  if (!positive(entryAtMs) || !positive(nowMs) || entryAtMs > nowMs) return { bars: null, skip: 'swing-trail: the entry has no usable time' };
  const firstT = Math.ceil(entryAtMs / SWING_BAR_MS) * SWING_BAR_MS;
  const lastT = Math.floor(nowMs / SWING_BAR_MS) * SWING_BAR_MS - SWING_BAR_MS;
  if (lastT < firstT) return { bars: null, skip: 'swing-trail: no completed 4h bar since the entry' };
  const byTime = new Map<number, SwingCandle>();
  for (const candle of candles) {
    if (candle.timestamp < firstT || candle.timestamp > lastT) continue;
    if (candle.timestamp % SWING_BAR_MS !== 0) return { bars: null, skip: 'swing-trail: a 4h bar is off the 4h grid' };
    byTime.set(candle.timestamp, candle);
  }
  const bars: Bar4h[] = [];
  for (let t = firstT; t <= lastT; t += SWING_BAR_MS) {
    const candle = byTime.get(t);
    if (!candle) return { bars: null, skip: 'swing-trail: the 4h bars have a gap or the feed is late' };
    if (!positive(candle.high) || !positive(candle.low) || !positive(candle.close) || candle.high < candle.low || candle.close > candle.high || candle.close < candle.low) {
      return { bars: null, skip: 'swing-trail: a 4h bar is malformed' };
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
