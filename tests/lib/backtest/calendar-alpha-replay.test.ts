import { describe, expect, it } from 'vitest';
import { replayCalendarAlpha, type AlphaMarket } from '@/lib/backtest/calendar-alpha-replay-business-logic';
import { ALPHA_VARIANTS, ALPHA_DAY as D, ALPHA_HOUR as H, ALPHA_STEP as S } from '@/lib/backtest/calendar-alpha-signals-business-logic';

const start = Date.parse('2025-07-14'); // Monday
function fixture(end: number, rate = 0): AlphaMarket[] {
  return (['BTC', 'ETH', 'SOL'] as const).map((coin) => ({ coin,
    bars: Array.from({ length: (end - start + 30 * D) / S + 1 }, (_, i) =>
      ({ time: start - 30 * D + i * S, volume: 100, open: 100, high: 100, low: 100, close: 100 })),
    funding: new Map(Array.from({ length: (end - start) / H + 1 }, (_, i) => [start + i * H, rate])),
  }));
}

describe('two-leg alpha accounting', () => {
  it('charges both fees and every held funding hour, excluding entry and including exit', () => {
    const end = start + 2 * D;
    const result = replayCalendarAlpha(fixture(end, 0.001), ALPHA_VARIANTS[3], start, end, 0);
    expect(result.trades).toHaveLength(1);
    const t = result.trades[0];
    expect(t.fundingUsd).toBeCloseTo(6); // 250 * 24 * 0.001
    expect(t.feesUsd).toBeCloseTo(0.225);
    expect(t.netR).toBeCloseTo(-0.6225);
    expect(result.drawdownUsd).toBeGreaterThanOrEqual(6.225 - 1e-9);
    expect(t.exitTime).toBe(start + D);
  });
  it('uses historical marks for funding, never a later close', () => {
    const end = start + 2 * D;
    const markets = fixture(end, 0.001);
    for (const m of markets) {
      const b = m.bars.find((b) => b.time === start)!;
      b.high = b.close = 200;
    }
    const t = replayCalendarAlpha(markets, ALPHA_VARIANTS[3], start, end, 0).trades[0];
    expect(t.fundingUsd).toBeCloseTo(6);
  });
  it('reconciles the net with gross minus fees, slippage and signed funding', () => {
    const end = start + 2 * D;
    const t = replayCalendarAlpha(fixture(end, -0.001), ALPHA_VARIANTS[3], start, end).trades[0];
    expect(t.fundingUsd).toBeLessThan(0);
    expect(t.slippageUsd).toBeGreaterThan(0);
    expect(t.netR * 10).toBeCloseTo(t.grossUsd - t.feesUsd - t.slippageUsd - t.fundingUsd, 10);
  });
  it('executes a close-observed risk stop at the next open including a gap', () => {
    const end = start + 2 * D;
    const markets = fixture(end);
    for (const m of markets) {
      const signal = m.bars.find((b) => b.time === start)!;
      signal.low = signal.close = 90;
      const fill = m.bars.find((b) => b.time === start + S)!;
      fill.low = fill.open = 80;
    }
    const result = replayCalendarAlpha(markets, ALPHA_VARIANTS[3], start, end, 0);
    expect(result.trades[0].reason).toBe('risk');
    expect(result.trades[0].exitTime).toBe(start + S);
    expect(result.trades[0].netR).toBeLessThan(-5);
    expect(result.adverseBoundDrawdownUsd).toBeGreaterThanOrEqual(result.drawdownUsd);
  });
  it('does not fabricate an intrabar pair stop from non-simultaneous lows', () => {
    const end = start + 2 * D;
    const markets = fixture(end);
    for (const m of markets) m.bars.find((b) => b.time === start)!.low = 50;
    const result = replayCalendarAlpha(markets, ALPHA_VARIANTS[3], start, end, 0);
    expect(result.trades[0].reason).toBe('time');
    expect(result.adverseBoundDrawdownUsd).toBeGreaterThan(120);
    expect(result.drawdownUsd).toBeLessThan(1);
  });
  it('purges boundary holds before entry and fails missing funding', () => {
    const end = start + D;
    const markets = fixture(end);
    const result = replayCalendarAlpha(markets, ALPHA_VARIANTS[3], start, end);
    expect(result.trades).toHaveLength(0);
    expect(result.skippedBoundary).toBe(1);
    markets[0].funding.delete(start + H);
    expect(() => replayCalendarAlpha(markets, ALPHA_VARIANTS[3], start, end)).toThrow('Missing funding');
  });
  it('lags pair signals a full bar, earns short funding and requires a fresh episode', () => {
    const end = start + 10 * D;
    const markets = fixture(end, 0.001);
    const eth = markets[1];
    for (const b of eth.bars) {
      const day = Math.floor((b.time - start) / D);
      const value = day < -1 ? 100 * Math.exp(day % 2 ? 0.01 : -0.01) : 110;
      b.open = b.high = b.low = b.close = value;
    }
    const result = replayCalendarAlpha(markets, ALPHA_VARIANTS[0], start, end, 0);
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].entryTime).toBe(start + S);
    expect(result.trades[0].fundingUsd).toBeCloseTo(0);
    expect(result.trades[0].netR).toBeCloseTo(-0.0225);
    // A change after the signal can alter the fill, but cannot move the signal earlier.
    eth.bars.find((b) => b.time === start + S)!.high = 120;
    expect(replayCalendarAlpha(markets, ALPHA_VARIANTS[0], start, end, 0).trades[0].entryTime).toBe(start + S);
  });
});

