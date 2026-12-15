/**
 * Pins performLadderRungFire — the autonomous money seam's guard stack. Each guard must
 * SKIP (never fire) on doubt; the happy PAPER open must execute + atomically bracket;
 * a bracket reject must FLATTEN. Only I/O is mocked — the pure builders/risk run real.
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
const findOpenStops = vi.fn();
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
const sendDiscord = vi.fn();
const fetchCandles = vi.fn();
const outcomeFires = vi.fn();
const fetchAllFills = vi.fn();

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
  findOpenStops: (...a: unknown[]) => findOpenStops(...a),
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
vi.mock('@/lib/infrastructure/notify/discord-notify', () => ({ sendDiscord: (...a: unknown[]) => sendDiscord(...a) }));
vi.mock('@/lib/hyperliquid/candle-service', () => ({ fetchCandles: (...a: unknown[]) => fetchCandles(...a) }));
vi.mock('@/lib/ladder/ladder-outcome-service', () => ({ outcomeFires: (...a: unknown[]) => outcomeFires(...a) }));
vi.mock('@/lib/cockpit/analysis-log-service', () => ({ writeAnalysisLog: (...a: unknown[]) => writeAnalysisLog(...a) }));

import { performLadderRungFire } from '@/lib/ladder/ladder-fire-service';
import { clearStopMoveBlockedAlerts } from '@/lib/ladder/ladder-stop-move-service';
import { buildPreconditionSnapshot, hashPreconditionSnapshot } from '@/lib/ladder/ladder-risk-business-logic';

const NOW = 1_700_000_000_000;

function openRung(over: Partial<LadderRung> = {}): LadderRung {
  return {
    id: 'r1', ladderId: 'L1', seq: 1, coin: 'ETH', side: 'long', action: 'open',
    triggerKind: 'price_above', triggerPx: 2000, triggerMeta: null,
    sizeCoins: null, reduceFrac: null, riskUsd: 50, stopFrac: 0.04, leverage: 5, stopPx: null, targetPx: null,
    status: 'pending', cloid: 'L1:r1', ...over,
  };
}
function ladder(over: Partial<LadderWithRungs> = {}, rungs?: LadderRung[]): LadderWithRungs {
  const r = rungs ?? [openRung()];
  // The matching precondition hash for these rungs in PAPER (live state []).
  const hash = hashPreconditionSnapshot(buildPreconditionSnapshot(r, []));
  return {
    id: 'L1', title: 'T', thesis: null, author: 'operator', mode: 'paper', status: 'armed',
    preconditionHash: hash, ocoGroupId: null, leaderAddress: null, maxTotalNotionalUsd: 100_000, maxTotalLossUsd: 5_000, anchorPx: null,
    expiresAt: new Date(NOW + 3_600_000).toISOString(), activeFrom: null, armedAt: null, disarmedAt: null, disarmReason: null, archivedAt: null, expiryAlertAt: null,
    createdAt: '', updatedAt: '', rungs: r, ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchClearinghouseState.mockReset();
  isLadderAutofireEnabled.mockReturnValue(true);
  isLadderLiveEnabled.mockReturnValue(true);
  getLadderWithRungs.mockResolvedValue(ladder());
  claimRungFire.mockResolvedValue({ claimed: true, fireId: 'f1' });
  markFireOutcome.mockResolvedValue(undefined);
  setRungStatus.mockResolvedValue(undefined);
  markLadderDone.mockResolvedValue(undefined);
  disarmOcoSiblings.mockResolvedValue([]);
  disarmLadder.mockResolvedValue(true);
  getActiveSession.mockResolvedValue({ id: 's1' });
  openSession.mockResolvedValue({ id: 's1' });
  fetchAllMids.mockResolvedValue({ ETH: 2000 });
  fetchClearinghouseState.mockResolvedValue({ positionsListed: true, positions: [] });
  executeIntent.mockResolvedValue({ sz: 0.625, avgPx: 2000 });
  placeBracketOnHl.mockResolvedValue({ pushed: false });
  placeStopOnHl.mockResolvedValue({ pushed: false });
  loadPosition.mockResolvedValue(null);
  setAdvisoryStop.mockResolvedValue(true);
  findOpenStop.mockResolvedValue(null);
  findOpenStops.mockResolvedValue([]);
  cancelStopOnHl.mockResolvedValue({ pushed: true });
  findAllStops.mockResolvedValue({ stops: {}, unreadableCoins: [] });
  checkCircuitBreaker.mockResolvedValue({ blockNewEntries: false, reason: 'ok', tripped: false, equityUsd: 10_000, peakEquityUsd: 10_000, dayStartEquityUsd: 10_000 }); // fixtures risk $50/rung — equity high enough that the heat gate stays out of unrelated tests
  computeLiveEquity.mockResolvedValue(10_000); // fixtures risk $50/rung — keep the heat gate out of unrelated tests
  getTradingMode.mockReturnValue('paper');
  writeAnalysisLog.mockResolvedValue(undefined);
  getHlAccountAddress.mockReturnValue(null);
});

describe('performLadderRungFire — stop_move (paper path + guards)', () => {
  const smRung = (over: Partial<LadderRung> = {}): LadderRung =>
    openRung({
      id: 'r1', action: 'stop_move', side: 'long',
      triggerKind: 'price_above', triggerPx: 66.85,
      triggerMeta: { moveTo: 'breakeven' },
      riskUsd: null, stopFrac: null, leverage: null,
      ...over,
    });
  const smLadder = (rung: LadderRung) => ladder({}, [rung]);

  it('paper: ratchets the ADVISORY stop to breakeven and marks fired', async () => {
    getLadderWithRungs.mockResolvedValue(smLadder(smRung()));
    loadPosition.mockResolvedValue({ coin: 'ETH', side: 'long', sz: 2, avgEntryPx: 65.0, realizedPnlUsd: 0, feesPaidUsd: 0 });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.fired).toBe(true);
    expect(setAdvisoryStop).toHaveBeenCalledWith('s1', 'ETH', 65.0);
    expect(setRungStatus).toHaveBeenCalledWith('r1', 'fired');
    expect(placeStopOnHl).not.toHaveBeenCalled(); // paper NEVER touches the exchange
  });

  it('skips (rung → skipped) when the position is flat', async () => {
    getLadderWithRungs.mockResolvedValue(smLadder(smRung()));
    loadPosition.mockResolvedValue(null);
  setAdvisoryStop.mockResolvedValue(true);
  findOpenStop.mockResolvedValue(null);
  cancelStopOnHl.mockResolvedValue({ pushed: true });
  findAllStops.mockResolvedValue({ stops: {}, unreadableCoins: [] });
  checkCircuitBreaker.mockResolvedValue({ blockNewEntries: false, reason: 'ok', tripped: false, equityUsd: 10_000, peakEquityUsd: 10_000, dayStartEquityUsd: 10_000 }); // fixtures risk $50/rung — equity high enough that the heat gate stays out of unrelated tests
  computeLiveEquity.mockResolvedValue(10_000); // fixtures risk $50/rung — keep the heat gate out of unrelated tests
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('flat');
    expect(setRungStatus).toHaveBeenCalledWith('r1', 'skipped');
  });

  it('refuses a stop that would trigger instantly (not protective vs the mark)', async () => {
    // mark is 2000 (mock default); a long stop_move to 2050 is at/through the mark.
    getLadderWithRungs.mockResolvedValue(smLadder(smRung({ triggerMeta: { moveTo: 2050 } })));
    loadPosition.mockResolvedValue({ coin: 'ETH', side: 'long', sz: 2, avgEntryPx: 1900, realizedPnlUsd: 0, feesPaidUsd: 0 });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('stop-would-trigger');
    expect(setAdvisoryStop).not.toHaveBeenCalled();
  });

  it('fails closed on an invalid moveTo', async () => {
    getLadderWithRungs.mockResolvedValue(smLadder(smRung({ triggerMeta: { moveTo: -5 } })));
    loadPosition.mockResolvedValue({ coin: 'ETH', side: 'long', sz: 2, avgEntryPx: 1900, realizedPnlUsd: 0, feesPaidUsd: 0 });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('invalid-moveTo');
  });
});

describe('performLadderRungFire — live stop_move checks its reads before the claim', () => {
  const liveSm = openRung({
    id: 'r1', action: 'stop_move', side: 'long', triggerKind: 'price_above', triggerPx: 1950,
    triggerMeta: { moveTo: 1900 }, riskUsd: null, stopFrac: null, leverage: null,
  });
  const held = { stale: false, positionsListed: true, positions: [{ coin: 'ETH', side: 'long', size: 1, entryPx: 1850, leverage: 3 }] };
  beforeEach(() => {
    clearStopMoveBlockedAlerts();
    sendDiscord.mockResolvedValue(true);
    getTradingMode.mockReturnValue('live');
    getHlAccountAddress.mockReturnValue('0xabc');
    fetchClearinghouseState.mockResolvedValue(held);
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live', preconditionHash: null }, [liveSm]));
  });

  it('an unreadable resting stop skips with no claim spent, the rung still pending, and one page per 30 min', async () => {
    findOpenStop.mockRejectedValue(new Error('cannot read the ETH stops: HL returned an incomplete order row'));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW + 120_000 });
    expect(res.skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\)/);
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(setRungStatus).not.toHaveBeenCalled();
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(sendDiscord).toHaveBeenCalledTimes(1);
    expect(sendDiscord.mock.calls[0][0]).toMatch(/STOP MOVE BLOCKED.*ETH/);
  });

  it('an unreadable position (an error, or a read with no position list) skips with no claim spent', async () => {
    for (const second of [Promise.reject(new Error('429')), Promise.resolve({ stale: false, positionsListed: false, positions: [] })]) {
      second.catch(() => {});
      fetchClearinghouseState.mockResolvedValueOnce(held).mockReturnValueOnce(second);
      const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
      expect(res.skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\): (429|clearinghouse unreadable: HL returned no position list)/);
    }
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('a precondition read with no position list skips and never disarms for drift', async () => {
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live', preconditionHash: hashPreconditionSnapshot(buildPreconditionSnapshot([liveSm], [{ coin: 'ETH', side: 'long', leverage: 3 }])) }, [liveSm]));
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: false, positions: [] });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('cannot-verify-precondition');
    expect(disarmLadder).not.toHaveBeenCalled();
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  /** The new stop as a read after the placement shows it. */
  const newStop = (sz: number) => ({ coin: 'ETH', oid: 88, triggerPx: 1900, side: 'A', sz });

  it('moves the stop that it reads after the claim: places the new stop, then cancels the old one', async () => {
    findOpenStop.mockResolvedValue({ coin: 'ETH', oid: 77, triggerPx: 1800, side: 'A', sz: 1 });
    findOpenStops.mockResolvedValueOnce([{ coin: 'ETH', oid: 78, triggerPx: 1820, side: 'A', sz: 1 }]).mockResolvedValue([newStop(1)]);
    placeStopOnHl.mockResolvedValue({ pushed: true, oid: 88 });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.fired).toBe(true);
    expect(findOpenStops.mock.invocationCallOrder[0]).toBeGreaterThan(claimRungFire.mock.invocationCallOrder[0]);
    expect(placeStopOnHl).toHaveBeenCalledWith('ETH', 1900, 1, 'long');
    expect(cancelStopOnHl).toHaveBeenCalledWith('ETH', 78);
    expect(placeStopOnHl.mock.invocationCallOrder[0]).toBeLessThan(cancelStopOnHl.mock.invocationCallOrder[0]);
  });

  it('after an add, one move leaves one governing stop: it cancels the base stop and the stop of the add, and keeps a tighter partial stop', async () => {
    fetchClearinghouseState.mockResolvedValue({ ...held, positions: [{ coin: 'ETH', side: 'long', size: 1.5, entryPx: 1850, leverage: 3 }] });
    findOpenStops.mockResolvedValueOnce([
      { coin: 'ETH', oid: 71, triggerPx: 1880, side: 'A', sz: 1 },    // the base stop, moved before the add
      { coin: 'ETH', oid: 72, triggerPx: 1870, side: 'A', sz: 0.5 },  // the own stop of the add
      { coin: 'ETH', oid: 73, triggerPx: 1930, side: 'A', sz: 0.2 },  // a tighter partial stop stays
      { coin: 'ETH', oid: 74, triggerPx: 2100, side: 'B', sz: 1 },    // the other order side is not this position's stop
    ]).mockResolvedValue([newStop(1.5)]);
    placeStopOnHl.mockResolvedValue({ pushed: true, oid: 88 });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.fired).toBe(true);
    expect(placeStopOnHl).toHaveBeenCalledWith('ETH', 1900, 1.5, 'long');
    expect(cancelStopOnHl.mock.calls.map((call) => call[1]).sort()).toEqual([71, 72]);
    expect(JSON.parse(markFireOutcome.mock.calls.at(-1)?.[2] as string)).toMatchObject({ stopOid: 88, stopPx: 1900, cancelledStopOids: [71, 72] });
  });

  it('judges "tighter" against the full cover, not the first row: a stale wide first row does not let a looser stop through', async () => {
    findOpenStops.mockResolvedValue([
      { coin: 'ETH', oid: 70, triggerPx: 1700, side: 'A', sz: 1 },  // a stale wide row, listed first
      { coin: 'ETH', oid: 71, triggerPx: 1920, side: 'A', sz: 1 },  // the governing full-size stop
    ]);
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('not-risk-reducing');
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(cancelStopOnHl).not.toHaveBeenCalled();
  });

  it('a failed cancel of one old row pages the operator and still records the move', async () => {
    findOpenStops.mockResolvedValueOnce([{ coin: 'ETH', oid: 71, triggerPx: 1880, side: 'A', sz: 0.5 }, { coin: 'ETH', oid: 72, triggerPx: 1870, side: 'A', sz: 0.5 }]).mockResolvedValue([newStop(1)]);
    placeStopOnHl.mockResolvedValue({ pushed: true, oid: 88 });
    cancelStopOnHl.mockRejectedValueOnce(new Error('HL 502')).mockResolvedValue({ pushed: true });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.fired).toBe(true);
    expect(writeAnalysisLog.mock.calls.map((call) => String(call[0].message)).join(' ')).toMatch(/OLD stop \(oid 71\) failed to cancel/);
    expect(JSON.parse(markFireOutcome.mock.calls.at(-1)?.[2] as string).cancelledStopOids).toEqual([72]);
  });
});

