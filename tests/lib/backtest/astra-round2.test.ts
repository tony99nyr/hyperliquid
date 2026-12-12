import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../../../scripts/analysis/astra-round2/inputs';
import {
  grid,
  accumulation,
  candidates,
  turnover,
} from '../../../scripts/analysis/astra-round2/signals-business-logic';
import {
  DAY,
  HOUR,
  SLOT,
  settlementGrid,
  snapshotReplay,
  listingReplay,
  type Contract,
  type Signal,
} from '../../../scripts/analysis/astra-round2/replay-business-logic';
import { summary, verdict, drawdown } from '../../../scripts/analysis/astra-round2/results-business-logic';

function row(time: number, fields: Partial<Snapshot> = {}): Snapshot {
  return {
    time,
    coin: 'BTC',
    captured_at: new Date(time).toISOString(),
    mark_px: 100,
    open_interest: 100,
    funding_hourly: 0.001,
    premium: 0,
    leader_net: 1,
    leader_derisk: null,
    taker_flow: null,
    book_imbalance: null,
    af_hype_balance: null,
    ...fields,
  };
}
function contract(coin = 'A'): Contract {
  return {
    coin,
    first: 0,
    bars: new Map(
      Array.from({ length: 44 }, (_, i) => {
        const timestamp = (i + 1) * 4 * HOUR;
        return [timestamp, { timestamp, open: 100, low: 98, high: 102 }];
      }),
    ),
    rates: new Map(Array.from({ length: 180 }, (_, i) => [i * HOUR, 0.0001])),
  };
}
const period = { start: 0, end: 10 * DAY };

describe('Listing supply', () => {
  it('charges the entry and exit tiers and all 24 signed settlements', () => {
    const t = listingReplay([contract()], 'launch', period, false).trades[0];
    const qty = 250 / 99.5;
    expect(t.entry).toBe(4 * HOUR);
    expect(t.exit).toBe(28 * HOUR);
    expect(t.funding).toBeCloseTo(-qty * 100 * 0.0001 * 24);
    expect(t.net).toBeCloseTo(-qty * 0.75 - 0.00045 * (250 + qty * 100.25) - t.funding);
  });
  it('uses the stop before the next open and refuses favourable carry in the touched bar', () => {
    const a = contract();
    a.bars.get(4 * HOUR)!.high = 125;
    const t = listingReplay([a], 'launch', period, false).trades[0];
    expect(t.stopped).toBe(true);
    expect(t.exit).toBe(8 * HOUR);
    expect(t.net).toBeLessThan(-30);
    expect(t.funding).toBe(0);
  });
  it('charges a gap past the stop and rejects absent funding', () => {
    const a = contract();
    a.bars.set(8 * HOUR, { timestamp: 8 * HOUR, low: 122, open: 124, high: 128 });
    expect(listingReplay([a], 'launch', period, false).trades[0].net).toBeLessThan(-60);
    a.rates.delete(7 * HOUR);
    expect(() => listingReplay([a], 'launch', period, false)).toThrow(/funding/);
  });
  it('enforces the cap and boundaries and enters the reversal one full bar late', () => {
    const contracts = ['D', 'B', 'C', 'A'].map(contract);
    const r = listingReplay(contracts, 'launch', period, false);
    expect(r.blocked).toBe(1);
    expect(r.trades.map((x) => x.coin)).toEqual(['A', 'B', 'C']);
    expect(listingReplay(contracts, 'launch', { start: 0, end: 28 * HOUR }, false).trades).toHaveLength(0);
    contracts[0].bars.get(28 * HOUR)!.open = 99;
    const reversal = listingReplay(contracts, 'reversal', period, false).trades;
    expect(reversal).toHaveLength(1);
    expect(reversal[0]).toMatchObject({ entry: 32 * HOUR, side: 1 });
  });
});

