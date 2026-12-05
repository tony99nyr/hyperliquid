/**
 * Pins the tail lane limits (LADDER_DESK_PLAYBOOK, "Tail lane contract"). These limits
 * gate real-money entries of a 5% campaign, and they replace the account breaker and the
 * house heat gate for a tail ladder. Each limit is pinned at its boundary, and the title
 * match is pinned so no other ladder can take the lane's limits.
 */

import { describe, it, expect } from 'vitest';
import {
  TAIL_LANE, campaignOpenStopOf, campaignStartEquityOf, tailRealisedLossUsd, tailArmProblems, tailBreakerSkip, tailEntryLossUsd, tailEntrySkip, tailLaneOf,
  tailPositionHeatUsd, type TailEntryGateInput, type TailPosition,
} from '@/lib/ladder/tail-lane-business-logic';

const NOW = Date.UTC(2026, 11, 5);
const DAY = 24 * 3_600_000;

describe('tailLaneOf', () => {
  it('matches only the anchored title of an allowed coin', () => {
    expect(tailLaneOf('BTC tail-campaign short: FOMC breakdown')).toEqual({ coin: 'BTC', side: 'short' });
    expect(tailLaneOf('SOL tail-campaign long')).toEqual({ coin: 'SOL', side: 'long' });
    for (const title of ['HYPE tail-campaign long', 'my BTC tail-campaign long', 'BTC tail-campaign longer', 'BTC tail-campaign', 'btc tail-campaign long', 'BTC trend-follow long (tail-campaign)', 'BTC tail-campaign long-term']) {
      expect(tailLaneOf(title), title).toBeNull();
    }
  });
});

describe('tailArmProblems', () => {
  const rung = (seq: number, action: 'open' | 'add' | 'reduce' | 'stop_move', over = {}) => ({ seq, coin: 'BTC', side: 'long' as const, action, ...over });
  const base = { title: 'BTC tail-campaign long: CPI', expiresAtMs: NOW + 10 * DAY, now: NOW };

  it('passes one open with two adds, and every ladder outside the lane', () => {
    expect(tailArmProblems({ ...base, rungs: [rung(1, 'open'), rung(2, 'add'), rung(3, 'stop_move'), rung(4, 'add')] })).toEqual([]);
    expect(tailArmProblems({ ...base, title: 'ETH trend-follow long', rungs: [rung(1, 'open', { coin: 'ETH' }), rung(2, 'open', { coin: 'ETH' })] })).toEqual([]);
  });

  it('refuses three adds, two opens, another coin or side, and a long expiry', () => {
    expect(tailArmProblems({ ...base, rungs: [rung(1, 'open'), rung(2, 'add'), rung(3, 'add'), rung(4, 'add')] }).join()).toMatch(/at most 2 adds/);
    expect(tailArmProblems({ ...base, rungs: [rung(1, 'open'), rung(2, 'open')] }).join()).toMatch(/exactly one open/);
    expect(tailArmProblems({ ...base, rungs: [rung(1, 'reduce')] }).join()).toMatch(/exactly one open/);
    expect(tailArmProblems({ ...base, rungs: [rung(1, 'open'), rung(2, 'reduce', { coin: 'ETH' })] }).join()).toMatch(/trades ETH/);
    expect(tailArmProblems({ ...base, rungs: [rung(1, 'open', { side: 'short' })] }).join()).toMatch(/is short/);
    expect(tailArmProblems({ ...base, expiresAtMs: NOW + 15 * DAY, rungs: [rung(1, 'open')] }).join()).toMatch(/14 days/);
  });

  it('refuses a title that names the lane in a form the fire path does not match', () => {
    expect(tailArmProblems({ ...base, title: 'HYPE tail-campaign long', rungs: [rung(1, 'open', { coin: 'HYPE' })] })).toHaveLength(1);
    expect(tailArmProblems({ ...base, title: 'Tail-Campaign BTC', rungs: [rung(1, 'open')] })).toHaveLength(1);
  });
});

