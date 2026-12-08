import { describe, expect, it } from 'vitest';
import {
  tailEventCandidate, tailLadderLines, tailLedgerLine, tailLimitsLine, type TailLadderView,
} from '@/lib/skills/desk-review-tail-business-logic';
import { laneReport } from '@/lib/skills/decision-ledger-business-logic';

const HOUR = 3_600_000;
const print = Date.parse('2026-12-09T19:00:00Z');
const read = (markPx: number | null, referencePx: number | null = 50_000) => ({ coin: 'BTC', eventName: 'FOMC (Dec)', printMs: print, referencePx, markPx });

describe('tailLedgerLine', () => {
  it('reports the count of an empty lane', () => {
    expect(tailLedgerLine(laneReport('tail-campaign', []))).toContain('0 of 30 attempts');
  });
  it('says so when the ledger did not read', () => {
    expect(tailLedgerLine(null)).toContain('UNAVAILABLE');
  });
});

describe('tailLimitsLine', () => {
  it('prices the caps from equity', () => {
    const line = tailLimitsLine(1000);
    expect(line).toContain('loss $50.00');
    expect(line).toContain('heat $100.00');
    expect(line).toContain('gross $3000.00');
    expect(line).not.toContain('PAUSE');
  });
  it('flags the pause at $500 and the stop below $100', () => {
    expect(tailLimitsLine(500)).toContain('PAUSE');
    expect(tailLimitsLine(500.01)).not.toContain('PAUSE');
    expect(tailLimitsLine(99.99)).toContain('The lane is over');
    expect(tailLimitsLine(100)).not.toContain('The lane is over');
  });
  it('does not invent caps without equity', () => {
    for (const equity of [null, 0, Number.NaN]) expect(tailLimitsLine(equity)).toContain('UNAVAILABLE');
  });
});

describe('tailLadderLines', () => {
  const ladder = (rungs: TailLadderView['rungs'], extra: Partial<TailLadderView> = {}): TailLadderView => (
    { id: 'abcdef1234', title: 'BTC tail-campaign short: FOMC breakdown', status: 'armed', mode: 'live', rungs, openFilled: false, startEquityUsd: null, ...extra });
  const fired = [{ action: 'open', status: 'fired' }];
  const short = { coin: 'btc', side: 'short' as const, upnlUsd: 12.5, heatUsd: 31 };
  it('skips a ladder of another lane', () => {
    expect(tailLadderLines([ladder([{ action: 'open', status: 'pending' }], { title: 'BTC rejection short' })], [])).toEqual([]);
  });
  it('shows a pending open', () => {
    expect(tailLadderLines([ladder([{ action: 'open', status: 'pending' }])], [])[0]).toContain('the open is pending');
  });
  it('does not call a skipped, failed or cancelled open pending', () => {
    for (const status of ['skipped', 'failed', 'cancelled']) {
      const line = tailLadderLines([ladder([{ action: 'open', status }])], [])[0];
      expect(line).toContain(`the open is ${status}, not pending`);
    }
  });
  it('shows an open campaign with its adds, heat and the cap from the start equity', () => {
    const rungs = [...fired, { action: 'add', status: 'fired' }, { action: 'add', status: 'pending' }];
    const line = tailLadderLines([ladder(rungs, { startEquityUsd: 1000 })], [short])[0];
    expect(line).toContain('campaign OPEN (matched to the position by coin and side), adds 1 of 2');
    expect(line).toContain('uPnL $12.50');
    expect(line).toContain('loss at the stop about $18.50');
    expect(line).toContain('campaign loss cap $50.00 (5% of the start equity $1000.00)');
  });
  it('treats a filled open fire as fired when the rung still reads pending', () => {
    const line = tailLadderLines([ladder([{ action: 'open', status: 'pending' }], { openFilled: true, startEquityUsd: 1000 })], [short])[0];
    expect(line).toContain('campaign OPEN');
  });
  it('does not hide an unreadable heat, uPnL or start equity', () => {
    const line = tailLadderLines([ladder(fired)], [{ coin: 'BTC', side: 'short', upnlUsd: null, heatUsd: null }])[0];
    expect(line).toContain('result at the stop UNAVAILABLE');
    expect(line).toContain('uPnL n/a');
    expect(line).toContain('campaign loss cap UNAVAILABLE');
  });
  it('adds the open loss to the heat', () => {
    const line = tailLadderLines([ladder(fired, { startEquityUsd: 1000 })], [{ ...short, upnlUsd: -30 }])[0];
    expect(line).toContain('loss at the stop about $61.00');
    expect(tailLadderLines([ladder(fired)], [{ ...short, upnlUsd: 40 }])[0]).toContain('the stop locks about $9.00 of profit');
  });
  it('lists a live tail-coin position that no tail ladder explains', () => {
    expect(tailLadderLines([], [short])[0]).toContain('BTC short position is live and no listed tail ladder opened it');
    expect(tailLadderLines([ladder(fired)], [short])).toHaveLength(1);
    expect(tailLadderLines([ladder(fired)], [{ ...short, side: 'long' }])).toHaveLength(2);
  });
  it('does not let a pending or paper ladder explain a live position', () => {
    const pending = tailLadderLines([ladder([{ action: 'open', status: 'pending' }])], [short]);
    expect(pending).toHaveLength(2);
    expect(pending[0]).toContain('the open is pending. BLOCKED while the BTC position is live.');
    expect(pending[1]).toContain('no listed tail ladder opened it');
    const paper = tailLadderLines([ladder(fired, { mode: 'paper' })], [short]);
    expect(paper[0]).toContain('mode paper. It cannot fire on the live watcher');
    expect(paper[1]).toContain('no listed tail ladder opened it');
  });
  it('asks for a disarm when the campaign ended', () => {
    expect(tailLadderLines([ladder(fired)], [])[0]).toContain('The campaign ended: disarm this ladder');
  });
  it('does not take a position on the other side for the campaign', () => {
    const line = tailLadderLines([ladder(fired)], [{ ...short, side: 'long' }])[0];
    expect(line).toContain('the live BTC position is long');
    expect(line).not.toContain('campaign OPEN');
  });
});