describe('performLadderRungFire — a live stop move never cancels a stop that it has not replaced', () => {
  const liveSm = openRung({
    id: 'r1', action: 'stop_move', side: 'long', triggerKind: 'price_above', triggerPx: 1950,
    triggerMeta: { moveTo: 1900 }, riskUsd: null, stopFrac: null, leverage: null,
  });
  const account = (size: number) => ({ stale: false, positionsListed: true, positions: [{ coin: 'ETH', side: 'long', size, entryPx: 1850, leverage: 3 }] });
  const base = { coin: 'ETH', oid: 71, triggerPx: 1880, side: 'A', sz: 1 };
  const addStop = { coin: 'ETH', oid: 72, triggerPx: 1870, side: 'A', sz: 0.5 };
  beforeEach(() => {
    getTradingMode.mockReturnValue('live');
    getHlAccountAddress.mockReturnValue('0xabc');
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live', preconditionHash: null }, [liveSm]));
    findOpenStop.mockResolvedValue(base);
    placeStopOnHl.mockResolvedValue({ pushed: true, oid: 88 });
  });

  it('an add that fills during the move is in the size of the new stop', async () => {
    // Reads of the position: two before the claim and the first read of the move (size 1),
    // then the read after the stop rows (the add filled: size 1.5).
    fetchClearinghouseState.mockResolvedValueOnce(account(1)).mockResolvedValueOnce(account(1)).mockResolvedValueOnce(account(1)).mockResolvedValue(account(1.5));
    findOpenStops.mockResolvedValueOnce([base, addStop]).mockResolvedValue([{ coin: 'ETH', oid: 88, triggerPx: 1900, side: 'A', sz: 1.5 }]);
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.fired).toBe(true);
    expect(placeStopOnHl).toHaveBeenCalledWith('ETH', 1900, 1.5, 'long');
    expect(cancelStopOnHl.mock.calls.map((call) => call[1]).sort()).toEqual([71, 72]);
  });

  it('cancels nothing when a read does not show the new stop resting at the full size', async () => {
    fetchClearinghouseState.mockResolvedValue(account(1.5));
    for (const after of [[base, addStop], [base, addStop, { coin: 'ETH', oid: 88, triggerPx: 1900, side: 'A', sz: 0.4 }]]) {
      findOpenStops.mockReset();
      findOpenStops.mockResolvedValueOnce([base, addStop]).mockResolvedValue(after);
      const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
      expect(res.fired).toBe(true);
    }
    findOpenStops.mockReset();
    findOpenStops.mockResolvedValueOnce([base, addStop]).mockRejectedValue(new Error('HL 502'));
    await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(cancelStopOnHl).not.toHaveBeenCalled();
    expect(writeAnalysisLog.mock.calls.map((call) => String(call[0].message)).join(' ')).toMatch(/does not show it resting at the full size\. No old stop was cancelled/);
  });

  it('two rows of one order that disagree move nothing', async () => {
    fetchClearinghouseState.mockResolvedValue(account(1));
    findOpenStops.mockResolvedValue([{ ...base, triggerPx: 1910 }, { ...base, triggerPx: 1880 }]);
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toMatch(/^cannot-read/);
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(cancelStopOnHl).not.toHaveBeenCalled();
  });

  it('an accepted stop with no order id counts as not placed: the old stops rest', async () => {
    fetchClearinghouseState.mockResolvedValue(account(1));
    findOpenStops.mockResolvedValue([base]);
    placeStopOnHl.mockResolvedValue({ pushed: true, oid: null });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('stop-place-failed');
    expect(cancelStopOnHl).not.toHaveBeenCalled();
  });

  it('a position that does not read after the stop rows moves nothing', async () => {
    fetchClearinghouseState.mockResolvedValueOnce(account(1)).mockResolvedValueOnce(account(1)).mockResolvedValueOnce(account(1)).mockRejectedValue(new Error('429'));
    findOpenStops.mockResolvedValue([base]);
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('cannot-read-position');
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(cancelStopOnHl).not.toHaveBeenCalled();
  });
});

