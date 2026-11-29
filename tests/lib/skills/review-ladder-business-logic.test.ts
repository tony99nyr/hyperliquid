import { describe, it, expect } from 'vitest';
import { firstLiveStopRead, netLivePositions, readableStopCoins, reviewLadder, settleMissingStops, rubricSignalScore, RUBRIC_SIGNAL_MAX_AGE_MS, type LadderReviewContext } from '@/lib/skills/review-ladder-business-logic';
import type { LadderRung, LadderWithRungs, RungAction } from '@/lib/ladder/ladder-types';

const NOW = 1_700_000_000_000;

function rung(over: Partial<LadderRung>): LadderRung {
  return {
    id: 'r', ladderId: 'L', seq: 1, coin: 'HYPE', side: 'long', action: 'open',
    triggerKind: 'price_above', triggerPx: null, triggerMeta: null,
    sizeCoins: null, reduceFrac: null, riskUsd: null, stopFrac: null, leverage: null,
    stopPx: null, targetPx: null, status: 'pending', cloid: null, ...over,
  };
}

function ladder(rungs: LadderRung[], over: Partial<LadderWithRungs> = {}): LadderWithRungs {
  return {
    id: '54118e71-0000-0000-0000-000000000000', title: 'HYPE long', thesis: null,
    author: 'operator', mode: 'live', status: 'draft', preconditionHash: null, ocoGroupId: null, leaderAddress: null,
    maxTotalNotionalUsd: 100, maxTotalLossUsd: 20, anchorPx: null, expiresAt: new Date(NOW + 7 * 86_400_000).toISOString(), activeFrom: null,
    armedAt: null, disarmedAt: null, disarmReason: null, archivedAt: null, expiryAlertAt: null,
    createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(), rungs, ...over,
  };
}

const ctx: LadderReviewContext = {
  midByCoin: { HYPE: 64.7 }, fundingByCoin: { HYPE: 0.0000125 }, accountEquityUsd: 980,
  signalScore: null, timingScore: null, now: NOW,
};

const CLEAN = [
  rung({ seq: 1, action: 'open', triggerPx: 66, riskUsd: 6, stopFrac: 0.144, leverage: 2 }),
  rung({ seq: 2, action: 'add', triggerPx: 72, riskUsd: 3, stopFrac: 0.083, leverage: 2 }),
  rung({ seq: 3, action: 'reduce', triggerPx: 74.5, reduceFrac: 0.4 }),
  rung({ seq: 4, action: 'reduce', triggerPx: 80, reduceFrac: 0.4 }),
];

describe('reviewLadder — clean half-size ladder', () => {
  const sc = reviewLadder(ladder(CLEAN), ctx);

  it('has no blockers and a non-blocked verdict', () => {
    expect(sc.blockers).toEqual([]);
    expect(sc.verdict).not.toMatch(/BLOCKED/);
  });
  it('scores risk highly (well-managed)', () => {
    expect(sc.riskScore).toBeGreaterThanOrEqual(8);
    const liq = sc.riskPillars.find((p) => p.key === 'liq')!;
    expect(liq.score).toBe(10); // wide stop clears liq comfortably at 2x
  });
  it('exposes the engine worst-case (slip-aware) and % of equity', () => {
    expect(sc.worstCaseLossWithFundingUsd).toBeGreaterThan(10); // ~$16, not the ~$9 at-stop
    expect(sc.worstCaseLossWithFundingUsd).toBeLessThan(20);    // under the cap
    expect(sc.pctOfEquity).toBeCloseTo((sc.worstCaseLossWithFundingUsd / 980) * 100, 1);
  });
  it('every pillar is a 0-10 number on both axes', () => {
    for (const p of [...sc.riskPillars, ...sc.upsidePillars]) {
      expect(p.score).toBeGreaterThanOrEqual(0);
      expect(p.score).toBeLessThanOrEqual(10);
    }
    expect(sc.riskPillars).toHaveLength(6);
    expect(sc.upsidePillars).toHaveLength(4);
  });
});

