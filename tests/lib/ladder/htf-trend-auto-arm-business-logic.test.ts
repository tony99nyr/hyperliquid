import { describe, expect, it } from 'vitest';
import { buildHtfTrendLadderPlan, type HtfTrendSignal } from '@/lib/ladder/htf-trend-alert-business-logic';
import { HTF_AUTO_ARM_DEADLINE_MARGIN_MS, htfAutoArmProblems, type HtfAutoArmInput } from '@/lib/ladder/htf-trend-auto-arm-business-logic';
import type { LadderRung, LadderWithRungs } from '@/lib/ladder/ladder-types';

const DAY = Date.UTC(2026, 11, 16);
const NOW = DAY + 10 * 60_000;
const sig: HtfTrendSignal = { coin: 'BTC', side: 'short', signalCloseMs: DAY, closePx: 90, channelPx: 100, stopFrac: 0.06, exitPx: 105 };
const plan = buildHtfTrendLadderPlan(sig);

/** The ladder as the database returns it after the plan is stored unchanged. */
const stored = (change: Partial<LadderWithRungs> = {}, rungChange: Partial<LadderRung> = {}): LadderWithRungs => ({
  id: 'ladder-1', title: plan.title, thesis: plan.thesis ?? null, author: 'operator', mode: 'live', status: 'draft',
  preconditionHash: null, ocoGroupId: null, leaderAddress: null,
  maxTotalNotionalUsd: plan.maxTotalNotionalUsd ?? null, maxTotalLossUsd: plan.maxTotalLossUsd ?? null, anchorPx: null,
  expiresAt: new Date(plan.expiresAtMs as number).toISOString(), activeFrom: null, armedAt: null, disarmedAt: null,
  disarmReason: null, archivedAt: null, expiryAlertAt: null, createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
  rungs: plan.rungs.map((rung, index) => ({
    id: `r${index}`, ladderId: 'ladder-1', seq: rung.seq, coin: rung.coin, side: rung.side, action: rung.action,
    triggerKind: rung.triggerKind, triggerPx: rung.triggerPx ?? null, triggerMeta: rung.triggerMeta ?? null, sizeCoins: null,
    reduceFrac: null, riskUsd: rung.riskUsd ?? null, stopFrac: rung.stopFrac ?? null, leverage: rung.leverage ?? null,
    stopPx: null, targetPx: null, status: 'pending', cloid: null, ...(index === 0 ? rungChange : {}),
  })) as LadderRung[],
  ...change,
});
const input = (change: Partial<HtfAutoArmInput> = {}): HtfAutoArmInput => ({
  ladder: stored(), plan, now: NOW, liveEnabled: true, armWarnings: [], fundingRead: true, positionCoins: ['ETH'], sameTitleCount: 1, ...change,
});