describe('tailBreakerSkip', () => {
  const ok = { equityUsd: 1000, dayStartEquityUsd: 1000, pauseReviewed: false, stateVerified: true };
  it('halts at a 10% daily loss, not before', () => {
    expect(tailBreakerSkip(ok)).toBeNull();
    expect(tailBreakerSkip({ ...ok, equityUsd: 901 })).toBeNull();
    expect(tailBreakerSkip({ ...ok, equityUsd: 900 })).toMatch(/tail-lane-daily-halt/);
  });
  it('pauses at $500 until the operator review, and stops below $100 whatever the review', () => {
    expect(tailBreakerSkip({ equityUsd: 500, dayStartEquityUsd: 500, pauseReviewed: false, stateVerified: true })).toMatch(/tail-lane-paused/);
    expect(tailBreakerSkip({ equityUsd: 501, dayStartEquityUsd: 501, pauseReviewed: false, stateVerified: true })).toBeNull();
    expect(tailBreakerSkip({ equityUsd: 500, dayStartEquityUsd: 500, pauseReviewed: true, stateVerified: true })).toBeNull();
    expect(tailBreakerSkip({ equityUsd: 100, dayStartEquityUsd: 100, pauseReviewed: true, stateVerified: true })).toBeNull();
    expect(tailBreakerSkip({ equityUsd: 99.99, dayStartEquityUsd: 99.99, pauseReviewed: true, stateVerified: true })).toMatch(/tail-lane-stopped/);
    expect(tailBreakerSkip({ equityUsd: 450, dayStartEquityUsd: 500, pauseReviewed: true, stateVerified: true })).toMatch(/daily-halt/);
  });
  it('refuses unreadable equity', () => {
    expect(tailBreakerSkip({ ...ok, equityUsd: Number.NaN })).toMatch(/cannot-verify/);
    expect(tailBreakerSkip({ ...ok, dayStartEquityUsd: 0 })).toMatch(/cannot-verify/);
    expect(tailBreakerSkip({ ...ok, stateVerified: false })).toMatch(/cannot-verify-tail-lane: the day-start equity is not verified/);
  });
});