describe('flow campaign timing', () => {
  it('trades the breadth direction after a delay and charges the correct side', () => {
    const end = start + 6 * D;
    const markets = fixture(end);
    markets[1].funding.set(start + S + H, 0.001);
    const variant = ALPHA_VARIANTS[6];
    const run = (winners: number) => replayCalendarAlpha(markets, variant, start, end, 0,
      new Map([[start, { votes: 100, winners }], [start + D, { votes: 100, winners }]]));
    const trades = run(60).trades;
    expect(trades).toHaveLength(1);
    expect(trades[0].entryTime).toBe(start + S);
    expect(trades[0].fundingUsd).toBeCloseTo(0.125);
    expect(run(40).trades[0].fundingUsd).toBeCloseTo(-0.125);
    expect(run(50).trades).toHaveLength(0);
    expect(() => replayCalendarAlpha(markets, variant, start, end)).toThrow('Missing breadth');
  });

  it('buys HYPE against ETH on high turnover and ignores BTC funding', () => {
    const end = start + 4 * D;
    const markets = fixture(end);
    for (const m of markets) {
      for (const b of m.bars) if (b.time >= start - D && b.time < start) b.volume *= 2;
    }
    const hype: AlphaMarket = { ...markets[0], coin: 'HYPE', funding: new Map(markets[0].funding) };
    markets[0].funding.set(start + S + H, 0.1);
    markets[1].funding.set(start + S + H, 0.002);
    hype.funding.set(start + S + H, 0.001);
    const result = replayCalendarAlpha([...markets, hype], ALPHA_VARIANTS[8], start, end, 0);
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitTime).toBe(start + S + 2 * D);
    expect(result.trades[0].fundingUsd).toBeCloseTo(-0.125);
  });

  it('waits a full bar after absorption and rejects truncated execution inputs', () => {
    const end = start + 2 * D;
    const markets = fixture(end);
    for (const m of markets) {
      const b = m.bars.find((x) => x.time === start - S)!;
      b.volume *= 2;
      b.low = 98;
    }
    const result = replayCalendarAlpha(markets, ALPHA_VARIANTS[9], start, end);
    expect(result.trades[0].entryTime).toBe(start + S);
    markets[0].bars = markets[0].bars.filter((b) => b.time < end - S);
    expect(() => replayCalendarAlpha(markets, ALPHA_VARIANTS[9], start, end)).toThrow('Missing BTC bar');
  });
});