describe("performLadderRungFire — structural trail (stop_move with moveTo 'swing4h')", () => {
  const BAR = 4 * 3_600_000;
  const NOW4 = Math.floor(NOW / BAR) * BAR + 60_000; // one minute after a 4h close
  const T0 = Math.floor(NOW / BAR) * BAR - 5 * BAR;  // the first bar after the entry
  const open = openRung({ id: 'o1', status: 'fired', triggerPx: 1850, stopFrac: 0.03, riskUsd: 36 });
  const swing = openRung({
    id: 'r1', seq: 2, action: 'stop_move', side: 'long', triggerKind: 'price_above', triggerPx: 1800,
    triggerMeta: { moveTo: 'swing4h' }, riskUsd: null, stopFrac: null, leverage: null,
  });
  const bar = (i: number, low: number, high: number, close: number) => ({ timestamp: T0 + i * BAR, open: close, low, high, close, volume: 1 });
  // Lows 1895, 1900, 1890 (swing low), 1930, 1950: the swing is confirmed at the close of bar 4.
  const bars = [bar(0, 1895, 1920, 1910), bar(1, 1900, 1940, 1930), bar(2, 1890, 1950, 1940), bar(3, 1930, 1980, 1970), bar(4, 1950, 2010, 2000)];
  const held = { stale: false, positionsListed: true, positions: [{ coin: 'ETH', side: 'long', size: 1, entryPx: 1850, leverage: 3 }] };
  const baseStop = { coin: 'ETH', oid: 77, triggerPx: 1795, side: 'A', sz: 1 };
  const fire = () => performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW4 });
  const openFire = { ladderId: 'L1', rungId: 'o1', status: 'filled', detail: null, firedAt: T0 - 5 * 60_000 };
  const openFill = { coin: 'ETH', side: 'buy', sz: 1, time: T0 - 5 * 60_000 + 2000, startPosition: 0 };
  const fills = (rows: unknown[]) => ({ address: '0xabc', fills: rows, fetchedAt: NOW4, stale: false, truncated: false });

  beforeEach(() => {
    clearStopMoveBlockedAlerts();
    sendDiscord.mockResolvedValue(true);
    getTradingMode.mockReturnValue('live');
    getHlAccountAddress.mockReturnValue('0xabc');
    fetchClearinghouseState.mockResolvedValue(held);
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live', preconditionHash: null, expiresAt: new Date(NOW4 + 3_600_000).toISOString() }, [open, swing]));
    outcomeFires.mockResolvedValue([openFire]);
    fetchCandles.mockResolvedValue({ coin: 'ETH', interval: '4h', candles: bars, fetchedAt: NOW4, stale: false });
    fetchAllFills.mockResolvedValue(fills([openFill]));
    findOpenStop.mockResolvedValue(baseStop);
    // The trail read, the read of the move, then the read that shows the new stop resting.
    findOpenStops.mockResolvedValueOnce([baseStop]).mockResolvedValueOnce([baseStop]).mockResolvedValue([{ coin: 'ETH', oid: 88, triggerPx: 1890, side: 'A', sz: 1 }]);
    placeStopOnHl.mockResolvedValue({ pushed: true, oid: 88 });
  });

  it('moves the stop to the confirmed 4h swing, cancels the old stop, and keeps the rung pending', async () => {
    const res = await fire();
    expect(res.fired).toBe(true);
    expect(fetchCandles).toHaveBeenCalledWith('ETH', '4h', T0 - BAR, NOW4);
    expect(placeStopOnHl).toHaveBeenCalledWith('ETH', 1890, 1, 'long');
    expect(cancelStopOnHl).toHaveBeenCalledWith('ETH', 77);
    // One claim per 15m candle, like the distance trail: the rung fires again on a later swing.
    expect(claimRungFire).toHaveBeenCalledWith('L1', 'r1', String(Math.floor(NOW4 / 900_000)));
    expect(setRungStatus).not.toHaveBeenCalled();
    expect(markLadderDone).not.toHaveBeenCalled();
  });

  it('spends no claim while the rule asks for no move', async () => {
    // The swing is not confirmed yet (one bar after it).
    fetchCandles.mockResolvedValue({ coin: 'ETH', interval: '4h', candles: bars.slice(0, 4), fetchedAt: NOW4, stale: false });
    expect((await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW4 - BAR })).skipped).toMatch(/^swing-trail: no confirmed 4h swing beyond the resting stop \(no claim spent\)/);
    // The resting stop is already at the swing.
    fetchCandles.mockResolvedValue({ coin: 'ETH', interval: '4h', candles: bars, fetchedAt: NOW4, stale: false });
    findOpenStops.mockReset();
    findOpenStops.mockResolvedValue([{ ...baseStop, triggerPx: 1890 }]);
    expect((await fire()).skipped).toMatch(/^swing-trail: no confirmed 4h swing/);
    expect(fetchAllFills).not.toHaveBeenCalled(); // the fills are read only for a move
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(setRungStatus).not.toHaveBeenCalled();
  });

  it('never moves on doubt: a stale feed, a gap, a swing through the mark, or no filled open of this ladder', async () => {
    findOpenStops.mockReset();
    findOpenStops.mockResolvedValue([baseStop]);
    fetchCandles.mockResolvedValue({ coin: 'ETH', interval: '4h', candles: bars, fetchedAt: NOW4, stale: true, error: 'HL 429' });
    expect((await fire()).skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\): swing-trail: the 4h candles did not read \(HL 429\)/);
    // One minute after the 4h close a missing newest bar is an ordinary wait, with no page.
    fetchCandles.mockResolvedValue({ coin: 'ETH', interval: '4h', candles: bars.slice(0, 4), fetchedAt: NOW4, stale: false });
    expect((await fire()).skipped).toMatch(/^swing-trail: the 4h bars have a gap or the feed is late/);
    expect(sendDiscord).toHaveBeenCalledTimes(1); // the stale feed above
    // Eleven minutes after the close it is a feed fault: the operator gets a page (debounced).
    clearStopMoveBlockedAlerts();
    expect((await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW4 + 10 * 60_000 })).skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\): swing-trail: the 4h bars have a gap/);
    expect(sendDiscord).toHaveBeenCalledTimes(2);
    fetchCandles.mockResolvedValue({ coin: 'ETH', interval: '4h', candles: bars, fetchedAt: NOW4, stale: false });
    fetchAllMids.mockResolvedValue({ ETH: 1885 });
    expect((await fire()).skipped).toMatch(/^swing-trail: the swing is at or through the mark/);
    fetchAllMids.mockResolvedValue({ ETH: 2000 });
    outcomeFires.mockResolvedValue([{ ...openFire, status: 'failed' }]);
    expect((await fire()).skipped).toMatch(/^swing-trail: this ladder has no filled open/);
    // An open of the other side is not this rung's open.
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live', preconditionHash: null, expiresAt: new Date(NOW4 + 3_600_000).toISOString() }, [{ ...open, side: 'short' }, swing]));
    outcomeFires.mockResolvedValue([openFire]);
    expect((await fire()).skipped).toMatch(/^swing-trail: this ladder has no filled open/);
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(setRungStatus).not.toHaveBeenCalled();
  });

  it('ends the rung when the held position is not the one this ladder opened', async () => {
    // The campaign stopped out, and another lane opened a new long four hours ago.
    fetchAllFills.mockResolvedValue(fills([openFill, { coin: 'ETH', side: 'sell', sz: 1, time: T0 + BAR, startPosition: 1 }, { coin: 'ETH', side: 'buy', sz: 1, time: NOW4 - BAR, startPosition: 0 }]));
    const res = await fire();
    expect(res.skipped).toMatch(/^swing-trail: the held position is not the one this ladder opened/);
    expect(setRungStatus).toHaveBeenCalledWith('r1', 'skipped');
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(cancelStopOnHl).not.toHaveBeenCalled();
  });

  it('ends the rung when no fill since the open opened the held position (it is older than this ladder)', async () => {
    fetchAllFills.mockResolvedValue(fills([{ coin: 'ETH', side: 'buy', sz: 0.5, time: T0 + BAR, startPosition: 1 }]));
    expect((await fire()).skipped).toMatch(/^swing-trail: the held position is not the one this ladder opened/);
    expect(setRungStatus).toHaveBeenCalledWith('r1', 'skipped');
    expect(placeStopOnHl).not.toHaveBeenCalled();
  });

  it('counts the bars from the real fill: a fill after the 4h open leaves that bar out', async () => {
    // The claim is 5 min before T0, but the exchange filled 1 min after T0. The first bar
    // (which opened before the fill) is out, so the set starts one bar later and has no
    // confirmed swing yet.
    fetchAllFills.mockResolvedValue(fills([{ ...openFill, time: T0 + 60_000 }]));
    const res = await fire();
    expect(res.fired).toBe(false);
    expect(placeStopOnHl).not.toHaveBeenCalled();
  });

  it('keeps trailing after an add and a partial close of the same campaign', async () => {
    fetchAllFills.mockResolvedValue(fills([openFill, { coin: 'ETH', side: 'buy', sz: 0.5, time: T0 + BAR, startPosition: 1 }, { coin: 'ETH', side: 'sell', sz: 0.5, time: T0 + 2 * BAR, startPosition: 1.5 }]));
    expect((await fire()).fired).toBe(true);
  });

  it('moves nothing when the fills do not prove the campaign: a truncated read, no fill of the coin, or a fill with no start position', async () => {
    for (const read of [{ ...fills([openFill]), truncated: true }, { ...fills([openFill]), error: 'HL 502' }, fills([]), fills([{ ...openFill, startPosition: null }])]) {
      fetchAllFills.mockResolvedValue(read);
      findOpenStops.mockReset();
      findOpenStops.mockResolvedValue([baseStop]);
      expect((await fire()).skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\): swing-trail: (the fills|a fill)/);
    }
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(placeStopOnHl).not.toHaveBeenCalled();
    expect(setRungStatus).not.toHaveBeenCalled();
  });

  it('a failed read of the fire rows or the stops skips with no claim spent', async () => {
    outcomeFires.mockRejectedValue(new Error('db down'));
    expect((await fire()).skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\): db down/);
    outcomeFires.mockResolvedValue([openFire]);
    findOpenStops.mockReset();
    findOpenStops.mockRejectedValue(new Error('cannot read the ETH stops'));
    expect((await fire()).skipped).toMatch(/^cannot-read-stop-move-state \(no claim spent\): cannot read the ETH stops/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('does not trail a position of the other side, and never runs on a paper ladder', async () => {
    fetchClearinghouseState.mockResolvedValue({ ...held, positions: [{ coin: 'ETH', side: 'short', size: 1, entryPx: 1850, leverage: 3 }] });
    expect((await fire()).skipped).toMatch(/^swing-trail: the position is not on the side of this rung/);
    getTradingMode.mockReturnValue('paper');
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'paper', preconditionHash: null, expiresAt: new Date(NOW4 + 3_600_000).toISOString() }, [open, swing]));
    loadPosition.mockResolvedValue({ coin: 'ETH', side: 'long', sz: 1, avgEntryPx: 1850, realizedPnlUsd: 0, feesPaidUsd: 0 });
    expect((await fire()).skipped).toMatch(/^swing-trail-live-only/);
    expect(claimRungFire).not.toHaveBeenCalled();
    expect(setAdvisoryStop).not.toHaveBeenCalled();
  });

  it('a rejected stop placement keeps the trail alive: the rung stays pending and the old stop rests', async () => {
    placeStopOnHl.mockRejectedValue(new Error('HL order error'));
    const res = await fire();
    expect(res.skipped).toBe('stop-place-failed');
    expect(setRungStatus).not.toHaveBeenCalled();
    expect(cancelStopOnHl).not.toHaveBeenCalled();
  });

  it('a position that does not read after the claim keeps the trail alive', async () => {
    // The two reads before the claim pass; the first read of the move fails.
    fetchClearinghouseState.mockResolvedValueOnce(held).mockResolvedValueOnce(held).mockRejectedValue(new Error('429'));
    const res = await fire();
    expect(res.skipped).toBe('cannot-read-position');
    expect(setRungStatus).not.toHaveBeenCalled();
    expect(placeStopOnHl).not.toHaveBeenCalled();
  });

  it('a flat position ends the rung (the campaign is over)', async () => {
    fetchClearinghouseState.mockResolvedValue({ ...held, positions: [] });
    const res = await fire();
    expect(res.skipped).toBe('flat');
    expect(setRungStatus).toHaveBeenCalledWith('r1', 'skipped');
    expect(fetchCandles).not.toHaveBeenCalled();
  });
});

