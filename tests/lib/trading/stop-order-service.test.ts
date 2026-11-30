import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  submitBracket: vi.fn(),
  fetchOpenOrders: vi.fn(),
  fetchPerpMeta: vi.fn(),
  fetchClearinghouseState: vi.fn(),
}));
vi.mock('@/lib/env/mode', () => ({ getTradingMode: () => 'live' }));
vi.mock('@/lib/auto-exit/auto-exit-config', () => ({ getHlAccountAddress: () => '0x1111111111111111111111111111111111111111' }));
vi.mock('@/lib/env/env', () => ({ validateEnv: () => ({ HL_NETWORK: 'mainnet' }) }));
vi.mock('@/lib/hyperliquid/hyperliquid-info-service', () => ({ fetchOpenOrders: h.fetchOpenOrders, fetchPerpMeta: h.fetchPerpMeta, fetchClearinghouseState: h.fetchClearinghouseState }));
vi.mock('@/lib/hyperliquid/hyperliquid-exchange-service', () => ({ submitBracket: h.submitBracket }));

import { findAllStops, findOpenStops, findOpenTp, findStopToCancel, findTakeProfitTypedOrders, placeBracketOnHl } from '@/lib/trading/stop-order-service';

const restingStop = {
  coin: 'ETH', oid: 73, side: 'A', sz: 1.5, triggerPx: 1900,
  isTrigger: true, reduceOnly: true, orderType: 'Stop Market',
};

beforeEach(() => {
  vi.clearAllMocks();
  h.fetchOpenOrders.mockResolvedValueOnce([]).mockResolvedValueOnce([restingStop]);
  h.fetchPerpMeta.mockResolvedValue([{ name: 'ETH', szDecimals: 4 }]);
});

describe('placeBracketOnHl', () => {
  it('reads back a resting stop when HL accepts grouped legs without order IDs', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: 73, tpOid: null,
    });
    expect(h.fetchOpenOrders).toHaveBeenCalledTimes(2);
  });

  it('confirms a position-attached stop with zero size', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([
      { ...restingStop, sz: 0, isPositionTpsl: true },
    ]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: 73, tpOid: null,
    });
  });

  it('retries read-back twice when the new stop is delayed', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([restingStop]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: 73, tpOid: null,
    });
    expect(h.fetchOpenOrders).toHaveBeenCalledTimes(4);
  });

  it('uses a returned stop order ID without a second read', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: 71, tpOid: 72 });
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: 71, tpOid: 72,
    });
    expect(h.fetchOpenOrders).toHaveBeenCalledOnce();
  });

  it('keeps an unconfirmed stop unconfirmed', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValue([]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: null,
    });
  });

  it('does not confirm a filled stop oid when no new stop rests', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: 72 });
    h.fetchOpenOrders.mockReset().mockResolvedValue([]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: 72,
    });
  });

  it('does not confirm an old stop that predated the bracket', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValue([restingStop]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: null,
    });
  });

  it('finds the new stop when an older stop also remains open', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    const older = { ...restingStop, oid: 72 };
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([older]).mockResolvedValueOnce([older, restingStop]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: 73, tpOid: null,
    });
  });

  it('matches the exchange-rounded stop price and size', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...restingStop, triggerPx: 1900.1 }]);
    await expect(placeBracketOnHl('ETH', 1900.06, 2200, 1.50009, 'long')).resolves.toEqual({
      pushed: true, stopOid: 73, tpOid: null,
    });
  });

  it('does not confirm a new order with the wrong protective side', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValue([{ ...restingStop, side: 'B' }]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: null,
    });
  });

  it('does not confirm a zero-size stop without the position TP/SL flag', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValue([{ ...restingStop, sz: 0 }]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: null,
    });
  });

  it.each([
    { side: 'B' },
    { triggerPx: 1910 },
    { reduceOnly: false },
    { isTrigger: false },
    { orderType: 'Take Profit Market' },
  ])('does not confirm a zero-size position stop with invalid fields: %j', async (invalid) => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValue([
      { ...restingStop, sz: 0, isPositionTpsl: true, ...invalid },
    ]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: null,
    });
    expect(h.fetchOpenOrders).toHaveBeenCalledTimes(4);
  });

  it.each([
    { field: 'triggerPx', stop: { triggerPx: 1910 } },
    { field: 'sz', stop: { sz: 1.4 } },
  ])('does not confirm a new order with the wrong $field', async ({ stop }) => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([]).mockResolvedValue([{ ...restingStop, ...stop }]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({
      pushed: true, stopOid: null, tpOid: null,
    });
  });

  it('does not submit a bracket when the prior stop snapshot is unreadable', async () => {
    h.fetchOpenOrders.mockReset().mockRejectedValue(new Error('HL read failed'));
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).rejects.toThrow('HL read failed');
    expect(h.submitBracket).not.toHaveBeenCalled();
  });
});

