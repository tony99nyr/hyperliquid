import { describe, it, expect } from 'vitest';
import { SWING_BAR_MS, heldPositionOpenedAtMs, swingTrailBars, swingTrailStop, type SwingCandle } from '@/lib/ladder/ladder-swing-trail-business-logic';
import { resolveShadowTrade, HOUR_MS, type PathCandle } from '@/lib/skills/decision-ledger-business-logic';

const T0 = 1_700_006_400_000; // on the 4h grid
const bar = (i: number, low: number, high: number, close: number): SwingCandle => ({ timestamp: T0 + i * SWING_BAR_MS, low, high, close });
// Lows: 102, 104, 101 (swing low), 106, 108, 112. Bar 2 is confirmed when bar 4 closes.
const RISE = [bar(0, 102, 105, 104), bar(1, 104, 108, 107), bar(2, 101, 109, 108), bar(3, 106, 112, 111), bar(4, 108, 115, 114), bar(5, 112, 118, 117)];

describe('swingTrailBars', () => {
  it('takes the completed bars from the first bar that opens at or after the entry', () => {
    const read = swingTrailBars(RISE, T0 - 1, T0 + 5 * SWING_BAR_MS + 60_000);
    expect(read.skip).toBeNull();
    expect(read.bars?.map((b) => b.t)).toEqual([0, 1, 2, 3, 4].map((i) => T0 + i * SWING_BAR_MS)); // bar 5 is in progress
    // An entry inside bar 0 drops that bar: it holds prices from before the entry.
    expect(swingTrailBars(RISE, T0 + 1, T0 + 5 * SWING_BAR_MS).bars?.[0].t).toBe(T0 + SWING_BAR_MS);
  });

  it('skips with no completed bar, a gap, a late feed, an off-grid bar or a malformed bar', () => {
    expect(swingTrailBars(RISE, T0 + 1, T0 + SWING_BAR_MS + 5).skip).toMatch(/no completed 4h bar/);
    expect(swingTrailBars(RISE.filter((_, i) => i !== 2), T0, T0 + 5 * SWING_BAR_MS).skip).toMatch(/gap/);
    expect(swingTrailBars(RISE.slice(0, 3), T0, T0 + 5 * SWING_BAR_MS).skip).toMatch(/gap or the feed is late/);
    expect(swingTrailBars([...RISE, { ...bar(1, 1, 2, 1.5), timestamp: T0 + SWING_BAR_MS + 1000 }], T0, T0 + 5 * SWING_BAR_MS).skip).toMatch(/off the 4h grid/);
    expect(swingTrailBars(RISE.map((b, i) => (i === 1 ? { ...b, low: Number.NaN } : b)), T0, T0 + 5 * SWING_BAR_MS).skip).toMatch(/malformed/);
    expect(swingTrailBars(RISE.map((b, i) => (i === 1 ? { ...b, close: 200 } : b)), T0, T0 + 5 * SWING_BAR_MS).skip).toMatch(/malformed/);
    expect(swingTrailBars(RISE, Number.NaN, T0).skip).toMatch(/no usable time/);
    // An open that fired in this same tick is an ordinary wait, not a fault.
    expect(swingTrailBars(RISE, T0 + 10, T0)).toMatchObject({ skip: 'swing-trail: no completed 4h bar since the entry', fault: false });
    // Two different bars of one time are a feed fault; a repeated equal bar is not.
    expect(swingTrailBars([...RISE, bar(2, 90, 109, 108)], T0, T0 + 5 * SWING_BAR_MS)).toMatchObject({ skip: 'swing-trail: two different 4h bars have one time', fault: true });
    expect(swingTrailBars([...RISE, RISE[2]], T0, T0 + 5 * SWING_BAR_MS).skip).toBeNull();
  });

  it('marks a wait as no fault and a broken feed as a fault', () => {
    expect(swingTrailBars(RISE, T0 + 1, T0 + SWING_BAR_MS + 5)).toMatchObject({ fault: false });
    expect(swingTrailBars(RISE.slice(0, 3), T0, T0 + 5 * SWING_BAR_MS)).toMatchObject({ fault: true });
  });
});