describe('loss and heat', () => {
  it('prices an entry at its stop with slippage and both fees', () => {
    // Long: 0.02 * (1500 + 0.545% of 48,500 + 0.045% of 50,000). The short pays its exit costs on the higher stop price.
    expect(tailEntryLossUsd({ side: 'long', entryPx: 50_000, stopPx: 48_500, sizeCoins: 0.02 })).toBeCloseTo(0.02 * (1500 + 264.325 + 22.5), 6);
    expect(tailEntryLossUsd({ side: 'short', entryPx: 50_000, stopPx: 51_500, sizeCoins: 0.02 })).toBeCloseTo(0.02 * (1500 + 280.675 + 22.5), 6);
  });
  it('gives null for an unbounded entry', () => {
    expect(tailEntryLossUsd({ side: 'long', entryPx: 50_000, stopPx: null, sizeCoins: 0.02 })).toBeNull();
    expect(tailEntryLossUsd({ side: 'long', entryPx: 50_000, stopPx: 50_500, sizeCoins: 0.02 })).toBeNull();
    expect(tailEntryLossUsd({ side: 'long', entryPx: 50_000, stopPx: 48_500, sizeCoins: null })).toBeNull();
  });
  it('prices a position from its mark, keeps a cost for a stop in profit, and prices unstopped size hard', () => {
    const pos: TailPosition = { coin: 'BTC', side: 'long', markPx: 52_000, stoppedSz: 0.02, stopPx: 50_500, unstoppedSz: 0 };
    expect(tailPositionHeatUsd(pos)).toBeCloseTo(0.02 * (1500 + 50_500 * 0.00545), 6);
    expect(tailPositionHeatUsd({ ...pos, side: 'short', stopPx: 50_500 })).toBeCloseTo(0.02 * 50_500 * 0.00545, 6);
    expect(tailPositionHeatUsd({ ...pos, stoppedSz: 0, stopPx: null, unstoppedSz: 0.02 })).toBeCloseTo(0.02 * 52_000 * 0.3, 6);
    expect(tailPositionHeatUsd({ ...pos, stopPx: null })).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('tailEntrySkip', () => {
  // Starter: 0.026 BTC at 50,000 with a 3% stop: loss 0.026 * 1795 = 46.67 (4.7% of 1000).
  const starter = { side: 'long' as const, entryPx: 50_000, stopPx: 48_500, sizeCoins: 0.026 };
  const open = (over: Partial<TailEntryGateInput> = {}): TailEntryGateInput => ({
    lane: { coin: 'BTC', side: 'long' }, action: 'open', coin: 'BTC', rung: starter, equityUsd: 1000,
    positions: [], pendingEntries: [], firedAdds: 0, campaignStartEquityUsd: null, openStopPx: null, campaignRealisedLossUsd: null, otherCampaignLadderId: null, positionUpnlUsd: null, houseAddRiskUsd: null, ...over,
  });
  // The campaign after a rise to 54,000 with the stop moved to 52,000: equity 1104.
  const held: TailPosition = { coin: 'BTC', side: 'long', markPx: 54_000, stoppedSz: 0.026, stopPx: 52_000, unstoppedSz: 0 };
  const addRung = { side: 'long' as const, entryPx: 54_000, stopPx: 52_000, sizeCoins: 0.01 };
  const add = (over: Partial<TailEntryGateInput> = {}): TailEntryGateInput =>
    open({ action: 'add', rung: addRung, equityUsd: 1104, positions: [held], campaignStartEquityUsd: 1000, openStopPx: 48_500, campaignRealisedLossUsd: 0, positionUpnlUsd: 104, houseAddRiskUsd: 72, ...over });

  it('passes a starter inside every limit', () => {
    expect(tailEntrySkip(open())).toBeNull();
  });

  it('refuses a rung of another coin or side, and an unbounded rung', () => {
    expect(tailEntrySkip(open({ coin: 'ETH' }))).toMatch(/tail-lane-mismatch/);
    expect(tailEntrySkip(open({ rung: { ...starter, side: 'short', stopPx: 51_500 } }))).toMatch(/tail-lane-mismatch/);
    expect(tailEntrySkip(open({ rung: { ...starter, stopPx: null } }))).toMatch(/tail-lane-unbounded/);
    expect(tailEntrySkip(open({ equityUsd: 0 }))).toMatch(/cannot-verify/);
  });

  it('caps the starter at 5% of equity with fees and slippage', () => {
    expect(tailEntrySkip(open({ rung: { ...starter, sizeCoins: 0.0279 } }))).toBeNull(); // 49.85
    expect(tailEntrySkip(open({ rung: { ...starter, sizeCoins: 0.028 } }))).toMatch(/tail-starter-over-cap/); // 50.03
  });

  it('allows one campaign at a time: any BTC, ETH or SOL position blocks an open', () => {
    const eth: TailPosition = { coin: 'ETH', side: 'short', markPx: 2000, stoppedSz: 0.01, stopPx: 2050, unstoppedSz: 0 };
    expect(tailEntrySkip(open({ positions: [eth] }))).toMatch(/tail-campaign-active/);
    expect(tailEntrySkip(open({ positions: [{ ...eth, coin: 'HYPE', markPx: 60, stopPx: 61 }] }))).toBeNull();
    expect(tailEntrySkip(open({ positions: [{ ...eth, stoppedSz: 0 }] }))).toBeNull(); // a zero-size row is not a position
  });

  it('counts pending entry rungs in the 10% heat cap', () => {
    const pending = { side: 'long' as const, entryPx: 2000, stopPx: 1940, sizeCoins: 0.7 }; // 0.7 * (60 + 10 + 1.8) = 50.26
    expect(tailEntrySkip(open({ pendingEntries: [pending] }))).toBeNull(); // 46.67 + 50.26 = 96.93
    expect(tailEntrySkip(open({ pendingEntries: [pending, { ...pending, sizeCoins: 0.1 }] }))).toMatch(/tail-heat-exceeded/);
    expect(tailEntrySkip(open({ pendingEntries: [{ ...pending, stopPx: null }] }))).toMatch(/cannot-verify-tail-heat/);
  });

  it('counts the heat of a position of another lane', () => {
    const hype: TailPosition = { coin: 'HYPE', side: 'long', markPx: 60, stoppedSz: 20, stopPx: 57.5, unstoppedSz: 0 }; // 20 * (2.5 + 0.327) = 56.54
    expect(tailEntrySkip(open({ positions: [hype] }))).toMatch(/tail-heat-exceeded/);
  });

  it('caps gross notional at 3x equity', () => {
    // A 1% stop keeps the loss small while the notional is large: 0.062 * 50,000 = 3100.
    const wide = { side: 'long' as const, entryPx: 50_000, stopPx: 49_500, sizeCoins: 0.062 };
    expect(tailEntrySkip(open({ rung: wide }))).toMatch(/tail-gross-over-cap/);
    expect(tailEntrySkip(open({ rung: { ...wide, sizeCoins: 0.06 } }))).toBeNull();
  });

  it('passes an add after the stop moved, inside the 5% campaign loss', () => {
    // Position heat 0.026 * (2000 + 294.3) = 59.65; add loss 0.01 * (2000 + 270 + 48.6) = 23.19.
    // Equity if stopped: 1104 - 82.84 = 1021.16, above the starting 1000.
    expect(tailEntrySkip(add())).toBeNull();
  });

  it('refuses an add whose stop-out would lose more than 5% of the starting equity', () => {
    // Stop moved only to 48,600: position heat 0.026 * (5400 + 294.9) = 148.07.
    expect(tailEntrySkip(add({ positions: [{ ...held, stopPx: 48_600 }] }))).toMatch(/tail-campaign-loss-over-cap/);
    // Boundary: loss from start = 1000 - (equity - 82.84). Equity 1032.84 gives exactly 50.
    expect(tailEntrySkip(add({ equityUsd: 1032.5 }))).toBeNull();
    expect(tailEntrySkip(add({ equityUsd: 1032.4 }))).toMatch(/tail-campaign-loss-over-cap/);
  });

  it('keeps an add pending until the resting stop is tighter than the stop of the open', () => {
    // A campaign profit of 500 keeps the loss cap out of the way of the stop check.
    const rich = (stopPx: number | null, over: Partial<TailEntryGateInput> = {}) => tailEntrySkip(add({ equityUsd: 2000, positionUpnlUsd: 500, positions: [{ ...held, stopPx }], ...over }));
    expect(rich(48_500)).toMatch(/tail-add-stop-not-moved/);
    expect(rich(48_000)).toMatch(/tail-add-stop-not-moved/); // a looser stop
    expect(rich(48_524.24)).toMatch(/tail-add-stop-not-moved/); // 0.05% of 48,500 is 24.25
    expect(rich(48_524.25)).toBeNull();
    expect(rich(52_000, { openStopPx: null })).toMatch(/cannot-verify-tail-campaign/);
    expect(rich(52_000, { openStopPx: 0 })).toMatch(/cannot-verify-tail-campaign/);
  });

  it('measures the campaign loss cap against the profit of the campaign, not of the account', () => {
    // Stop moved by the minimum only. Position heat 0.026 * (5475 + 294.8) = 150.01, add 23.19.
    const nudged = (over: Partial<TailEntryGateInput>) => tailEntrySkip(add({ positions: [{ ...held, stopPx: 48_525 }], ...over }));
    // Another lane lifts the account to 2000, but the campaign holds 104 of open profit:
    // 1000 - (1104 - 173.2) = 69.2, over the 50 cap.
    expect(nudged({ equityUsd: 2000 })).toMatch(/tail-campaign-loss-over-cap/);
    // Losses in another lane count in full: the lower account equity is the measure.
    expect(tailEntrySkip(add({ equityUsd: 1020, positionUpnlUsd: 500 }))).toMatch(/tail-campaign-loss-over-cap/);
    expect(tailEntrySkip(add({ positionUpnlUsd: Number.NaN }))).toMatch(/tail-add-not-covered/);
  });

  it('counts a realised loss of the campaign in the cap, and no realised profit', () => {
    // Stop at 52,000: 1000 - (1104 + realised - 82.84) <= 50 needs realised >= -71.16.
    // Another lane hides the loss in the account equity (2000).
    expect(tailEntrySkip(add({ equityUsd: 2000, campaignRealisedLossUsd: -71 }))).toBeNull();
    expect(tailEntrySkip(add({ equityUsd: 2000, campaignRealisedLossUsd: -72 }))).toMatch(/tail-campaign-loss-over-cap/);
    // A positive figure is not a loss sum: the gate refuses to use it.
    expect(tailEntrySkip(add({ campaignRealisedLossUsd: 500 }))).toMatch(/cannot-verify-tail-campaign: the fills/);
    expect(tailEntrySkip(add({ campaignRealisedLossUsd: null }))).toMatch(/cannot-verify-tail-campaign: the fills/);
    expect(tailEntrySkip(add({ campaignRealisedLossUsd: Number.NaN }))).toMatch(/cannot-verify-tail-campaign: the fills/);
  });

  it('reads a tighter stop of a short campaign as a lower price', () => {
    const lane = { coin: 'BTC', side: 'short' as const };
    const short = (stopPx: number) => tailEntrySkip(add({
      lane, equityUsd: 1300, openStopPx: 51_500,
      rung: { side: 'short', entryPx: 46_000, stopPx: 48_000, sizeCoins: 0.01 },
      positions: [{ coin: 'BTC', side: 'short', markPx: 46_000, stoppedSz: 0.026, stopPx, unstoppedSz: 0 }],
    }));
    expect(short(51_500)).toMatch(/tail-add-stop-not-moved/);
    expect(short(52_000)).toMatch(/tail-add-stop-not-moved/);
    expect(short(48_000)).toBeNull();
  });

  it('refuses a third add, an add with no recorded start, no position, or an unstopped position', () => {
    expect(tailEntrySkip(add({ firedAdds: 2 }))).toMatch(/tail-max-adds/);
    expect(tailEntrySkip(add({ firedAdds: 1 }))).toBeNull();
    expect(tailEntrySkip(add({ campaignStartEquityUsd: null }))).toMatch(/cannot-verify-tail-campaign/);
    expect(tailEntrySkip(add({ positions: [] }))).toMatch(/cannot-verify-tail-campaign/);
    expect(tailEntrySkip(add({ positions: [{ ...held, side: 'short' }] }))).toMatch(/cannot-verify-tail-campaign/);
    expect(tailEntrySkip(add({ positions: [{ ...held, stoppedSz: 0.02, unstoppedSz: 0.006 }] }))).toMatch(/tail-add-unstopped/);
  });

  it('refuses an open while another armed tail ladder has a fired open', () => {
    expect(tailEntrySkip(open({ otherCampaignLadderId: 'abcdef12-0000' }))).toMatch(/tail-campaign-active \(tail ladder abcdef12/);
  });

  it('keeps an add pending when open profit does not cover it in the house model', () => {
    expect(tailEntrySkip(add({ positionUpnlUsd: 71 }))).toMatch(/tail-add-not-covered/);
    expect(tailEntrySkip(add({ positionUpnlUsd: null }))).toMatch(/tail-add-not-covered/);
    expect(tailEntrySkip(add({ houseAddRiskUsd: null }))).toMatch(/tail-add-not-covered/);
  });

  it('keeps the contract values', () => {
    expect(TAIL_LANE).toMatchObject({ starterLossFrac: 0.05, campaignLossFrac: 0.05, dailyHaltFrac: 0.1, heatCapFrac: 0.1, pauseEquityUsd: 500, stopEquityUsd: 100, maxAdds: 2, maxGrossLeverage: 3 });
    expect(TAIL_LANE.coins).toEqual(['BTC', 'ETH', 'SOL']);
  });
});

describe('tailRealisedLossUsd', () => {
  const open = { coin: 'BTC', closedPnl: 0, fee: 0.6 }; // an open: its fee only
  it('sums the losing fills of the coin, and lets no profit offset a loss', () => {
    const fills = [
      open,
      { coin: 'btc', closedPnl: -24, fee: 0.5 }, // a stopped-out add
      { coin: 'BTC', closedPnl: 150, fee: 1 }, // a profit, in the campaign or just before it
      { coin: 'BTC', closedPnl: 0.3, fee: 0.5 }, // a close that loses after its fee
      { coin: 'ETH', closedPnl: -300, fee: 1 }, // another lane
    ];
    expect(tailRealisedLossUsd(fills, 'BTC')).toBeCloseTo(-25.3);
  });

  it('is null when no fill of the coin is present: the fill of the open must be there', () => {
    expect(tailRealisedLossUsd([], 'BTC')).toBeNull();
    expect(tailRealisedLossUsd([{ coin: 'ETH', closedPnl: -3, fee: 1 }], 'BTC')).toBeNull();
    expect(tailRealisedLossUsd([{ coin: 'BTC', closedPnl: 0, fee: 0 }], 'BTC')).toBe(0);
  });

  it('is null when a fill of the coin has no readable closed P&L or fee', () => {
    expect(tailRealisedLossUsd([open, { coin: 'BTC', closedPnl: null, fee: 0.5 }], 'BTC')).toBeNull();
    expect(tailRealisedLossUsd([open, { coin: 'BTC', closedPnl: -5, fee: null }], 'BTC')).toBeNull();
    expect(tailRealisedLossUsd([open, { coin: 'BTC', closedPnl: Number.NaN, fee: 1 }], 'BTC')).toBeNull();
    expect(tailRealisedLossUsd([open, { coin: 'ETH', closedPnl: null, fee: null }], 'BTC')).toBeCloseTo(-0.6);
  });
});

describe('campaignOpenStopOf', () => {
  it('reads the planned stop of an open fire detail, and null for anything else', () => {
    expect(campaignOpenStopOf(JSON.stringify({ entryOid: 1, stopPx: 48_500, campaignStartEquityUsd: 1000 }))).toBe(48_500);
    for (const detail of [null, 'no-fill', '{"campaignStartEquityUsd":1000}', '{"stopPx":"48500"}', '{"stopPx":0}']) {
      expect(campaignOpenStopOf(detail), String(detail)).toBeNull();
    }
  });
});

describe('campaignStartEquityOf', () => {
  it('reads the starting equity of a tail open fire, and nothing else', () => {
    expect(campaignStartEquityOf(JSON.stringify({ entryOid: 1, stopPx: 9, campaignStartEquityUsd: 1012.5 }))).toBe(1012.5);
    for (const detail of [null, '', 'no-fill', '{"stopPx":9}', '{"campaignStartEquityUsd":"1000"}', '{"campaignStartEquityUsd":0}', '{"campaignStartEquityUsd":null}']) {
      expect(campaignStartEquityOf(detail), String(detail)).toBeNull();
    }
  });
});
