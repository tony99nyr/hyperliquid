/**
 * Pins the tail lane inside performLadderRungFire: a `tail-campaign` ladder takes the
 * lane's limits in place of the account breaker and the house heat gate, and NO other
 * ladder does. Every lane skip must come before the claim. Only I/O is mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LadderWithRungs, LadderRung } from '@/lib/ladder/ladder-types';

const getLadderWithRungs = vi.fn();
const claimRungFire = vi.fn();
const markFireOutcome = vi.fn();
const setRungStatus = vi.fn();
const markLadderDone = vi.fn();
const disarmOcoSiblings = vi.fn();
const disarmLadder = vi.fn();
const releaseOcoClaim = vi.fn();
const getActiveSession = vi.fn();
const openSession = vi.fn();
const fetchAllMids = vi.fn();
const fetchClearinghouseState = vi.fn();
const executeIntent = vi.fn();
const placeBracketOnHl = vi.fn();
const placeStopOnHl = vi.fn();
const findOpenStop = vi.fn();
const cancelStopOnHl = vi.fn();
const findAllStops = vi.fn();
const checkCircuitBreaker = vi.fn();
const computeLiveEquity = vi.fn();
const setAdvisoryStop = vi.fn();
const loadPosition = vi.fn();
const getTradingMode = vi.fn();
const getHlAccountAddress = vi.fn();
const writeAnalysisLog = vi.fn();
const isLadderAutofireEnabled = vi.fn();
const isLadderLiveEnabled = vi.fn();

vi.mock('@/lib/ladder/ladder-flags', () => ({
  isLadderAutofireEnabled: (...a: unknown[]) => isLadderAutofireEnabled(...a),
  isLadderLiveEnabled: (...a: unknown[]) => isLadderLiveEnabled(...a),
}));
vi.mock('@/lib/ladder/ladder-service', () => ({
  getLadderWithRungs: (...a: unknown[]) => getLadderWithRungs(...a),
  claimRungFire: (...a: unknown[]) => claimRungFire(...a),
  markFireOutcome: (...a: unknown[]) => markFireOutcome(...a),
  setRungStatus: (...a: unknown[]) => setRungStatus(...a),
  markLadderDone: (...a: unknown[]) => markLadderDone(...a),
  disarmOcoSiblings: (...a: unknown[]) => disarmOcoSiblings(...a),
  disarmLadder: (...a: unknown[]) => disarmLadder(...a),
  releaseOcoClaim: (...a: unknown[]) => releaseOcoClaim(...a),
}));
vi.mock('@/lib/cockpit/session-service', () => ({ getActiveSession: (...a: unknown[]) => getActiveSession(...a), openSession: (...a: unknown[]) => openSession(...a) }));
vi.mock('@/lib/hyperliquid/hyperliquid-info-service', () => ({ fetchAllMids: (...a: unknown[]) => fetchAllMids(...a), fetchClearinghouseState: (...a: unknown[]) => fetchClearinghouseState(...a), fetchAllFills: (...a: unknown[]) => fetchAllFills(...a), HL_FILLS_PAGE_CAP: 2000 }));
vi.mock('@/lib/trading/fill-source', () => ({ executeIntent: (...a: unknown[]) => executeIntent(...a) }));
vi.mock('@/lib/trading/stop-order-service', () => ({
  placeBracketOnHl: (...a: unknown[]) => placeBracketOnHl(...a),
  placeStopOnHl: (...a: unknown[]) => placeStopOnHl(...a),
  findOpenStop: (...a: unknown[]) => findOpenStop(...a),
  cancelStopOnHl: (...a: unknown[]) => cancelStopOnHl(...a),
  findAllStops: (...a: unknown[]) => findAllStops(...a),
}));
vi.mock('@/lib/scout/scout-watch-service', () => ({ setAdvisoryStop: (...a: unknown[]) => setAdvisoryStop(...a) }));
vi.mock('@/lib/risk/circuit-breaker-service', () => ({
  checkCircuitBreaker: (...a: unknown[]) => checkCircuitBreaker(...a),
  computeLiveEquity: (...a: unknown[]) => computeLiveEquity(...a),
}));
vi.mock('@/lib/cockpit/fill-persistence-service', () => ({ loadPosition: (...a: unknown[]) => loadPosition(...a) }));
vi.mock('@/lib/env/mode', () => ({ getTradingMode: (...a: unknown[]) => getTradingMode(...a) }));
vi.mock('@/lib/auto-exit/auto-exit-config', () => ({ getHlAccountAddress: (...a: unknown[]) => getHlAccountAddress(...a) }));
vi.mock('@/lib/env/env', () => ({ validateEnv: () => ({ HL_NETWORK: 'mainnet' }) }));
vi.mock('@/lib/cockpit/analysis-log-service', () => ({ writeAnalysisLog: (...a: unknown[]) => writeAnalysisLog(...a) }));
const listLaddersWithRungs = vi.fn();
const outcomeFires = vi.fn();
const fetchAllFills = vi.fn();
vi.mock('@/lib/ladder/ladder-crud-service', () => ({ listLaddersWithRungs: (...a: unknown[]) => listLaddersWithRungs(...a) }));
vi.mock('@/lib/ladder/ladder-outcome-service', () => ({ outcomeFires: (...a: unknown[]) => outcomeFires(...a) }));
const prevClaim = vi.fn();
const insertClaim = vi.fn();
vi.mock('@/lib/cockpit/supabase-server', () => ({
  getServiceRoleClient: () => ({ from: () => ({ select: () => ({ in: () => prevClaim() }), upsert: () => ({ select: () => insertClaim() }) }) }),
}));

import { performLadderRungFire } from '@/lib/ladder/ladder-fire-service';
import { buildPreconditionSnapshot, hashPreconditionSnapshot } from '@/lib/ladder/ladder-risk-business-logic';

const NOW = 1_700_000_000_000;
const TITLE = 'BTC tail-campaign long: CPI miss';

// Starter: $36 at a 3% stop on BTC 50,000 = 0.024 BTC. Lane loss with a 50,255 worst fill: $49.01.
// The house heat model prices the same rung at about $152, far over 10% of $1,000.
function rung(over: Partial<LadderRung> = {}): LadderRung {
  return {
    id: 'r1', ladderId: 'L1', seq: 1, coin: 'BTC', side: 'long', action: 'open',
    triggerKind: 'price_above', triggerPx: 50_000, triggerMeta: null,
    sizeCoins: null, reduceFrac: null, riskUsd: 36, stopFrac: 0.03, leverage: 3, stopPx: null, targetPx: null,
    status: 'pending', cloid: 'L1:r1', ...over,
  };
}
function ladder(over: Partial<LadderWithRungs> = {}, rungs: LadderRung[] = [rung()], live: Array<{ coin: string; side: 'long' | 'short'; leverage: number }> = []): LadderWithRungs {
  return {
    id: 'L1', title: TITLE, thesis: null, author: 'operator', mode: 'live', status: 'armed',
    preconditionHash: hashPreconditionSnapshot(buildPreconditionSnapshot(rungs, live)), ocoGroupId: null, leaderAddress: null,
    maxTotalNotionalUsd: 100_000, maxTotalLossUsd: 5_000, anchorPx: null,
    expiresAt: new Date(NOW + 3_600_000).toISOString(), activeFrom: null, armedAt: null, disarmedAt: null, disarmReason: null, archivedAt: null, expiryAlertAt: null,
    createdAt: '', updatedAt: '', rungs, ...over,
  };
}
const breaker = (equityUsd: number, dayStartEquityUsd = equityUsd, blockNewEntries = false) =>
  ({ blockNewEntries, reason: blockNewEntries ? 'daily loss' : 'ok', tripped: blockNewEntries, equityUsd, peakEquityUsd: 2000, dayStartEquityUsd, stateVerified: true });
const fire = () => performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });

beforeEach(() => {
  vi.clearAllMocks();
  fetchClearinghouseState.mockReset();
  delete process.env.TAIL_LANE_PAUSE_REVIEWED;
  isLadderAutofireEnabled.mockReturnValue(true);
  isLadderLiveEnabled.mockReturnValue(true);
  getLadderWithRungs.mockResolvedValue(ladder());
  listLaddersWithRungs.mockImplementation(async () => [await getLadderWithRungs()]);
  outcomeFires.mockResolvedValue([]);
  prevClaim.mockResolvedValue({ data: [], error: null });
  insertClaim.mockResolvedValue({ data: [{ id: 'c1' }], error: null });
  claimRungFire.mockResolvedValue({ claimed: true, fireId: 'f1' });
  markFireOutcome.mockResolvedValue(undefined);
  setRungStatus.mockResolvedValue(undefined);
  markLadderDone.mockResolvedValue(undefined);
  disarmOcoSiblings.mockResolvedValue([]);
  disarmLadder.mockResolvedValue(true);
  getActiveSession.mockResolvedValue({ id: 's1' });
  openSession.mockResolvedValue({ id: 's1' });
  fetchAllMids.mockResolvedValue({ BTC: 50_000, ETH: 2000, HYPE: 60 });
  fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [] });
  executeIntent.mockResolvedValue({ sz: 0.02667, avgPx: 50_000, px: 50_000 });
  placeStopOnHl.mockResolvedValue({ pushed: true, oid: 501 });
  placeBracketOnHl.mockResolvedValue({ pushed: true, stopOid: 501, tpOid: null });
  loadPosition.mockResolvedValue(null);
  setAdvisoryStop.mockResolvedValue(true);
  findOpenStop.mockResolvedValue(null);
  cancelStopOnHl.mockResolvedValue({ pushed: true });
  findAllStops.mockResolvedValue({ stops: {}, unreadableCoins: [] });
  checkCircuitBreaker.mockResolvedValue(breaker(1000));
  getTradingMode.mockReturnValue('live');
  writeAnalysisLog.mockResolvedValue(undefined);
  getHlAccountAddress.mockReturnValue('0xabc');
});

describe('performLadderRungFire: tail lane open', () => {
  it('fires a 5% starter that the house heat gate refuses, and records the starting equity', async () => {
    const res = await fire();
    expect(res.fired).toBe(true);
    expect(executeIntent).toHaveBeenCalledWith(expect.objectContaining({ limitPx: expect.closeTo(50_250, 6) }), { forcePaper: false });
    const detail = JSON.parse(markFireOutcome.mock.calls.find((call) => call[1] === 'filled')![2] as string);
    expect(detail).toMatchObject({ stopOid: 501, campaignStartEquityUsd: 1000 });
  });

  it('LANE SCOPE: the same rung under any other title still takes the house heat gate', async () => {
    for (const title of ['BTC breakout long', 'my BTC tail-campaign long', 'HYPE tail-campaign long']) {
      getLadderWithRungs.mockResolvedValue(ladder({ title }));
      const res = await fire();
      expect(res.skipped, title).toMatch(/book-heat-exceeded/);
    }
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(listLaddersWithRungs).not.toHaveBeenCalled();
  });

  it('LANE SCOPE: another ladder never records a starting equity and still obeys the account breaker', async () => {
    checkCircuitBreaker.mockResolvedValue(breaker(10_000, 10_000));
    getLadderWithRungs.mockResolvedValue(ladder({ title: 'BTC breakout long' }));
    expect((await fire()).fired).toBe(true);
    expect(markFireOutcome.mock.calls.find((call) => call[1] === 'filled')![2]).not.toMatch(/campaignStartEquityUsd/);
    expect(executeIntent.mock.calls[0][0].limitPx).toBeUndefined();
    expect(insertClaim).not.toHaveBeenCalled();
    checkCircuitBreaker.mockResolvedValue(breaker(9400, 10_000, true));
    expect((await fire()).skipped).toMatch(/^circuit-breaker/);
  });

  it('is not halted by the account breaker below the lane limits (6% down on the day)', async () => {
    checkCircuitBreaker.mockResolvedValue(breaker(1000, 1064, true));
    expect((await fire()).fired).toBe(true);
  });

  it('halts at a 10% daily loss, before the claim', async () => {
    checkCircuitBreaker.mockResolvedValue(breaker(1000, 1112));
    expect((await fire()).skipped).toMatch(/tail-lane-daily-halt/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('pauses at $500 until TAIL_LANE_PAUSE_REVIEWED is exactly true, and stops below $100 whatever the flag', async () => {
    checkCircuitBreaker.mockResolvedValue(breaker(480));
    getLadderWithRungs.mockResolvedValue(ladder({}, [rung({ riskUsd: 16 })]));
    expect((await fire()).skipped).toMatch(/tail-lane-paused/);
    process.env.TAIL_LANE_PAUSE_REVIEWED = '1';
    expect((await fire()).skipped).toMatch(/tail-lane-paused/);
    process.env.TAIL_LANE_PAUSE_REVIEWED = 'true';
    expect((await fire()).fired).toBe(true);
    checkCircuitBreaker.mockResolvedValue(breaker(99));
    getLadderWithRungs.mockResolvedValue(ladder({}, [rung({ riskUsd: 3 })]));
    expect((await fire()).skipped).toMatch(/tail-lane-stopped/);
  });

  it('skips when the breaker cannot read the account', async () => {
    checkCircuitBreaker.mockRejectedValue(new Error('live equity: spot balance unreadable'));
    expect((await fire()).skipped).toMatch(/^cannot-verify-breaker/);
  });

  it('refuses a starter over 5% of equity', async () => {
    getLadderWithRungs.mockResolvedValue(ladder({}, [rung({ riskUsd: 50 })])); // lane loss $67.90
    expect((await fire()).skipped).toMatch(/tail-starter-over-cap/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses an open while a BTC, ETH or SOL position is live (one campaign at a time)', async () => {
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [{ coin: 'ETH', side: 'short', size: 0.01, entryPx: 2000 }] });
    findAllStops.mockResolvedValue({ stops: { ETH: { oid: 1, triggerPx: 2050, sz: 0.01, covers: { B: { coveredSz: 0.01, widestTriggerPx: 2050, isPositionTpsl: false } } } }, unreadableCoins: [] });
    expect((await fire()).skipped).toMatch(/tail-campaign-active/);
  });

  it('counts the pending entry of another lane in the heat, and not that of another tail ladder', async () => {
    const other = (title: string): LadderWithRungs => ({ ...ladder({ id: 'L2', title }, [rung({ id: 'x1', ladderId: 'L2', coin: 'ETH', triggerPx: 2000, riskUsd: 45, stopFrac: 0.03 })]) });
    listLaddersWithRungs.mockResolvedValue([ladder(), other('ETH breakout long')]); // 48.89 + 61.11 > 100
    expect((await fire()).skipped).toMatch(/tail-heat-exceeded/);
    expect(claimRungFire).not.toHaveBeenCalled();
    listLaddersWithRungs.mockResolvedValue([ladder(), other('ETH tail-campaign long')]);
    expect((await fire()).fired).toBe(true);
    listLaddersWithRungs.mockResolvedValue([ladder(), { ...other('ETH breakout long'), mode: 'paper' }]);
    expect((await fire()).fired).toBe(true);
  });

  it('counts its own pending adds in the heat', async () => {
    const withAdds = [rung(), rung({ id: 'a1', seq: 2, action: 'add', triggerPx: 54_000, riskUsd: 25 }), rung({ id: 'a2', seq: 3, action: 'add', triggerPx: 56_000, riskUsd: 25 })];
    getLadderWithRungs.mockResolvedValue(ladder({}, withAdds, [])); // 48.89 + 2 * 33.95 > 100
    expect((await fire()).skipped).toMatch(/tail-heat-exceeded/);
  });

  it('skips when the armed ladders cannot be read', async () => {
    listLaddersWithRungs.mockRejectedValue(new Error('db down'));
    expect((await fire()).skipped).toBe('cannot-verify-heat: db down');
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('never gates a reduce of a tail ladder', async () => {
    checkCircuitBreaker.mockResolvedValue(breaker(50));
    const live = [{ coin: 'BTC', side: 'long' as const, leverage: 3 }];
    const reduce = rung({ action: 'reduce', reduceFrac: 0.5, riskUsd: null, stopFrac: null });
    getLadderWithRungs.mockResolvedValue(ladder({}, [reduce], live));
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [{ coin: 'BTC', side: 'long', size: 0.02, entryPx: 50_000, leverage: 3, unrealizedPnl: 0 }] });
    const res = await fire();
    expect(res.skipped ?? '').not.toMatch(/tail|circuit|heat/);
    expect(checkCircuitBreaker).not.toHaveBeenCalled();
    expect(claimRungFire).toHaveBeenCalled();
  });
});

describe('performLadderRungFire: tail lane add', () => {
  const live = [{ coin: 'BTC', side: 'long' as const, leverage: 3 }];
  const addRung = rung({ action: 'add', triggerPx: 54_000, riskUsd: 15, stopFrac: 0.037 });
  const fired = rung({ id: 'o1', status: 'fired' });
  const position = { coin: 'BTC', side: 'long', size: 0.026, entryPx: 50_000, leverage: 3, unrealizedPnl: 104 };
  const fills = (rows: Array<{ coin: string; time: number; closedPnl: number | null; fee: number | null }>) => ({ address: '0xabc', fills: rows, fetchedAt: NOW, stale: false, truncated: false });
  const openFill = { coin: 'BTC', time: NOW - 1, closedPnl: 0, fee: 0.6 };
  const stopAt = (px: number) => ({ stops: { BTC: { oid: 1, triggerPx: px, sz: 0.026, covers: { A: { coveredSz: 0.026, widestTriggerPx: px, isPositionTpsl: false } } } }, unreadableCoins: [] });

  beforeEach(() => {
    getLadderWithRungs.mockResolvedValue(ladder({}, [fired, addRung], live));
    fetchAllMids.mockResolvedValue({ BTC: 54_000 });
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [position] });
    checkCircuitBreaker.mockResolvedValue(breaker(1104, 1000));
    findAllStops.mockResolvedValue(stopAt(52_000));
    outcomeFires.mockResolvedValue([{ ladderId: 'L1', rungId: 'o1', status: 'filled', detail: JSON.stringify({ stopPx: 48_500, campaignStartEquityUsd: 1000 }), firedAt: NOW - 1 }]);
    loadPosition.mockResolvedValue({ coin: 'BTC', side: 'long', sz: 0.026, avgEntryPx: 50_000, realizedPnlUsd: 0, feesPaidUsd: 0 });
    executeIntent.mockResolvedValue({ sz: 0.0075, avgPx: 54_000, px: 54_000 });
    fetchAllFills.mockResolvedValue(fills([openFill]));
  });

  it('counts a realised loss of the campaign that gains in another lane hide', async () => {
    checkCircuitBreaker.mockResolvedValue(breaker(1400, 1000));
    // An add stopped out at -80. A profit taken just before the open does not offset it.
    fetchAllFills.mockResolvedValue(fills([{ coin: 'BTC', time: NOW - 1, closedPnl: -80, fee: 1 }, { coin: 'BTC', time: NOW - 60_000, closedPnl: 900, fee: 1 }]));
    expect((await fire()).skipped).toMatch(/tail-campaign-loss-over-cap/);
    expect(fetchAllFills).toHaveBeenLastCalledWith('0xabc', { sinceMs: NOW - 1 - 5 * 60_000 });
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses an add when the fills of the campaign do not read in full', async () => {
    fetchAllFills.mockResolvedValue({ ...fills([]), truncated: true, error: 'HL 502' });
    expect((await fire()).skipped).toMatch(/cannot-verify-heat: tail lane gate: the fills did not read in full \(HL 502\)/);
    fetchAllFills.mockResolvedValue({ ...fills([]), truncated: true });
    expect((await fire()).skipped).toMatch(/the fills did not read in full \(truncated\)/);
    fetchAllFills.mockResolvedValue(fills([{ coin: 'BTC', time: NOW - 1, closedPnl: null, fee: 1 }]));
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-campaign: the fills/);
    // An empty answer has no fill of the open: a failed read, not a campaign with no loss.
    fetchAllFills.mockResolvedValue(fills([]));
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-campaign: the fills/);
    fetchAllFills.mockResolvedValue(fills(Array.from({ length: 1000 }, () => openFill)));
    expect((await fire()).skipped).toMatch(/too many fills to read in one page/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('fires an add after the stop moved', async () => {
    const res = await fire();
    expect(res.skipped).toBeNull();
    expect(res.fired).toBe(true);
  });

  it('serialises the adds of a campaign: a held add claim of this candle or a neighbour candle leaves the add pending', async () => {
    // The claim row of this candle already exists (another add inserted it first).
    insertClaim.mockResolvedValue({ data: [], error: null });
    expect((await fire()).skipped).toMatch(/^tail-add-serialised/);
    // Own claim inserted, but another add of the campaign holds a neighbour candle.
    insertClaim.mockResolvedValue({ data: [{ id: 'c1' }], error: null });
    prevClaim.mockResolvedValue({ data: [{ rung_id: 'other-add' }], error: null });
    expect((await fire()).skipped).toMatch(/^tail-add-serialised/);
    // A neighbour claim of this same rung (an earlier tick of it) does not block.
    prevClaim.mockResolvedValue({ data: [{ rung_id: 'r1' }], error: null });
    expect(claimRungFire).not.toHaveBeenCalled();
    expect((await fire()).fired).toBe(true);
    expect(setRungStatus).not.toHaveBeenCalledWith('r1', 'skipped');
  });

  it('an add claim that cannot be written or read leaves the add pending', async () => {
    insertClaim.mockResolvedValue({ data: null, error: { message: 'db down' } });
    expect((await fire()).skipped).toMatch(/^cannot-verify-tail-add: tail add claim failed: db down/);
    insertClaim.mockResolvedValue({ data: [{ id: 'c1' }], error: null });
    prevClaim.mockResolvedValue({ data: null, error: { message: 'read down' } });
    expect((await fire()).skipped).toMatch(/^cannot-verify-tail-add: tail add claim read failed: read down/);
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(executeIntent).not.toHaveBeenCalled();
  });

  it('refuses an add while the original stop still rests, whatever the equity', async () => {
    findAllStops.mockResolvedValue(stopAt(48_500));
    expect((await fire()).skipped).toMatch(/tail-add-stop-not-moved/);
    checkCircuitBreaker.mockResolvedValue(breaker(1400, 1000)); // gains in another lane
    expect((await fire()).skipped).toMatch(/tail-add-stop-not-moved/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses an add when the moved stop still loses more than 5% of the starting equity', async () => {
    findAllStops.mockResolvedValue(stopAt(48_600));
    expect((await fire()).skipped).toMatch(/tail-campaign-loss-over-cap/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses an add when the open fire holds no planned stop', async () => {
    outcomeFires.mockResolvedValue([{ ladderId: 'L1', rungId: 'o1', status: 'filled', detail: JSON.stringify({ campaignStartEquityUsd: 1000 }), firedAt: NOW - 1 }]);
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-campaign: no stop/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses an add when the open fire holds no starting equity', async () => {
    outcomeFires.mockResolvedValue([{ ladderId: 'L1', rungId: 'o1', status: 'filled', detail: JSON.stringify({ stopPx: 48_500 }), firedAt: NOW - 1 }]);
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-campaign/);
    outcomeFires.mockResolvedValue([{ ladderId: 'L1', rungId: 'o1', status: 'failed', detail: JSON.stringify({ campaignStartEquityUsd: 1000 }), firedAt: NOW - 1 }]);
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-campaign/);
    outcomeFires.mockRejectedValue(new Error('db down'));
    expect((await fire()).skipped).toBe('cannot-verify-heat: db down');
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('keeps an add pending when open profit does not cover it in the house model', async () => {
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [{ ...position, unrealizedPnl: 40 }] });
    expect((await fire()).skipped).toMatch(/tail-add-not-covered/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses a third add', async () => {
    const done = (id: string, seq: number) => rung({ id, seq, action: 'add', status: 'fired', triggerPx: 52_000 });
    getLadderWithRungs.mockResolvedValue(ladder({}, [fired, done('a1', 2), done('a2', 3), addRung], live));
    expect((await fire()).skipped).toMatch(/tail-max-adds/);
  });
});

describe('performLadderRungFire: tail lane round-1 review fixes', () => {
  it('refuses an entry when the breaker state was not read and stored', async () => {
    checkCircuitBreaker.mockResolvedValue({ ...breaker(1000), stateVerified: false });
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-lane: the day-start equity is not verified/);
    checkCircuitBreaker.mockResolvedValue({ ...breaker(1000), stateVerified: undefined });
    expect((await fire()).skipped).toMatch(/cannot-verify-tail-lane/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('lets only one tail open take the lane claim of a candle, and waits one candle after another ladder', async () => {
    insertClaim.mockResolvedValue({ data: [], error: null });
    expect((await fire()).skipped).toMatch(/tail-campaign-active \(another tail open holds the lane claim/);
    insertClaim.mockResolvedValue({ data: [{ id: 'c1' }], error: null });
    prevClaim.mockResolvedValue({ data: [{ ladder_id: 'L9' }], error: null });
    expect((await fire()).skipped).toMatch(/tail-campaign-active \(another tail open holds the lane claim/);
    expect(claimRungFire).not.toHaveBeenCalled();
    prevClaim.mockResolvedValue({ data: [{ ladder_id: 'L1' }], error: null });
    expect((await fire()).fired).toBe(true);
  });

  it('skips when the lane claim cannot be read or written', async () => {
    prevClaim.mockResolvedValue({ data: null, error: { message: 'db down' } });
    expect((await fire()).skipped).toBe('cannot-verify-tail-campaign: tail lane claim read failed: db down');
    prevClaim.mockResolvedValue({ data: [], error: null });
    insertClaim.mockResolvedValue({ data: null, error: { message: 'db down' } });
    expect((await fire()).skipped).toBe('cannot-verify-tail-campaign: tail lane claim failed: db down');
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('refuses an open while another armed tail ladder has a fired open', async () => {
    const other = ladder({ id: 'L2aaaaaa', title: 'ETH tail-campaign long' }, [rung({ id: 'x1', ladderId: 'L2aaaaaa', coin: 'ETH', status: 'fired' })]);
    listLaddersWithRungs.mockResolvedValue([ladder(), other]);
    expect((await fire()).skipped).toMatch(/tail-campaign-active \(tail ladder L2aaaaaa/);
    expect(insertClaim).not.toHaveBeenCalled();
  });

  it('refuses an open when another armed tail ladder has a filled open fire and a rung still marked pending', async () => {
    const other = ladder({ id: 'L2aaaaaa', title: 'ETH tail-campaign long' }, [rung({ id: 'x1', ladderId: 'L2aaaaaa', coin: 'ETH' })]);
    listLaddersWithRungs.mockResolvedValue([ladder(), other]);
    outcomeFires.mockResolvedValue([{ ladderId: 'L2aaaaaa', rungId: 'x1', status: 'filled', detail: null, firedAt: NOW - 1 }]);
    expect((await fire()).skipped).toMatch(/tail-campaign-active \(tail ladder L2aaaaaa/);
    outcomeFires.mockResolvedValue([{ ladderId: 'L2aaaaaa', rungId: 'x1', status: 'failed', detail: null, firedAt: NOW - 1 }]);
    expect((await fire()).fired).toBe(true);
  });

  it('skips when a held position has no fresh mark', async () => {
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [{ coin: 'DOGE', side: 'long', size: 100, entryPx: 0.1 }] });
    expect((await fire()).skipped).toBe('cannot-verify-heat: no fresh mark for the held DOGE position');
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('pages the operator when the starting equity cannot be recorded', async () => {
    markFireOutcome.mockRejectedValue(new Error('db down'));
    const res = await fire();
    expect(res.fired).toBe(true);
    expect(markFireOutcome).toHaveBeenCalledTimes(2);
    expect(writeAnalysisLog).toHaveBeenCalledWith(expect.objectContaining({ severity: 'danger', message: expect.stringMatching(/fire detail \(starting equity, planned stop\) was not recorded/) }));
  });
});