describe('performLadderRungFire — exposure gates (EDGE_ROADMAP 3a/3c)', () => {
  beforeEach(() => {
    getTradingMode.mockReturnValue('live');
    getHlAccountAddress.mockReturnValue('0xabc');
  });

  it('a tripped LIVE circuit breaker blocks opens (before the claim — retryable)', async () => {
    checkCircuitBreaker.mockResolvedValue({ blockNewEntries: true, reason: 'daily loss', tripped: true, equityUsd: 900, peakEquityUsd: 1000, dayStartEquityUsd: 1000 });
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live' }));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toMatch(/circuit-breaker/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('book heat over the ceiling blocks opens', async () => {
    checkCircuitBreaker.mockResolvedValue({ blockNewEntries: false, reason: 'ok', tripped: false, equityUsd: 500, peakEquityUsd: 500, dayStartEquityUsd: 500 }); // rung worst ≈ $175 > 10% of 500
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live' }));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toMatch(/book-heat-exceeded/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('book heat prices a held position at its widest stop, not the first stop row', async () => {
    checkCircuitBreaker.mockResolvedValue({ blockNewEntries: false, reason: 'ok', tripped: false, equityUsd: 2500, peakEquityUsd: 2500, dayStartEquityUsd: 2500 }); // ceiling $250, rung worst ≈ $175
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [{ coin: 'ETH', side: 'long', size: 0.1, entryPx: 2000 }] });
    // First row 1990 (heat ≈ $21, passes); the widest leg at 1000 makes ≈ $120 (fails).
    findAllStops.mockResolvedValue({ stops: { ETH: { oid: 1, triggerPx: 1990, sz: 0.05, covers: { A: { coveredSz: 0.1, widestTriggerPx: 1000, isPositionTpsl: false } } } }, unreadableCoins: [] });
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live' }));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toMatch(/book-heat-exceeded/);
  });

  it('book heat prices the part of a position that no stop covers as unstopped', async () => {
    checkCircuitBreaker.mockResolvedValue({ blockNewEntries: false, reason: 'ok', tripped: false, equityUsd: 2500, peakEquityUsd: 2500, dayStartEquityUsd: 2500 }); // ceiling $250, rung worst ≈ $175
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: true, positions: [{ coin: 'ETH', side: 'long', size: 0.2, entryPx: 2000 }] });
    // A 0.01 stop at 1990 on a 0.2 long: the whole at 1990 is ≈ $42 (passes); the 0.19 unstopped part adds ≈ $114 (fails).
    findAllStops.mockResolvedValue({ stops: { ETH: { oid: 1, triggerPx: 1990, sz: 0.01, covers: { A: { coveredSz: 0.01, widestTriggerPx: 1990, isPositionTpsl: false } } } }, unreadableCoins: [] });
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live' }));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toMatch(/book-heat-exceeded/);
  });

  it('a heat read with no position list skips instead of pricing an empty book', async () => {
    fetchClearinghouseState.mockResolvedValue({ stale: false, positionsListed: false, positions: [] });
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live' }));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toMatch(/^cannot-verify-heat: clearinghouse unreadable: HL returned no position list/);
    expect(claimRungFire).not.toHaveBeenCalled();
  });

  it('risk-reducing rungs are NEVER gated (a LIVE reduce passes a tripped breaker)', async () => {
    checkCircuitBreaker.mockResolvedValue({ blockNewEntries: true, reason: 'daily loss', tripped: true, equityUsd: 900, peakEquityUsd: 1000, dayStartEquityUsd: 1000 });
    const r = openRung({ id: 'r1', action: 'reduce', reduceFrac: 0.5, riskUsd: null, stopFrac: null, triggerPx: 2000 });
    getTradingMode.mockReturnValue('live'); // LIVE path — the exemption itself is what's tested
    getHlAccountAddress.mockReturnValue('0xabc');
    fetchClearinghouseState.mockResolvedValue({ positionsListed: true, positions: [], stale: false }); // flat on HL
    getLadderWithRungs.mockResolvedValue(ladder({ mode: 'live' }, [r]));
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.skipped).toBe('flat'); // reached fireReduce — the gates never ran
    expect(checkCircuitBreaker).not.toHaveBeenCalled();
  });

  it('TRAIL stop_move: fires per candle (bucketed claim), stays PENDING, never marks the ladder done', async () => {
    const trail = openRung({
      id: 'r1', action: 'stop_move', side: 'long', triggerKind: 'price_above', triggerPx: 1950,
      triggerMeta: { moveTo: 'trail', trailDistancePx: 30 }, riskUsd: null, stopFrac: null,
    });
    getTradingMode.mockReturnValue('paper'); // paper ladder on paper deployment (mode-match)
    getLadderWithRungs.mockResolvedValue(ladder({}, [trail])); // paper ladder — advisory path
    loadPosition.mockResolvedValue({ coin: 'ETH', side: 'long', sz: 1, avgEntryPx: 1900, realizedPnlUsd: 0, feesPaidUsd: 0 });
    const res = await performLadderRungFire({ ladderId: 'L1', rungId: 'r1', now: NOW });
    expect(res.fired).toBe(true);
    // per-candle claim: the dedupe suffix is the 15m bucket
    expect(claimRungFire).toHaveBeenCalledWith('L1', 'r1', String(Math.floor(NOW / (15 * 60 * 1000))));
    // stays pending: never marked fired, ladder never done
    expect(setRungStatus).not.toHaveBeenCalledWith('r1', 'fired');
    expect(markLadderDone).not.toHaveBeenCalled();
    // advisory stop trailed to mark − distance = 2000 − 30
    expect(setAdvisoryStop).toHaveBeenCalledWith('s1', 'ETH', 1970);
  });
});