describe('Signal timing', () => {
  it('uses the first row in tolerance and omits null votes', () => {
    const a = row(500);
    const rows = grid([a, row(700), row(SLOT + 121000)]);
    expect([...rows.values()]).toEqual([a]);
    expect(candidates(new Map([['HYPE', rows]]), new Set(), 0, DAY).rules.agreement).toHaveLength(0);
  });
  it('requires trailing history, detects a flush and distinguishes net from de-risk', () => {
    const t = 168 * HOUR;
    const history = Array.from({ length: 168 }, (_, i) => row(i * HOUR, { leader_net: 1 + (i % 2) }));
    history.push(row(t, { mark_px: 97, open_interest: 97, leader_net: 0, leader_derisk: 0.9 }));
    const { rules } = candidates(new Map([['HYPE', grid(history)]]), new Set(), t, t + DAY);
    expect(rules.flushFade[0].side).toBe(1);
    expect(rules.flushFollow[0].side).toBe(-1);
    expect(rules.crowd5m[0].side).toBe(1);
    expect(rules.retreat48h[0]).toMatchObject({ side: -1, hold: 2 * DAY });
  });
  it('drops transfer days, then compares only with clean history', () => {
    const rows = Array.from({ length: 288 * 9 + 1 }, (_, i) =>
      row(i * SLOT, {
        af_hype_balance: i + (i >= 288 ? 6000 : 0) + Math.max(i - 288 * 8, 0),
      }),
    );
    const af = accumulation(grid(rows));
    expect(af.valid).toBe(8);
    expect(af.scored.size).toBe(1);
    expect(af.scored.get(9 * DAY)?.high).toBe(true);
  });
  it('needs complete common turnover and stamps the close', () => {
    const bars = Array.from({ length: 6 * 21 }, (_, i) => ({
      t: i * 4 * HOUR,
      c: '100',
      v: i >= 120 ? '2' : '1',
    }));
    expect([...turnover([bars, bars, bars])]).toEqual([21 * DAY]);
    expect(turnover([bars.slice(1), bars, bars]).size).toBe(0);
  });
});

describe('Snapshot fills and inference', () => {
  const event: Signal = { coins: ['BTC'], time: 0, hold: HOUR, side: 1 };
  function run(rows: Snapshot[], events = [event]) {
    return snapshotReplay(
      events,
      new Map([['BTC', grid(rows)]]),
      new Map([['BTC', settlementGrid(rows, new Map())]]),
      period,
      false,
    );
  }
  it('does not backfill an entry, holds through a gap and prices stale carry adversely', () => {
    expect(run([row(2 * SLOT)]).missed).toBe(1);
    const t = run([row(SLOT, { funding_hourly: -0.1 }), row(2 * HOUR)]).trades[0];
    expect(t.stale).toBe(2);
    expect(t.late).toBe(11);
    expect(t.funding).toBeCloseTo(0.05);
    expect(t.net).toBeLessThan(-0.37);
  });
  it('settles from prior observed quotes, prefers actuals and delays the stop', () => {
    const rows = [
      row(SLOT),
      row(2 * SLOT, { mark_px: 95 }),
      row(3 * SLOT, { mark_px: 92 }),
      row(HOUR, { funding_hourly: 0.01 }),
    ];
    expect(settlementGrid(rows, new Map()).get(HOUR)?.rate).toBe(0.001);
    expect(settlementGrid(rows, new Map([[HOUR, -0.02]])).get(HOUR)?.rate).toBe(-0.02);
    const r = run(rows, [event, event]);
    expect(r.blocked).toBe(1);
    expect(r.trades[0]).toMatchObject({ stopped: true, exit: 3 * SLOT });
    expect(drawdown(r.trades)).toBeCloseTo(-r.trades[0].net);
  });
  it('keeps idle time and rejects thin or concentrated evidence', () => {
    const r = run([row(SLOT), row(HOUR + SLOT, { mark_px: 104 })]);
    const stats = summary(r, period, false, 100);
    expect(stats.month).toBeCloseTo((stats.net * 30.4375) / 10);
    expect(stats.exBest).toBeNull();
    expect(stats.blocks).toHaveLength(2);
    expect(verdict(stats, stats, stats, stats, false)).toBe('thin');
    const good = {
      ...stats,
      n: 30,
      occupied: 8,
      halves: [2, 3],
      mean: 0.2,
      tail: 0.001,
      adjusted: 0.038,
      low: 0.01,
      exBest: 0.1,
    };
    expect(verdict(good, good, good, good, false)).toBe('pass');
    expect(verdict(good, good, { ...good, adjusted: 0.2 }, good, false)).toBe('register');
    expect(verdict(good, good, { ...good, exBest: 0 }, good, false)).toBe('fail');
    expect(verdict(good, good, good, good, true)).toBe('control');
  });
});