describe('swingTrailStop', () => {
  const bars = (n: number) => swingTrailBars(RISE, T0, T0 + n * SWING_BAR_MS).bars ?? [];

  it('moves a long stop to the confirmed swing low only after two bars on each side closed', () => {
    expect(swingTrailStop('long', 97, bars(4))).toBeNull(); // bar 2 has one bar after it
    expect(swingTrailStop('long', 97, bars(5))).toBe(101);
    expect(swingTrailStop('long', null, bars(5))).toBe(101); // no resting stop: any swing is a move
  });

  it('never loosens, and asks for no move at an equal stop', () => {
    expect(swingTrailStop('long', 101, bars(5))).toBeNull();
    expect(swingTrailStop('long', 103, bars(5))).toBeNull();
  });

  it('never moves a stop to the wrong side of the last 4h close', () => {
    const fall = [...RISE.slice(0, 4), bar(4, 99, 110, 100)]; // the close is below the swing low of 101
    expect(swingTrailStop('long', 97, swingTrailBars(fall, T0, T0 + 5 * SWING_BAR_MS).bars ?? [])).toBeNull();
  });

  it('mirrors for a short', () => {
    const drop = [bar(0, 95, 98, 96), bar(1, 92, 96, 93), bar(2, 91, 99, 92), bar(3, 88, 94, 89), bar(4, 85, 92, 86)];
    const read = swingTrailBars(drop, T0, T0 + 5 * SWING_BAR_MS).bars ?? [];
    expect(swingTrailStop('short', 103, read)).toBe(99);
    expect(swingTrailStop('short', null, read)).toBe(99);
    expect(swingTrailStop('short', 98, read)).toBeNull();
  });

  it('refuses a non-positive resting stop', () => {
    expect(swingTrailStop('long', 0, bars(5))).toBeNull();
    expect(swingTrailStop('long', Number.NaN, bars(5))).toBeNull();
  });

  it('gives the stop that the frozen shadow rule exits at on the same path', () => {
    // The same 4h path as hourly candles, then a fall that stops the shadow trade.
    const hours: PathCandle[] = [];
    for (const b of [...RISE.slice(0, 5), bar(5, 100.5, 114, 102)]) {
      for (let h = 0; h < 4; h += 1) hours.push({ t: b.timestamp + h * HOUR_MS, o: b.close, h: h === 0 ? b.high : b.close, l: h === 3 ? b.low : b.close, c: b.close });
    }
    const shadow = resolveShadowTrade({ side: 'long', entryKind: 'at-trigger', entryPx: 103, stopPx: 97, triggerAtMs: T0 }, hours, T0 + 6 * SWING_BAR_MS);
    expect(shadow.outcome).toBe('stopped');
    expect(shadow.exitPx).toBe(swingTrailStop('long', 97, bars(5)));
  });
});

describe('heldPositionOpenedAtMs', () => {
  const fill = (time: number, side: 'buy' | 'sell', sz: number, startPosition: number | null, coin = 'ETH') => ({ coin, side, sz, time, startPosition });

  it('is the newest fill that started from flat or crossed zero', () => {
    const campaign = [fill(100, 'buy', 1, 0), fill(200, 'buy', 0.5, 1), fill(300, 'sell', 0.5, 1.5)];
    expect(heldPositionOpenedAtMs(campaign, 'eth')).toBe(100);
    // The campaign closed at 400, and a new position opened at 500.
    expect(heldPositionOpenedAtMs([...campaign, fill(400, 'sell', 1, 1), fill(500, 'buy', 2, 0)], 'ETH')).toBe(500);
    // A flip through zero opens the new position too.
    expect(heldPositionOpenedAtMs([fill(100, 'sell', 1, 0), fill(600, 'buy', 3, -1)], 'ETH')).toBe(600);
    // Several partial fills of one opening order: the first one opened it.
    expect(heldPositionOpenedAtMs([fill(100, 'buy', 0.4, 0), fill(100, 'buy', 0.6, 0.4)], 'ETH')).toBe(100);
  });

  it('is null when no listed fill opened the position, and ignores other coins', () => {
    expect(heldPositionOpenedAtMs([fill(200, 'buy', 0.5, 1), fill(900, 'buy', 1, 0, 'BTC')], 'ETH')).toBeNull();
    expect(heldPositionOpenedAtMs([], 'ETH')).toBeNull();
  });

  it('is unreadable when a fill of the coin has no start position or size', () => {
    expect(heldPositionOpenedAtMs([fill(100, 'buy', 1, 0), fill(200, 'buy', 0.5, null)], 'ETH')).toBe('unreadable');
    expect(heldPositionOpenedAtMs([fill(200, 'buy', Number.NaN, 1)], 'ETH')).toBe('unreadable');
  });
});