describe('tailEventCandidate', () => {
  const now = print + 3 * HOUR;
  it('ignores a print in the future or older than 48h', () => {
    expect(tailEventCandidate(read(49_000), print - 1, null)).toBeNull();
    expect(tailEventCandidate(read(49_000), print + 48 * HOUR + 1, null)).toBeNull();
    expect(tailEventCandidate(read(49_000), print + 48 * HOUR, null)).not.toBeNull();
  });
  it('needs a move of 1% from the reference', () => {
    expect(tailEventCandidate(read(49_501), now, null)?.qualifies).toBe(false);
    const short = tailEventCandidate(read(49_500), now, null);
    expect(short?.qualifies).toBe(true);
    expect(short?.line).toContain('CANDIDATE short');
    expect(tailEventCandidate(read(50_500), now, null)?.line).toContain('CANDIDATE long');
  });
  it('blocks a candidate when the next FOMC or CPI print is within 24h', () => {
    const blocked = tailEventCandidate(read(49_000), now, now + 24 * HOUR);
    expect(blocked?.qualifies).toBe(false);
    expect(blocked?.line).toContain('BLOCKED');
    expect(tailEventCandidate(read(49_000), now, now + 24 * HOUR + 1)?.qualifies).toBe(true);
    expect(tailEventCandidate(read(49_000), now, now - 1)?.qualifies).toBe(true);
  });
  it('tells a candidate to be flat before a print inside the 14-day hold', () => {
    expect(tailEventCandidate(read(49_000), now, now + 30 * HOUR)?.line).toContain('Be flat before the next FOMC or CPI print, 30h away');
    expect(tailEventCandidate(read(49_000), now, now + 15 * 24 * HOUR)?.line).not.toContain('Be flat');
  });
  it('says UNAVAILABLE without a reference or a mark', () => {
    for (const item of [read(null), read(49_000, null), read(49_000, 0)]) {
      const out = tailEventCandidate(item, now, null);
      expect(out?.qualifies).toBe(false);
      expect(out?.line).toContain('UNAVAILABLE');
    }
  });
});