describe('reviewLadder — loss-cap breach blocks', () => {
  it('flags a blocker and tanks the loss pillar when worst case exceeds the cap', () => {
    const sc = reviewLadder(ladder(CLEAN, { maxTotalLossUsd: 10 }), ctx); // cap below the ~$16 worst case
    expect(sc.blockers.some((b) => /exceeds the loss cap/i.test(b))).toBe(true);
    expect(sc.verdict).toMatch(/BLOCKED/);
    expect(sc.riskPillars.find((p) => p.key === 'loss')!.score).toBeLessThanOrEqual(2);
  });
});

describe('reviewLadder — martingale add blocks pyramiding', () => {
  it('flags a non-decreasing add as a blocker', () => {
    const martingale = [
      rung({ seq: 1, action: 'open', triggerPx: 66, riskUsd: 6, stopFrac: 0.144, leverage: 2 }),
      // riskUsd 8 with a tight stop sizes the add BIGGER than the core → averaging-up.
      rung({ seq: 2, action: 'add' as RungAction, triggerPx: 72, riskUsd: 8, stopFrac: 0.05, leverage: 2 }),
    ];
    const sc = reviewLadder(ladder(martingale, { maxTotalLossUsd: 100 }), ctx);
    expect(sc.blockers.some((b) => /DECREASE|averaging/i.test(b))).toBe(true);
    expect(sc.riskPillars.find((p) => p.key === 'pyr')!.score).toBeLessThanOrEqual(2);
  });
});

describe('reviewLadder — judgment pillar', () => {
  it('is neutral + flagged when no signal/timing supplied', () => {
    const sc = reviewLadder(ladder(CLEAN), ctx);
    const t = sc.upsidePillars.find((p) => p.key === 'thesis')!;
    expect(t.score).toBe(5);
    expect(t.note).toMatch(/NOT scored/i);
  });
  it('uses caller-supplied signal/timing when given', () => {
    const sc = reviewLadder(ladder(CLEAN), { ...ctx, signalScore: 8, timingScore: 6 });
    const t = sc.upsidePillars.find((p) => p.key === 'thesis')!;
    expect(t.score).toBe(7); // mean(8,6)
  });
  it('names the signal source in the note', () => {
    const sc = reviewLadder(ladder(CLEAN), { ...ctx, signalScore: 7, signalSource: 'rubric ADR-0006, auto' });
    expect(sc.upsidePillars.find((p) => p.key === 'thesis')!.note).toMatch(/rubric ADR-0006/);
  });
});

