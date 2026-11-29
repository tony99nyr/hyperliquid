import { describe, it, expect } from 'vitest';
import { isTrendEntryOverrun, isTrendEntryRung, trendEntryPauseReason } from '@/lib/ladder/trend-entry-gate-business-logic';
import type { LadderRung } from '@/lib/ladder/ladder-types';
import type { TrendStanceSnapshot } from '@/lib/ladder/trend-stance-service';

const TREND = 'ETH trend-follow long — 8h bullish 84% (auto-draft · review+arm)';
const snap = (asset: string, regime = 'bullish'): TrendStanceSnapshot => ({
  generatedAtMs: 0,
  fetchedAtMs: 0,
  stances: [{ asset, enabled: true, position: 'holding', regime, regimeConfidence: 0.8 }],
});

describe('isTrendEntryRung', () => {
  it('is true only for an open or add on a trend-follow ladder', () => {
    expect(isTrendEntryRung(TREND, { action: 'open' })).toBe(true);
    expect(isTrendEntryRung(TREND, { action: 'add' })).toBe(true);
    for (const action of ['reduce', 'close', 'stop_move'] as const) expect(isTrendEntryRung(TREND, { action })).toBe(false);
    expect(isTrendEntryRung('ETH short vs trend-following flows', { action: 'open' })).toBe(false);
  });
  it('gates a rung of another coin on a trend ladder too (its own coin decides the stance)', () => {
    expect(trendEntryPauseReason('BTC', snap('eth'))).toBe('trend-stance-absent');
  });
});

describe('trendEntryPauseReason', () => {
  it('pauses on an unreadable stance, a stance without the coin, or a flip; allows a bullish stance', () => {
    expect(trendEntryPauseReason('ETH', null)).toBe('trend-stance-unreadable');
    expect(trendEntryPauseReason('ETH', snap('btc'))).toBe('trend-stance-absent');
    expect(trendEntryPauseReason('ETH', snap('eth', 'bearish'))).toBe('trend-stance-flipped');
    expect(trendEntryPauseReason('ETH', snap('eth'))).toBeNull();
  });
});

describe('isTrendEntryOverrun', () => {
  const rung = (over: Partial<LadderRung>): LadderRung => ({
    id: 'r1', ladderId: 'L1', seq: 1, coin: 'ETH', side: 'long', action: 'open', triggerKind: 'price_above', triggerPx: 2006, triggerMeta: null,
    sizeCoins: null, reduceFrac: null, riskUsd: 5, stopFrac: 0.04, leverage: 3, stopPx: null, targetPx: null, status: 'pending', cloid: 'L1:r1', ...over,
  });
  const open = rung({});
  const plan = [
    open,
    rung({ id: 'r2', action: 'add', triggerPx: 2060 }),
    rung({ id: 'r3', action: 'stop_move', triggerPx: 2060 }),
    rung({ id: 'r5', action: 'reduce', triggerPx: 2160 }),
  ];
  it('is true once the mark reaches a pending add or management trigger, false before it', () => {
    expect(isTrendEntryOverrun(plan, open, 2059, 0)).toBe(false);
    expect(isTrendEntryOverrun(plan, open, 2060, 0)).toBe(true);
  });
  it('holds a late add past a later reduce, but not past a later add', () => {
    const add1 = plan[1];
    expect(isTrendEntryOverrun(plan, add1, 2100, 0)).toBe(false); // nothing but add1-level rungs below 2160
    expect(isTrendEntryOverrun(plan, add1, 2160, 0)).toBe(true);
    expect(isTrendEntryOverrun([open, add1, rung({ id: 'a2', action: 'add', triggerPx: 2100 })], add1, 2200, 0)).toBe(false);
  });

  it('keeps an add spent once a reduce beyond it fired, even after the price falls back', () => {
    const add1 = plan[1];
    const banked = plan.map((r) => (r.id === 'r5' ? { ...r, status: 'fired' as const } : r));
    expect(isTrendEntryOverrun(banked, add1, 2070, 0)).toBe(true);
  });

  it('an add past its entry deadline never blocks the open', () => {
    const deadAdd = rung({ id: 'r2', action: 'add', triggerPx: 2060, triggerMeta: { entryDeadlineMs: 1 } });
    expect(isTrendEntryOverrun([open, deadAdd], open, 2100, 5)).toBe(false);
    expect(isTrendEntryOverrun([open, deadAdd], open, 2100, 0)).toBe(true);
  });

  it('a rung at or below the entry trigger never blocks it, and skipped rungs do not count', () => {
    expect(isTrendEntryOverrun([open, rung({ id: 'be', action: 'stop_move', triggerPx: 2006, status: 'fired' })], open, 2010, 0)).toBe(false);
    expect(isTrendEntryOverrun([open, rung({ id: 'rx', action: 'reduce', triggerPx: 2160, status: 'skipped' })], open, 2200, 0)).toBe(false);
  });
});