describe('htfAutoArmProblems', () => {
  it('passes the unchanged plan on a flat coin', () => {
    expect(htfAutoArmProblems(input())).toEqual([]);
  });

  it('refuses when the live switch is off or an input did not read', () => {
    expect(htfAutoArmProblems(input({ liveEnabled: false }))).toEqual(['LADDER_LIVE_ENABLED is off.']);
    expect(htfAutoArmProblems(input({ ladder: null }))).toEqual(['The draft did not read back.']);
    expect(htfAutoArmProblems(input({ fundingRead: false }))).toEqual(['The funding did not read.']);
    expect(htfAutoArmProblems(input({ positionCoins: null }))).toEqual(['The live positions did not read.']);
  });

  it('refuses a ladder that is not the plan: status, archive, author, mode, title, caps, expiry, window', () => {
    const cases: Array<Partial<LadderWithRungs>> = [
      { status: 'armed' }, { archivedAt: new Date(NOW).toISOString() }, { author: 'scout' }, { mode: 'paper' },
      { title: `${plan.title} edited` }, { maxTotalLossUsd: 500 }, { maxTotalNotionalUsd: 4000 },
      { expiresAt: new Date(DAY + 200 * 86_400_000).toISOString() }, { activeFrom: new Date(NOW).toISOString() },
    ];
    for (const change of cases) expect(htfAutoArmProblems(input({ ladder: stored(change) })), JSON.stringify(change)).not.toEqual([]);
  });

  it('refuses any changed rung value, and a missing or extra rung', () => {
    const cases: Array<Partial<LadderRung>> = [
      { riskUsd: 50 }, { stopFrac: 0.2 }, { leverage: 10 }, { triggerPx: 101 }, { side: 'long' }, { coin: 'ETH' },
      { targetPx: 80 }, { status: 'fired' }, { triggerMeta: { entryDeadlineMs: DAY + 20 * 3_600_000 } }, { triggerKind: 'price_above' },
    ];
    for (const change of cases) {
      expect(htfAutoArmProblems(input({ ladder: stored({}, change) })), JSON.stringify(change)).toContain('The rungs are not the rungs of the plan.');
    }
    const whole = stored();
    expect(htfAutoArmProblems(input({ ladder: { ...whole, rungs: whole.rungs.slice(0, 1) } }))).toContain('The rungs are not the rungs of the plan.');
    expect(htfAutoArmProblems(input({ ladder: { ...whole, rungs: [...whole.rungs, { ...whole.rungs[0], id: 'x', seq: 3, action: 'add' }] } }))).toContain('The rungs are not the rungs of the plan.');
  });

  it('refuses when another run drafted the same signal, or the count did not read', () => {
    expect(htfAutoArmProblems(input({ sameTitleCount: 2 }))).toEqual(['2 ladders have this title: another run drafted the same signal. Arm one at most and archive the other.']);
    expect(htfAutoArmProblems(input({ sameTitleCount: null }))).toEqual(['The count of ladders with this title did not read.']);
    expect(htfAutoArmProblems(input({ sameTitleCount: 0 }))).not.toEqual([]);
  });

  it('accepts stored trigger data with another key order, and refuses fields the plan does not set', () => {
    const whole = stored();
    const close = whole.rungs[1];
    const reordered = Object.fromEntries(Object.entries(close.triggerMeta ?? {}).reverse());
    expect(htfAutoArmProblems(input({ ladder: { ...whole, rungs: [whole.rungs[0], { ...close, triggerMeta: reordered }] } }))).toEqual([]);
    for (const change of [{ sizeCoins: 5 }, { stopPx: 150 }, { reduceFrac: 0.5 }] as Array<Partial<LadderRung>>) {
      expect(htfAutoArmProblems(input({ ladder: stored({}, change) })), JSON.stringify(change)).toContain('The rungs are not the rungs of the plan.');
    }
    for (const change of [{ ocoGroupId: 'g' }, { leaderAddress: '0x1' }, { anchorPx: 100 }] as Array<Partial<LadderWithRungs>>) {
      expect(htfAutoArmProblems(input({ ladder: stored(change) })), JSON.stringify(change)).toContain('The ladder has a field that the plan does not set.');
    }
  });

  it('refuses near or after the entry deadline', () => {
    const deadline = DAY + 4 * 3_600_000;
    expect(htfAutoArmProblems(input({ now: deadline - HTF_AUTO_ARM_DEADLINE_MARGIN_MS - 1 }))).toEqual([]);
    expect(htfAutoArmProblems(input({ now: deadline - HTF_AUTO_ARM_DEADLINE_MARGIN_MS }))).toEqual(['The entry deadline is too near or has passed.']);
  });

  it('refuses on an arm warning and on an open position of the coin', () => {
    expect(htfAutoArmProblems(input({ armWarnings: ['funding breaks the loss cap'] }))).toEqual(['Arm validation: funding breaks the loss cap']);
    expect(htfAutoArmProblems(input({ positionCoins: ['BTC'] }))[0]).toMatch(/A BTC position is open/);
  });
});