describe('reviewLadder — live resting stop supersedes the projection for FIRED rungs', () => {
  // Fired core: projection derives stop 66×(1−0.144)=56.496 (ON the 56.5 magnet), but the
  // LIVE resting stop was tightened to 59.85 (clean). The live one must win.
  const FIRED = [
    rung({ seq: 1, action: 'open', triggerPx: 66, riskUsd: 6, stopFrac: 0.144, leverage: 2, status: 'fired' }),
    rung({ seq: 3, action: 'reduce', triggerPx: 77, reduceFrac: 0.4 }),
  ];

  it('scores the live stop, not the projected magnet', () => {
    const sc = reviewLadder(ladder(FIRED, { status: 'armed' }), { ...ctx, liveStopByCoin: { HYPE: 59.85 } });
    const stop = sc.riskPillars.find((p) => p.key === 'stop')!;
    expect(stop.note).not.toMatch(/56\.5 round level/);
    expect(stop.note).toMatch(/live resting stop/);
    // width vs mark 64.7: (64.7−59.85)/64.7 ≈ 7.5% → clean 10 (no magnet on 59.85)
    expect(stop.score).toBe(10);
  });

  it('read-ok-but-NO-stop on a fired coin = NAKED live position → blocker', () => {
    const sc = reviewLadder(ladder(FIRED, { status: 'armed' }), { ...ctx, liveStopByCoin: { HYPE: null } });
    expect(sc.blockers.some((b) => /naked/i.test(b))).toBe(true);
    expect(sc.riskPillars.find((p) => p.key === 'stop')!.score).toBe(0);
  });

  it('unreadable (key absent) falls back to the projection — old behavior', () => {
    const sc = reviewLadder(ladder(FIRED, { status: 'armed' }), { ...ctx, liveStopByCoin: {} });
    const stop = sc.riskPillars.find((p) => p.key === 'stop')!;
    expect(stop.note).toMatch(/56\.5 round level/); // the projected magnet flag returns
  });

  it('an UNFIRED draft never consults live stops (projection as before)', () => {
    const sc = reviewLadder(ladder(CLEAN), { ...ctx, liveStopByCoin: { HYPE: null } });
    expect(sc.blockers.some((b) => /naked/i.test(b))).toBe(false);
    expect(sc.liveWorstCaseUsd).toBeNull();
  });

  it('mark-to-live worst case: live position @ live stop (slipped) + pending rung risk', () => {
    // Live: 0.62 @ 66.103, stop 59.85 → slipped fill 53.865 → (66.103−53.865)×0.62 ≈ $7.59.
    // Plus the pending add rung's projected risk: entry 72, stopFrac 0.083 → stop 66.024,
    // size = 3/(72×0.083) ≈ 0.502 → slipped fill 59.42 → (72−59.42)×0.502 ≈ $6.31.
    const withAdd = [
      rung({ seq: 1, action: 'open', triggerPx: 66, riskUsd: 6, stopFrac: 0.144, leverage: 2, status: 'fired' }),
      rung({ seq: 2, action: 'add', triggerPx: 72, riskUsd: 3, stopFrac: 0.083, leverage: 2, status: 'pending' }),
    ];
    const sc = reviewLadder(ladder(withAdd, { status: 'armed' }), {
      ...ctx,
      liveStopByCoin: { HYPE: 59.85 },
      livePositionByCoin: { HYPE: { sz: 0.62, entryPx: 66.103, side: 'long' } },
    });
    expect(sc.liveWorstCaseUsd).not.toBeNull();
    expect(sc.liveWorstCaseUsd!).toBeGreaterThan(13);
    expect(sc.liveWorstCaseUsd!).toBeLessThan(15); // ≈ 7.59 + 6.31 ≈ 13.9
    // and the planned consent-surface number is untouched (still the projection)
    expect(sc.worstCaseLossWithFundingUsd).toBeGreaterThan(sc.liveWorstCaseUsd! - 5);
  });

  it('live worst case omitted when the live position is unreadable', () => {
    const sc = reviewLadder(ladder(FIRED, { status: 'armed' }), { ...ctx, liveStopByCoin: { HYPE: 59.85 }, livePositionByCoin: {} });
    expect(sc.liveWorstCaseUsd).toBeNull();
  });
});

describe('rubricSignalScore (rubric → thesis pillar)', () => {
  it('maps opportunity 0-100 → 0-10 when fresh', () => {
    expect(rubricSignalScore(63, NOW - 3_600_000, NOW)).toBe(6.3);
    expect(rubricSignalScore(100, NOW, NOW)).toBe(10);
    expect(rubricSignalScore(0, NOW, NOW)).toBe(0);
  });
  it('returns null when stale, missing, or from the future', () => {
    expect(rubricSignalScore(63, NOW - RUBRIC_SIGNAL_MAX_AGE_MS - 1, NOW)).toBeNull();
    expect(rubricSignalScore(63, null, NOW)).toBeNull();
    expect(rubricSignalScore(null, NOW, NOW)).toBeNull();
    expect(rubricSignalScore(63, NOW + 60_000, NOW)).toBeNull();
  });
  it("only 'both-gated' (the kill-gates) zeroes the score; advisory reasons keep the number", () => {
    expect(rubricSignalScore(80, NOW, NOW, 'both-gated')).toBe(0);
    expect(rubricSignalScore(35, NOW, NOW, 'below-bar')).toBe(3.5);
    expect(rubricSignalScore(35, NOW, NOW, 'portfolio-cap')).toBe(3.5);
  });
});

describe('rewardRisk — nearest target is side-aware', () => {
  it('a SHORT measures R to the HIGHEST (nearest) target, not the lowest', () => {
    const shortLadder = ladder([
      rung({ seq: 1, action: 'open', side: 'short', triggerKind: 'price_below', triggerPx: 1743, riskUsd: 4, stopFrac: 0.0419, leverage: 2 }),
      rung({ seq: 2, action: 'reduce', side: 'short', triggerKind: 'price_below', triggerPx: 1670, reduceFrac: 0.5 }),
      rung({ seq: 3, action: 'reduce', side: 'short', triggerKind: 'price_below', triggerPx: 1590, reduceFrac: 0.5 }),
    ], { maxTotalLossUsd: 15, maxTotalNotionalUsd: 110 });
    const sc = reviewLadder(shortLadder, { ...ctx, midByCoin: { HYPE: 1750 } });
    const rr = sc.upsidePillars.find((p) => p.key === 'rr')!;
    expect(rr.note).toMatch(/1670/); // nearest, NOT 1590
  });
});

