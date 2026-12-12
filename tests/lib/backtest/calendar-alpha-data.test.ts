import { describe, expect, it } from 'vitest';
import { completeDailyCloses, normaliseAlphaFunding, requireAlphaFunding, validateAlphaBars } from '@/lib/backtest/calendar-alpha-data-business-logic';
import { ALPHA_HOUR as H, ALPHA_STEP as S } from '@/lib/backtest/calendar-alpha-signals-business-logic';

describe('alpha data integrity', () => {
  const bars = Array.from({ length: 6 }, (_, i) =>
    ({ time: i * S, open: 100, high: 102, low: 99, close: 101 }));
  it('rejects gaps, duplicates and malformed OHLC', () => {
    expect(() => validateAlphaBars(bars)).not.toThrow();
    expect(() => validateAlphaBars(bars.slice(0, 2).concat(bars.slice(3)))).toThrow();
    expect(() => validateAlphaBars([bars[0], bars[0]])).toThrow();
    expect(() => validateAlphaBars([{ ...bars[0], low: 101 }])).toThrow();
    expect(() => validateAlphaBars([{ ...bars[0], close: Infinity }])).toThrow();
  });
  it('normalises settlement jitter without inventing missing funding', () => {
    const rates = normaliseAlphaFunding([{ time: H + 74, fundingHourly: 0.001 },
      { time: H + 82, fundingHourly: 0.001 }, { time: 2 * H, fundingHourly: -0.001 }]);
    expect(rates.size).toBe(2);
    expect(() => requireAlphaFunding(rates, H, 2 * H)).not.toThrow();
    expect(() => requireAlphaFunding(rates, H, 3 * H)).toThrow('Missing funding');
    expect(() => normaliseAlphaFunding([{ time: H, fundingHourly: 0.001 },
      { time: H + 30, fundingHourly: 0.002 }])).toThrow('Conflicting funding');
    expect(() => normaliseAlphaFunding([{ time: NaN, fundingHourly: 0 }])).toThrow();
  });
  it('never treats a partial day as a daily close', () => {
    expect([...completeDailyCloses(bars)]).toEqual([[24 * H, 101]]);
    expect(completeDailyCloses(bars.slice(1)).size).toBe(0);
  });
});