describe('take-profit matchers', () => {
  const tp = { coin: 'ETH', oid: 80, side: 'B', sz: 0.1186, triggerPx: 1519, isTrigger: true, reduceOnly: true, orderType: 'Take Profit Market' };
  const orders = [
    restingStop,
    tp,
    { ...tp, oid: 81, sz: 0, isPositionTpsl: true },
    { ...tp, oid: 82, orderType: 'Take Profit Limit' },
    { ...tp, oid: 83, reduceOnly: false },
    { ...tp, oid: 84, coin: 'SOL' },
  ];

  it('findTakeProfitTypedOrders counts every take-profit type on the coin, whatever its flags', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue(orders);
    expect((await findTakeProfitTypedOrders('eth')).map((o) => o.oid)).toEqual([80, 81, 82, 83]);
  });

  it('findOpenTp keeps its strict reduce-only match', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([orders[4], orders[0], orders[3]]);
    expect((await findOpenTp('ETH'))?.oid).toBe(82);
  });
});


describe('stop reads with an incomplete order row', () => {
  // HL left out reduceOnly: the row may be the coin's stop, so the coin is unreadable.
  const incomplete = { ...restingStop, coin: 'BTC', oid: 90, reduceOnly: false, flagsMissing: true };

  it('findAllStops marks the coin unreadable instead of dropping its stop', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([restingStop, incomplete, { ...restingStop, coin: 'BTC', oid: 91 }]);
    await expect(findAllStops()).resolves.toEqual({
      stops: { ETH: { oid: 73, triggerPx: 1900, sz: 1.5, covers: { A: { coveredSz: 1.5, widestTriggerPx: 1900, isPositionTpsl: false } } } },
      unreadableCoins: ['BTC'],
    });
  });

  it('findOpenStops throws for that coin and reads the other coins as before', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([restingStop, incomplete]);
    await expect(findOpenStops('BTC')).rejects.toThrow(/cannot read the BTC stops/);
    await expect(findOpenStops('ETH')).resolves.toEqual([restingStop]);
  });

  it('placeBracketOnHl still confirms its own stop beside an incomplete row', async () => {
    h.submitBracket.mockResolvedValue({ stopOid: null, tpOid: null });
    h.fetchOpenOrders.mockReset().mockResolvedValueOnce([{ ...incomplete, coin: 'ETH' }])
      .mockResolvedValueOnce([{ ...incomplete, coin: 'ETH' }, restingStop]);
    await expect(placeBracketOnHl('ETH', 1900, 2200, 1.5, 'long')).resolves.toEqual({ pushed: true, stopOid: 73, tpOid: null });
  });

  it('a stop row without a buy/sell side or a positive trigger makes its coin unreadable', async () => {
    for (const bad of [{ side: '' }, { triggerPx: null }, { triggerPx: 0 }]) {
      h.fetchOpenOrders.mockReset().mockResolvedValue([restingStop, { ...restingStop, oid: 74, ...bad }]);
      await expect(findAllStops()).resolves.toEqual({ stops: {}, unreadableCoins: ['ETH'] });
      await expect(findOpenStops('ETH')).rejects.toThrow(/cannot read the ETH stops/);
    }
  });

  it('a trigger reduce-only row with no order type makes its coin unreadable', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([{ ...restingStop, orderType: '' }]);
    await expect(findAllStops()).resolves.toEqual({ stops: {}, unreadableCoins: ['ETH'] });
    await expect(findOpenStops('ETH')).rejects.toThrow(/cannot read the ETH stops/);
  });

  describe('findStopToCancel', () => {
    const complete = { ...restingStop, coin: 'BTC', oid: 91 };
    const addTrigger = { ...incomplete, oid: 95, side: 'B' }; // a long add buys
    const account = (positions: unknown[], positionsListed = true) =>
      h.fetchClearinghouseState.mockResolvedValue({ stale: false, error: null, positionsListed, positions });
    const long = { coin: 'BTC', side: 'long', size: 0.2 };

    it('takes a complete stop first, also beside an incomplete row', async () => {
      h.fetchOpenOrders.mockReset().mockResolvedValue([incomplete, complete]);
      expect(await findStopToCancel('btc')).toMatchObject({ stop: { oid: 91 }, remaining: 1 });
      expect(h.fetchClearinghouseState).not.toHaveBeenCalled();
    });

    it('takes an incomplete row only on the side that closes the live position', async () => {
      account([long]);
      h.fetchOpenOrders.mockReset().mockResolvedValue([addTrigger, incomplete]);
      expect(await findStopToCancel('BTC')).toMatchObject({ stop: { oid: 90 }, remaining: 1 });
      for (const unclear of [{ ...incomplete, side: '' }, { ...restingStop, coin: 'BTC', oid: 92, orderType: '' }]) {
        h.fetchOpenOrders.mockReset().mockResolvedValue([addTrigger, unclear]);
        await expect(findStopToCancel('BTC')).rejects.toThrow(/cannot read the BTC stops/);
      }
    });

    it('throws instead of guessing when no live position side is readable', async () => {
      h.fetchOpenOrders.mockReset().mockResolvedValue([incomplete]);
      for (const positions of [[], [long]]) {
        account(positions, positions.length === 0);
        await expect(findStopToCancel('BTC')).rejects.toThrow(/no live position side/);
      }
    });

    it('with incompleteOnly never cancels a complete stop', async () => {
      account([long]);
      h.fetchOpenOrders.mockReset().mockResolvedValue([complete, incomplete]);
      expect(await findStopToCancel('BTC', { incompleteOnly: true })).toMatchObject({ stop: { oid: 90 }, remaining: 1 });
      h.fetchOpenOrders.mockReset().mockResolvedValue([complete]);
      expect(await findStopToCancel('BTC', { incompleteOnly: true })).toMatchObject({ stop: null });
    });

    it('reports no stop when the coin has no stop rows', async () => {
      h.fetchOpenOrders.mockReset().mockResolvedValue([{ ...incomplete, orderType: 'Limit' }]);
      await expect(findStopToCancel('BTC')).resolves.toEqual({ stop: null, remaining: 0 });
    });
  });

  it('ignores an incomplete row whose type rules out a stop', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([{ ...incomplete, orderType: 'Limit' }]);
    await expect(findOpenStops('BTC')).resolves.toEqual([]);
    await expect(findAllStops()).resolves.toEqual({ stops: {}, unreadableCoins: [] });
  });
});

