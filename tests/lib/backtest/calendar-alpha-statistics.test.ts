import { describe, expect, it } from 'vitest';
import { alphaFailureReasons, summariseCalendarAlpha } from '@/lib/backtest/calendar-alpha-statistics-business-logic';
import type { AlphaReplay, AlphaTrade } from '@/lib/backtest/calendar-alpha-replay-business-logic';
import { ALPHA_DAY as D } from '@/lib/backtest/calendar-alpha-signals-business-logic';

const start = Date.parse('2025-07-08');
const end = start + 400 * D;
function replay(rs: number[]): AlphaReplay {
  const trades: AlphaTrade[] = rs.map((netR, i) => ({ entryTime: start + i * 7 * D,
    exitTime: start + (i * 7 + 1) * D, netR, grossUsd: netR * 10, feesUsd: 0,
    slippageUsd: 0, fundingUsd: 0, reason: 'time' }));
  return { trades, drawdownUsd: 10, adverseBoundDrawdownUsd: 20, maxGrossExposureUsd: 250, skippedBoundary: 0 };
}

describe('alpha inference', () => {
  it('counts campaigns, retains idle blocks and uses the full calendar for monthly dollars', () => {
    const s = summariseCalendarAlpha(replay([1, -0.5]), start, end, 1000);
    expect(s.n).toBe(2);
    expect(s.blocks).toHaveLength(15);
    expect(s.occupiedBlocks).toBe(1);
    expect(s.meanR).toBe(0.25);
    expect(s.usdPerMonth).toBeCloseTo(5 / (400 / 30.4375));
    expect(s.meanWithoutBestBlockR).toBeNull();
  });
  it('has reproducible wider bounds after counting all looks', () => {
    const r = replay(Array.from({ length: 50 }, (_, i) => i % 5 === 0 ? 3 : -0.5));
    const single = summariseCalendarAlpha(r, start, end, 2000, 1);
    const corrected = summariseCalendarAlpha(r, start, end, 2000, 12);
    expect(corrected).toEqual(summariseCalendarAlpha(r, start, end, 2000, 12));
    expect(corrected.correctedLowerR!).toBeLessThanOrEqual(single.correctedLowerR!);
    expect(corrected.adjustedNullTail).toBe(Math.min(1, corrected.nullTail! * 12));
  });
  it('cannot pass on a lucky cluster, a thin sample or a negative year', () => {
    const weak = summariseCalendarAlpha(replay([5, -0.1, -0.1, -0.1, -0.1]), start, end, 1000);
    const reasons = alphaFailureReasons(weak, weak);
    expect(reasons).toContain('mean without best block is not positive');
    expect(reasons).toContain('fewer than 40 OOS campaigns');
    expect(reasons).toContain('2026 OOS cohort is not positive');
  });
  it('reports empty samples as unmeasurable and rejects a cross-boundary outcome', () => {
    const empty = summariseCalendarAlpha(replay([]), start, end, 1000);
    expect(empty.meanR).toBeNull();
    expect(empty.correctedLowerR).toBeNull();
    expect(alphaFailureReasons(empty, empty).length).toBeGreaterThan(0);
    const r = replay([1]);
    r.trades[0].exitTime = end;
    expect(() => summariseCalendarAlpha(r, start, end, 1000)).toThrow('outside inference window');
  });
});

it('checks the adjusted tail separately and counts all twenty looks', () => {
  const strong = summariseCalendarAlpha(replay(Array.from({ length: 54 }, () => 0.2)), start, end, 1000);
  expect(strong.adjustedNullTail).toBeCloseTo(20 / 1001);
  expect(alphaFailureReasons(strong, strong)).toEqual([]);
  expect(alphaFailureReasons(strong, { ...strong, adjustedNullTail: 0.051 }))
    .toContain('adjusted null tail exceeds 0.05');
});
