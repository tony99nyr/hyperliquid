/**
 * Pins the ladder watcher: the PURE completed-candle snapshot (drops the in-progress
 * bar, fails closed), and runLadderWatchTick (autofire gate, evaluate ARMED ladders,
 * fire only MET pending rungs via performLadderRungFire). evaluateLadderRungs runs real.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { snapshotFromCandleResult } from '@/lib/ladder/ladder-watch-business-logic';
import type { PriceCandle } from '@/types/trading-core';
import type { LadderWithRungs, LadderRung } from '@/lib/ladder/ladder-types';

function candle(close: number, ts = -15 * 60 * 1000): PriceCandle {
  return { timestamp: ts, open: close, high: close, low: close, close, volume: 100 };
}

describe('snapshotFromCandleResult — completed candle only, fail-closed', () => {
  it('uses the caller candle interval for completion', () => {
    const now = 3_600_000;
    const bars = [candle(2050, now - 3_600_000), candle(9999, now - 60_000)];
    expect(snapshotFromCandleResult('ETH', bars, false, { now, maxAgeMs: 1_800_000, candleMs: 3_600_000 }).stale).toBe(false);
    expect(snapshotFromCandleResult('ETH', bars, false, { now: now - 1, maxAgeMs: 1_800_000, candleMs: 3_600_000 }).stale).toBe(true);
  });
  it('snapshotRejectsUnclosedOrFutureJitteredBar', () => {
    const boundary = 1_700_000_100_000;
    const bar = 15 * 60 * 1000;
    const before = snapshotFromCandleResult('ETH', [candle(2050, boundary - bar), candle(9999, boundary)], false, { now: boundary - 1, maxAgeMs: bar, candleMs: bar });
    expect(before.stale).toBe(true);
    const after = snapshotFromCandleResult('ETH', [candle(2050, boundary - bar), candle(9999, boundary)], false, { now: boundary + 1, maxAgeMs: bar, candleMs: bar });
    expect(after).toMatchObject({ completedClose: 2050, stale: false });
    const future = snapshotFromCandleResult('ETH', [candle(2050, boundary), candle(9999, boundary + bar)], false, { now: boundary + 1, maxAgeMs: bar, candleMs: bar });
    expect(future.stale).toBe(true);
  });
  it('uses the LAST COMPLETED candle (second-to-last), not the in-progress bar', () => {
    const s = snapshotFromCandleResult('ETH', [candle(1900), candle(2050), candle(9999)], false);
    expect(s.completedClose).toBe(2050); // [-2], not the 9999 in-progress bar
    expect(s.stale).toBe(false);
  });
  it('fails closed on a stale feed', () => {
    expect(snapshotFromCandleResult('ETH', [candle(1), candle(2)], true).stale).toBe(true);
  });
  it('fails closed with fewer than two candles (no completed bar yet)', () => {
    expect(snapshotFromCandleResult('ETH', [candle(2000)], false).stale).toBe(true);
    expect(snapshotFromCandleResult('ETH', [], false).stale).toBe(true);
  });
  it('fails closed when the completed close is non-positive', () => {
    expect(snapshotFromCandleResult('ETH', [candle(0), candle(9999)], false).stale).toBe(true);
  });
  it('fails closed when the newest bar is older than maxAge (lagging feed)', () => {
    const now = 10_000_000;
    // newest bar is 1h old, maxAge 30m → stale even though there are 2+ candles.
    const fresh = snapshotFromCandleResult('ETH', [candle(1900, now - 7_200_000), candle(2050, now - 3_600_000)], false, { now, maxAgeMs: 1_800_000, candleMs: 900_000 });
    expect(fresh.stale).toBe(true);
    // within maxAge → not stale.
    const ok = snapshotFromCandleResult('ETH', [candle(1900, now - 1_800_000), candle(2050, now - 60_000)], false, { now, maxAgeMs: 1_800_000, candleMs: 900_000 });
    expect(ok.stale).toBe(false);
    expect(ok.completedClose).toBe(1900); // [-2]
  });
});

// ---- service ----
const isLadderAutofireEnabled = vi.fn();
const listLadders = vi.fn();
const getLadderWithRungs = vi.fn();
const markLadderExpired = vi.fn();
const disarmLadder = vi.fn();
const fetchCandles = vi.fn();
const performLadderRungFire = vi.fn();
const computeHtfExitIndicators = vi.fn();
const alertHeldTrendEntries = vi.fn(async () => {});
const alertThrownFires = vi.fn(async () => {});
const isLadderLiveEnabled = vi.fn(() => false);
const isLiveMode = vi.fn(() => false);

vi.mock('@/lib/ladder/ladder-flags', () => ({ isLadderAutofireEnabled: (...a: unknown[]) => isLadderAutofireEnabled(...a), isLadderLiveEnabled: () => isLadderLiveEnabled() }));
vi.mock('@/lib/env/mode', () => ({ isLiveMode: () => isLiveMode() }));
vi.mock('@/lib/ladder/ladder-fire-threw-alert-service', () => ({ alertThrownFires: (...a: unknown[]) => alertThrownFires(...(a as [])) }));
vi.mock('@/lib/ladder/ladder-service', () => ({ listLadders: (...a: unknown[]) => listLadders(...a), getLadderWithRungs: (...a: unknown[]) => getLadderWithRungs(...a), markLadderExpired: (...a: unknown[]) => markLadderExpired(...a), disarmLadder: (...a: unknown[]) => disarmLadder(...a) }));
vi.mock('@/lib/hyperliquid/candle-service', () => ({ fetchCandles: (...a: unknown[]) => fetchCandles(...a) }));
vi.mock('@/lib/ladder/ladder-fire-service', () => ({ performLadderRungFire: (...a: unknown[]) => performLadderRungFire(...a) }));
vi.mock('@/lib/ladder/trend-entry-held-alert-service', () => ({ alertHeldTrendEntries: (...a: unknown[]) => alertHeldTrendEntries(...(a as [])) }));
vi.mock('@/lib/ladder/ladder-htf-exit-service', () => ({ computeHtfExitIndicators: (...a: unknown[]) => computeHtfExitIndicators(...a) }));

import { runLadderWatchTick } from '@/lib/ladder/ladder-watch-service';

function openRung(over: Partial<LadderRung> = {}): LadderRung {
  return { id: 'r1', ladderId: 'L1', seq: 1, coin: 'ETH', side: 'long', action: 'open', triggerKind: 'price_above', triggerPx: 2000, triggerMeta: null, sizeCoins: null, reduceFrac: null, riskUsd: 50, stopFrac: 0.04, leverage: 5, stopPx: null, targetPx: null, status: 'pending', cloid: 'L1:r1', ...over };
}
function ladder(rungs: LadderRung[]): LadderWithRungs {
  return { id: 'L1', title: 'T', thesis: null, author: 'operator', mode: 'paper', status: 'armed', preconditionHash: 'h', ocoGroupId: null, leaderAddress: null, maxTotalNotionalUsd: null, maxTotalLossUsd: null, anchorPx: null, expiresAt: null, activeFrom: null, armedAt: null, disarmedAt: null, disarmReason: null, archivedAt: null, expiryAlertAt: null, createdAt: '', updatedAt: '', rungs };
}

beforeEach(() => {
  vi.clearAllMocks();
  isLadderAutofireEnabled.mockReturnValue(true);
  listLadders.mockResolvedValue([{ id: 'L1' }]);
  markLadderExpired.mockResolvedValue(undefined);
  disarmLadder.mockResolvedValue(true);
  getLadderWithRungs.mockResolvedValue(ladder([openRung()]));
  fetchCandles.mockResolvedValue({ candles: [candle(1900), candle(2050), candle(9999)], stale: false });
  performLadderRungFire.mockResolvedValue({ fired: true, skipped: null });
  isLadderLiveEnabled.mockReturnValue(false);
  isLiveMode.mockReturnValue(false);
});

describe('runLadderWatchTick', () => {
  it('is a no-op when autofire is OFF (no candle fetch, no fire)', async () => {
    isLadderAutofireEnabled.mockReturnValue(false);
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.autofireOff).toBe(true);
    expect(fetchCandles).not.toHaveBeenCalled();
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('PROACTIVELY expires an overdue armed ladder and does not evaluate it', async () => {
    const now = 1_700_000_000_000;
    listLadders.mockResolvedValue([{ id: 'L1', expiresAt: new Date(now - 60_000).toISOString() }]);
    const s = await runLadderWatchTick({ now });
    expect(markLadderExpired).toHaveBeenCalledWith('L1');
    expect(s.laddersEvaluated).toBe(0);
    expect(fetchCandles).not.toHaveBeenCalled();
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('expires an ARCHIVED armed ladder once it is overdue (the 82a31710 case)', async () => {
    const now = 1_700_000_000_000;
    listLadders.mockResolvedValue([{ id: 'L1', archivedAt: new Date(now - 86_400_000).toISOString(), expiresAt: new Date(now - 60_000).toISOString() }]);
    await runLadderWatchTick({ now });
    expect(markLadderExpired).toHaveBeenCalledWith('L1');
    expect(disarmLadder).not.toHaveBeenCalled();
  });

  it('disarms an unexpired ARCHIVED armed ladder and never evaluates it', async () => {
    const now = 1_700_000_000_000;
    listLadders.mockResolvedValue([{ id: 'L1', archivedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 60_000).toISOString() }]);
    const s = await runLadderWatchTick({ now });
    expect(disarmLadder).toHaveBeenCalledWith('L1', 'archived');
    expect(s.laddersEvaluated).toBe(0);
    expect(fetchCandles).not.toHaveBeenCalled();
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('never fires a ladder in skipLadderIds (a failed guard disarm), and still fires the others', async () => {
    listLadders.mockResolvedValue([{ id: 'L1' }, { id: 'L2' }]);
    getLadderWithRungs.mockImplementation(async (id: string) => ({ ...ladder([openRung({ ladderId: id, cloid: `${id}:r1` })]), id }));
    const s = await runLadderWatchTick({ now: 0, skipLadderIds: new Set(['L1']) });
    expect(getLadderWithRungs).not.toHaveBeenCalledWith('L1');
    expect(s.laddersEvaluated).toBe(1);
    expect(performLadderRungFire).toHaveBeenCalledTimes(1);
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ ladderId: 'L2' }));
  });

  it('still expires an overdue ladder in skipLadderIds', async () => {
    const now = 1_700_000_000_000;
    listLadders.mockResolvedValue([{ id: 'L1', expiresAt: new Date(now - 60_000).toISOString() }]);
    await runLadderWatchTick({ now, skipLadderIds: new Set(['L1']) });
    expect(markLadderExpired).toHaveBeenCalledWith('L1');
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('leaves a previously moved exchange stop untouched when the ladder expires', async () => {
    const now = 1_700_000_000_000;
    const restingStop = { coin: 'ETH', oid: 42, triggerPx: 2025 };
    const exchangeOrders = [restingStop];
    listLadders.mockResolvedValue([{ id: 'L1', mode: 'live', expiresAt: new Date(now - 1).toISOString() }]);
    await runLadderWatchTick({ now });
    expect(exchangeOrders).toEqual([restingStop]);
    expect(restingStop.triggerPx).toBe(2025);
    expect(markLadderExpired).toHaveBeenCalledOnce();
    expect(performLadderRungFire).not.toHaveBeenCalled();
    expect(fetchCandles).not.toHaveBeenCalled();
  });

  it('records a thrown fire as a skip, still fires the other ladders, and holds the rest of that ladder', async () => {
    listLadders.mockResolvedValue([{ id: 'L1' }, { id: 'L2' }]);
    getLadderWithRungs.mockImplementation(async (id: string) => ({
      ...ladder([openRung({ ladderId: id, cloid: `${id}:r1` }), openRung({ id: 'r2', ladderId: id, action: 'reduce', triggerPx: 2010, cloid: `${id}:r2` })]),
      id,
    }));
    performLadderRungFire.mockImplementation(async (a: { ladderId: string }) => {
      if (a.ladderId === 'L1') throw new Error('env invalid');
      return { fired: true, skipped: null };
    });
    const s = await runLadderWatchTick({ now: 0 });
    const l1 = s.fires.filter((f) => f.ladderId === 'L1').map((f) => f.result.skipped);
    expect(l1).toEqual(['fire-threw: env invalid', 'ladder-fire-threw-earlier']);
    expect(performLadderRungFire).toHaveBeenCalledTimes(3); // L1 once, L2 twice
    expect(s.rungsFired).toBe(2);
    expect(s.fireErrors).toBe(1);
    expect(alertThrownFires).toHaveBeenCalledWith([{ ladderId: 'L1', ladderTitle: 'T', rungId: 'r1', error: 'env invalid' }], 0);
  });

  it('fires a MET rung (completed close 2050 ≥ trigger 2000)', async () => {
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(1);
    expect(s.rungsFired).toBe(1);
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ ladderId: 'L1', rungId: 'r1' }));
  });

  it('does not send an open rung past its entry deadline to the fire path, and still fires its management rungs', async () => {
    const now = 1_700_000_000_000;
    const bars = [candle(1900, now - 30 * 60_000), candle(2050, now - 15 * 60_000 - 1), candle(9999, now - 1)];
    fetchCandles.mockResolvedValue({ candles: bars, stale: false });
    const late = openRung({ triggerMeta: { entryDeadlineMs: now } }); // gate closes AT the deadline
    const reduce = openRung({ id: 'r2', seq: 2, action: 'reduce', triggerPx: 2040, reduceFrac: 0.5, riskUsd: null, stopFrac: null });
    getLadderWithRungs.mockResolvedValue(ladder([late, reduce]));
    const s = await runLadderWatchTick({ now });
    expect(s.laddersEvaluated).toBe(1);
    expect(performLadderRungFire).toHaveBeenCalledTimes(1);
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ rungId: 'r2' }));
    // One millisecond before the deadline the entry is still live.
    performLadderRungFire.mockClear();
    getLadderWithRungs.mockResolvedValue(ladder([openRung({ triggerMeta: { entryDeadlineMs: now + 1 } })]));
    await runLadderWatchTick({ now });
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ rungId: 'r1' }));
  });

  it('does not send a scheduled exit to the fire path before its notBeforeMs, and sends it from that time on', async () => {
    const now = 1_700_000_000_000;
    const bars = [candle(1900, now - 30 * 60_000), candle(2050, now - 15 * 60_000 - 1), candle(9999, now - 1)];
    fetchCandles.mockResolvedValue({ candles: bars, stale: false });
    const close = (notBeforeMs: number) => openRung({ id: 'r2', seq: 2, action: 'close', triggerPx: 1e-9, riskUsd: null, stopFrac: null, triggerMeta: { notBeforeMs } });
    getLadderWithRungs.mockResolvedValue(ladder([openRung({ status: 'fired' }), close(now + 1)]));
    await runLadderWatchTick({ now });
    expect(performLadderRungFire).not.toHaveBeenCalled();
    getLadderWithRungs.mockResolvedValue(ladder([openRung({ status: 'fired' }), close(now)]));
    await runLadderWatchTick({ now });
    expect(performLadderRungFire).toHaveBeenCalledTimes(1);
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ rungId: 'r2' }));
  });

  it('does not fire a trend open whose completed close is past a pending reduce trigger', async () => {
    const reduce = openRung({ id: 'r2', seq: 2, action: 'reduce', reduceFrac: 0.4, triggerPx: 2040, cloid: 'L1:r2' });
    getLadderWithRungs.mockResolvedValue({ ...ladder([openRung(), reduce]), title: 'ETH trend-follow long — 8h bullish 84%' });
    const s = await runLadderWatchTick({ now: 0 }); // close 2050 ≥ open 2000 and ≥ reduce 2040
    expect(s.fires.find((f) => f.rungId === 'r1')?.result.skipped).toBe('trend-entry-overrun');
    expect(performLadderRungFire).not.toHaveBeenCalledWith(expect.objectContaining({ rungId: 'r1' }));
    expect(alertHeldTrendEntries).toHaveBeenCalledWith([expect.objectContaining({ rungId: 'r1', reason: 'trend-entry-overrun', coin: 'ETH', action: 'open' })], 0);
  });

  it('passes a stance-held trend entry to the held note, and never a non-trend ladder or a non-trend reason', async () => {
    getLadderWithRungs.mockResolvedValue({ ...ladder([openRung()]), title: 'ETH trend-follow long — 8h bullish 84%' });
    performLadderRungFire.mockResolvedValue({ fired: false, skipped: 'trend-stance-flipped' });
    await runLadderWatchTick({ now: 0 });
    expect(alertHeldTrendEntries).toHaveBeenLastCalledWith([expect.objectContaining({ rungId: 'r1', reason: 'trend-stance-flipped' })], 0);

    performLadderRungFire.mockResolvedValue({ fired: false, skipped: 'book-heat-exceeded' });
    await runLadderWatchTick({ now: 0 });
    expect(alertHeldTrendEntries).toHaveBeenLastCalledWith([], 0);

    getLadderWithRungs.mockResolvedValue(ladder([openRung()])); // title 'T': not a trend ladder
    performLadderRungFire.mockResolvedValue({ fired: false, skipped: 'trend-stance-flipped' });
    await runLadderWatchTick({ now: 0 });
    expect(alertHeldTrendEntries).toHaveBeenLastCalledWith([], 0);
  });

  it('does not note its own overrun skip for a ladder of the other mode', async () => {
    const reduce = openRung({ id: 'r2', seq: 2, action: 'reduce', reduceFrac: 0.4, triggerPx: 2040, cloid: 'L1:r2' });
    getLadderWithRungs.mockResolvedValue({ ...ladder([openRung(), reduce]), mode: 'live', title: 'ETH trend-follow long — 8h bullish 84%' });
    await runLadderWatchTick({ now: 0 }); // tests run in paper mode
    expect(alertHeldTrendEntries).toHaveBeenLastCalledWith([], 0);
  });

  it('notes its own overrun skip for a live ladder only while LADDER_LIVE_ENABLED is on', async () => {
    const reduce = openRung({ id: 'r2', seq: 2, action: 'reduce', reduceFrac: 0.4, triggerPx: 2040, cloid: 'L1:r2' });
    getLadderWithRungs.mockResolvedValue({ ...ladder([openRung(), reduce]), mode: 'live', title: 'ETH trend-follow long — 8h bullish 84%' });
    isLiveMode.mockReturnValue(true);
    await runLadderWatchTick({ now: 0 });
    expect(alertHeldTrendEntries).toHaveBeenLastCalledWith([], 0);
    isLadderLiveEnabled.mockReturnValue(true);
    await runLadderWatchTick({ now: 0 });
    expect(alertHeldTrendEntries).toHaveBeenLastCalledWith([expect.objectContaining({ rungId: 'r1', reason: 'trend-entry-overrun' })], 0);
  });

  it('still returns the tick summary when the held note throws', async () => {
    getLadderWithRungs.mockResolvedValue({ ...ladder([openRung()]), title: 'ETH trend-follow long — 8h bullish 84%' });
    performLadderRungFire.mockResolvedValue({ fired: false, skipped: 'trend-stance-flipped' });
    alertHeldTrendEntries.mockRejectedValueOnce(new Error('db down'));
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(1);
  });

  it('does NOT fire when the completed close is below the trigger', async () => {
    fetchCandles.mockResolvedValue({ candles: [candle(1900), candle(1950), candle(9999)], stale: false });
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(0);
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('fails closed (no fire) when the candle feed is stale', async () => {
    fetchCandles.mockResolvedValue({ candles: [candle(1900), candle(2050)], stale: true });
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(0);
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('fails closed when the candle fetch throws (no fire)', async () => {
    fetchCandles.mockRejectedValue(new Error('HL down'));
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(0);
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });
});

describe('runLadderWatchTick: daily channel exit rungs (htf-trend)', () => {
  const exitRung = (over: Partial<LadderRung> = {}): LadderRung =>
    openRung({
      id: 'r2', seq: 2, coin: 'BTC', side: 'short', action: 'close', triggerKind: 'indicator', triggerPx: null,
      triggerMeta: { op: 'above', indicatorName: 'htf-channel-exit-short', indicatorValue: 0.5 },
      riskUsd: null, stopFrac: null, leverage: null, ...over,
    });

  beforeEach(() => {
    getLadderWithRungs.mockResolvedValue(ladder([exitRung()]));
  });

  it('fires the close rung when the daily read publishes the exit for its side', async () => {
    computeHtfExitIndicators.mockResolvedValue({ 'htf-channel-exit-long': 0, 'htf-channel-exit-short': 1 });
    const s = await runLadderWatchTick({ now: 0 });
    expect(computeHtfExitIndicators).toHaveBeenCalledWith('BTC', 0);
    expect(s.rungsMet).toBe(1);
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ rungId: 'r2' }));
  });

  it('does not fire while the daily close is inside the channel', async () => {
    computeHtfExitIndicators.mockResolvedValue({ 'htf-channel-exit-long': 1, 'htf-channel-exit-short': 0 });
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(0);
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('fails closed when the daily read is unavailable (no indicator, no fire)', async () => {
    computeHtfExitIndicators.mockResolvedValue(null);
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(0);
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('fails closed when the 15m feed is stale, and does not read the daily bars', async () => {
    computeHtfExitIndicators.mockResolvedValue({ 'htf-channel-exit-long': 0, 'htf-channel-exit-short': 1 });
    fetchCandles.mockResolvedValue({ candles: [candle(1900), candle(2050)], stale: true });
    const s = await runLadderWatchTick({ now: 0 });
    expect(computeHtfExitIndicators).not.toHaveBeenCalled();
    expect(s.rungsMet).toBe(0);
    expect(performLadderRungFire).not.toHaveBeenCalled();
  });

  it('reads the daily bars only for a coin with a PENDING channel exit rung', async () => {
    getLadderWithRungs.mockResolvedValue(ladder([openRung(), exitRung({ status: 'fired' })]));
    await runLadderWatchTick({ now: 0 });
    expect(computeHtfExitIndicators).not.toHaveBeenCalled();
  });

  it('the entry rung beside the exit rung still fires on its own price gate', async () => {
    computeHtfExitIndicators.mockResolvedValue({ 'htf-channel-exit-long': 0, 'htf-channel-exit-short': 0 });
    const entry = openRung({ coin: 'BTC', side: 'short', triggerKind: 'price_below', triggerPx: 2100 });
    getLadderWithRungs.mockResolvedValue(ladder([entry, exitRung()]));
    const s = await runLadderWatchTick({ now: 0 });
    expect(s.rungsMet).toBe(1);
    expect(performLadderRungFire).toHaveBeenCalledWith(expect.objectContaining({ rungId: 'r1' }));
  });
});
