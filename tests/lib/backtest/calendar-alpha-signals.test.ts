import { describe, expect, it } from 'vitest';
import { ALPHA_VARIANTS, calendarEntryDue, relativeValueZ, LOOKS, weeklyBreadth, breadthDirection,
  highActivity, sellPressureAbsorbed, ALPHA_DAY as D, ALPHA_STEP as S } from '@/lib/backtest/calendar-alpha-signals-business-logic';

describe('frozen alpha signals', () => {
  it('uses the prior distribution, excluding the signal close', () => {
    const btc = Array(21).fill(100) as number[];
    const alt = Array.from({ length: 20 }, (_, i) => 100 * Math.exp(i % 2 ? 0.01 : -0.01));
    expect(relativeValueZ([...alt, 100 * Math.exp(0.03)], btc)).toBeCloseTo(2.924, 3);
    expect(relativeValueZ(Array(21).fill(100) as number[], btc)).toBeNull();
    expect(relativeValueZ([...alt, NaN], btc)).toBeNull();
    expect(relativeValueZ(alt, btc)).toBeNull();
  });
  it('has exactly ten variants and fixed UTC entry times', () => {
    expect(ALPHA_VARIANTS).toHaveLength(10);
    expect(LOOKS).toBe(20);
    const sunday = ALPHA_VARIANTS[2];
    const us = ALPHA_VARIANTS[4];
    expect(calendarEntryDue(sunday, Date.parse('2025-07-13T00:00Z'))).toBe(true);
    expect(calendarEntryDue(sunday, Date.parse('2025-07-14T00:00Z'))).toBe(false);
    expect(calendarEntryDue(us, Date.parse('2025-07-14T12:00Z'))).toBe(true);
    expect(calendarEntryDue(us, Date.parse('2025-07-13T12:00Z'))).toBe(false);
    expect(calendarEntryDue(us, Date.parse('2025-07-14T12:01Z'))).toBe(false);
  });
});

describe('flow signals', () => {
  it('drops pre-listing bars, gaps and the traded coins without looking ahead', () => {
    const bars = Array.from({ length: 9 }, (_, i) => ({ time: i * D, close: 100 + i }));
    const series = (coin: string) => ({ coin, firstFunding: 0, bars });
    const days = weeklyBreadth([
      { ...series('BTC'), bars: bars.map((b) => ({ ...b, close: 100 })) },
      series('ETH'), series('SOL'), series('HYPE'), series('A'),
      { ...series('B'), firstFunding: 1 },
      { ...series('C'), bars: bars.filter((_, i) => i !== 2) },
    ]);
    expect(days.get(7 * D)).toBeUndefined();
    expect(days.get(8 * D)).toEqual({ votes: 1, winners: 1 });
    expect(days.get(9 * D)).toEqual({ votes: 2, winners: 2 });
    expect(breadthDirection({ votes: 49, winners: 49 })).toBe(0);
    expect(breadthDirection({ votes: 50, winners: 30 })).toBe(1);
    expect(breadthDirection({ votes: 50, winners: 20 })).toBe(-1);
    expect(breadthDirection({ votes: 50, winners: 21 })).toBe(0);
  });

  const base = { open: 100, low: 99, high: 101, close: 100 };
  it('uses the prior 20 days for turnover and never reads the open bar', () => {
    const bar = (coin: string, time: number) => {
      if (time >= 0 || time < -21 * D || coin === 'HYPE') throw new Error('Unexpected bar');
      return { ...base, time, volume: time >= -D ? 15 : 10 };
    };
    expect(highActivity(0, bar)).toBe(true);
    expect(highActivity(S, bar)).toBe(false);
    expect(highActivity(0, (coin, t) => ({ ...bar(coin, t), volume: 10 }))).toBe(false);
  });

  it('needs both volume bursts and both recoveries on the last closed bar', () => {
    const bar = (coin: string, time: number) => {
      if (time >= 0 || time < -43 * S) throw new Error('Unexpected bar');
      return { ...base, time, volume: time === -S ? 20 : 10 };
    };
    expect(sellPressureAbsorbed(0, bar)).toBe(true);
    expect(sellPressureAbsorbed(0, (c, t) => ({ ...bar(c, t), close: c === 'ETH' ? 99 : 100 }))).toBe(false);
    expect(sellPressureAbsorbed(0, (c, t) => ({ ...bar(c, t), volume: 10 }))).toBe(false);
  });
});