describe('netLivePositions — the live ledger as HL nets it', () => {
  it('sums the sessions on one coin, size-weighting the entry', () => {
    expect(netLivePositions([
      { coin: 'eth', side: 'long', sz: 1, entryPx: 100 },
      { coin: 'ETH', side: 'long', sz: 3, entryPx: 200 },
    ])).toEqual({ ETH: { side: 'long', sz: 4, entryPx: 175 } });
  });
  it('leaves out a coin with rows on both sides', () => {
    expect(netLivePositions([
      { coin: 'BTC', side: 'long', sz: 1, entryPx: 1 },
      { coin: 'BTC', side: 'short', sz: 1, entryPx: 1 },
    ])).toEqual({});
  });
});

describe('readableStopCoins — proves the local HL account is the production one', () => {
  const ledger = { ETH: { side: 'long' as const, sz: 0.3, entryPx: 3000 }, BTC: { side: 'short' as const, sz: 0.01, entryPx: 90000 } };
  it('reads a coin whose HL position matches the ledger, within float rounding', () => {
    expect(readableStopCoins(['ETH'], ledger, [{ coin: 'ETH', side: 'long', size: 0.1 + 0.2 }])).toEqual({ readable: ['ETH'], fallback: [] });
  });
  it('falls back for another size, another side, no HL position or no ledger row', () => {
    const hl = [
      { coin: 'ETH', side: 'long' as const, size: 0.31 },
      { coin: 'BTC', side: 'long' as const, size: 0.01 },
    ];
    expect(readableStopCoins(['ETH', 'BTC', 'SOL', 'HYPE'], { ...ledger, SOL: { side: 'long', sz: 5, entryPx: 1 } }, hl)).toEqual({
      readable: [],
      fallback: ['ETH', 'BTC', 'SOL', 'HYPE'],
    });
  });
});

describe('reviewLadder — projected-stop checks apply only to rungs on the projection', () => {
  // The arm-time stop 70 sits above the 66 long entry (mis-sided), but the rung fired and
  // HL shows a verified live stop at 59.85.
  const MIS_PROJECTED = [
    rung({ seq: 1, action: 'open', triggerPx: 66, sizeCoins: 0.62, stopPx: 70, leverage: 2, status: 'fired' }),
  ];
  const live = {
    liveStopByCoin: { HYPE: 59.85 },
    livePositionByCoin: { HYPE: { sz: 0.62, entryPx: 66.1, side: 'long' as const } },
  };
  const stopBlockers = (sc: ReturnType<typeof reviewLadder>) => sc.blockers.filter((b) => /stop/i.test(b));

  it('a verified live stop clears the projected mis-sided stop', () => {
    const sc = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), { ...ctx, ...live });
    expect(stopBlockers(sc)).toEqual([]);
    expect(sc.riskPillars.find((p) => p.key === 'stop')!.score).toBeGreaterThan(0);
  });

  it('the projected mis-sided stop still blocks when the live stop is unreadable', () => {
    const sc = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), { ...ctx, liveStopByCoin: {} });
    expect(stopBlockers(sc)).toEqual(['A protective stop is missing or on the wrong side.']);
  });

  it('a live stop above the mark of a live long blocks', () => {
    const sc = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), { ...ctx, ...live, liveStopByCoin: { HYPE: 65 } });
    expect(stopBlockers(sc)).toEqual(['HYPE: the live stop 65 is not on the loss side of the long position at mark 64.7.']);
    expect(sc.liveWorstCaseUsd).toBeNull();
  });

  it('checks the live stop against the live position side, not the rung side', () => {
    const sc = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), {
      ...ctx, ...live, livePositionByCoin: { HYPE: { sz: 0.62, entryPx: 66.1, side: 'short' } },
    });
    expect(stopBlockers(sc)).toEqual(['HYPE: the live stop 59.85 is not on the loss side of the short position at mark 64.7.']);
  });

  it('a pending add on a fired coin keeps its own projected stop check', () => {
    const withPendingAdd = [
      rung({ seq: 1, action: 'open', triggerPx: 66, sizeCoins: 0.62, stopPx: 60, leverage: 2, status: 'fired' }),
      rung({ seq: 2, action: 'add', triggerPx: 72, sizeCoins: 0.3, stopPx: 75, leverage: 2 }),
    ];
    const sc = reviewLadder(ladder(withPendingAdd, { status: 'armed' }), { ...ctx, ...live });
    expect(stopBlockers(sc)).toContain('A protective stop is missing or on the wrong side.');
  });

  it('a buy stop on a live long blocks', () => {
    const sc = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), {
      ...ctx, ...live, liveStopOrderByCoin: { HYPE: { side: 'B', sz: 0.62, isPositionTpsl: false } },
    });
    expect(stopBlockers(sc)).toEqual(['HYPE: the live stop is a buy order, so it cannot close the long position.']);
  });

  it('a live stop smaller than the position blocks; a position-attached stop covers it all', () => {
    const partial = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), {
      ...ctx, ...live, liveStopOrderByCoin: { HYPE: { side: 'A', sz: 0.3, isPositionTpsl: false } },
    });
    expect(stopBlockers(partial)).toEqual(['HYPE: the live stop covers 0.3 of the 0.62 position; the rest has no stop.']);
    expect(partial.liveWorstCaseUsd).toBeNull();
    const attached = reviewLadder(ladder(MIS_PROJECTED, { status: 'armed' }), {
      ...ctx, ...live, liveStopOrderByCoin: { HYPE: { side: 'A', sz: 0, isPositionTpsl: true } },
    });
    expect(stopBlockers(attached)).toEqual([]);
    expect(attached.liveWorstCaseUsd).not.toBeNull();
  });
});