describe('findAllStops coverage', () => {
  it('sums the same-side stops of a pyramided position and keeps the widest trigger, in any row order', async () => {
    const addStop = { ...restingStop, oid: 74, sz: 0.5, triggerPx: 1950 };
    for (const rows of [[restingStop, addStop], [addStop, restingStop]]) {
      h.fetchOpenOrders.mockReset().mockResolvedValue(rows);
      const { stops } = await findAllStops();
      expect(stops.ETH.covers).toEqual({ A: { coveredSz: 2, widestTriggerPx: 1900, isPositionTpsl: false } });
    }
  });

  it('counts a repeated row once, and a sized attached stop only for its size', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([restingStop, restingStop, { ...restingStop, oid: 75, sz: 0.2, isPositionTpsl: true }]);
    const { stops } = await findAllStops();
    expect(stops.ETH.covers.A).toEqual({ coveredSz: 1.7, widestTriggerPx: 1900, isPositionTpsl: false });
  });

  it('keeps an opposite-side stop in its own cover', async () => {
    h.fetchOpenOrders.mockReset().mockResolvedValue([{ ...restingStop, oid: 80, side: 'B', triggerPx: 2100 }, restingStop]);
    const { stops } = await findAllStops();
    expect(stops.ETH.covers).toEqual({
      B: { coveredSz: 1.5, widestTriggerPx: 2100, isPositionTpsl: false },
      A: { coveredSz: 1.5, widestTriggerPx: 1900, isPositionTpsl: false },
    });
  });
});