describe('firstLiveStopRead + settleMissingStops — the two-read NAKED rule', () => {
  const ledger = { ETH: { side: 'long' as const, sz: 0.3, entryPx: 3000 }, BTC: { side: 'short' as const, sz: 0.01, entryPx: 90000 }, SOL: { side: 'long' as const, sz: 5, entryPx: 150 } };
  const positions = [
    { coin: 'ETH', side: 'long' as const, size: 0.3 },
    { coin: 'BTC', side: 'short' as const, size: 0.01 },
    { coin: 'SOL', side: 'long' as const, size: 5 },
  ];
  const cover = (widestTriggerPx: number, coveredSz = 0.3) => ({ coveredSz, widestTriggerPx, isPositionTpsl: false });
  const ethStop = { covers: { A: cover(2900) } };

  it('takes a stop, holds back a missing stop, and falls back on an incomplete stop read', () => {
    const first = firstLiveStopRead(['ETH', 'BTC', 'SOL', 'HYPE'], ledger, positions, { ETH: ethStop }, ['SOL']);
    expect(first).toEqual({
      liveStopByCoin: { ETH: 2900 },
      liveStopOrderByCoin: { ETH: { side: 'A', sz: 0.3, isPositionTpsl: false } },
      noStop: ['BTC'],
      fallback: ['HYPE', 'SOL'],
    });
  });

  it('reads the cover on the closing side, and passes a wrong-side cover on for liveStopProblem', () => {
    const both = firstLiveStopRead(['ETH'], ledger, positions, { ETH: { covers: { B: cover(3100), A: cover(2900) } } }, []);
    expect(both.liveStopOrderByCoin.ETH).toEqual({ side: 'A', sz: 0.3, isPositionTpsl: false });
    const wrong = firstLiveStopRead(['ETH'], ledger, positions, { ETH: { covers: { B: cover(3100) } } }, []);
    expect(wrong.liveStopOrderByCoin.ETH).toEqual({ side: 'B', sz: 0.3, isPositionTpsl: false });
  });

  it('NAKED only when the second position read still shows the position', () => {
    expect(settleMissingStops(['BTC'], ledger, positions)).toEqual({ naked: ['BTC'], fallback: [] });
    expect(settleMissingStops(['BTC'], ledger, [])).toEqual({ naked: [], fallback: ['BTC'] });
    expect(settleMissingStops(['BTC'], ledger, null)).toEqual({ naked: [], fallback: ['BTC'] });
  });
});
