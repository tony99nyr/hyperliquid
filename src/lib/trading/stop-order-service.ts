/**
 * Protective-stop I/O seam — place / cancel / find a reduce-only STOP-LOSS trigger
 * order on HL (rests on the exchange; fires even if our infra is offline). Mode-
 * branched: LIVE signs + submits; PAPER is a no-op (the cockpit's paper book has no
 * resting HL orders). Live-signing I/O is isolated in hyperliquid-exchange-service.
 *
 * A "stop" = a reduce-only trigger order with a Stop order type. reduce-only → it can
 * only CLOSE, never increase exposure. The op never touches a key here.
 */

import 'server-only';
import { getTradingMode } from '@/lib/env/mode';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { validateEnv } from '@/lib/env/env';
import { fetchClearinghouseState, fetchOpenOrders, fetchPerpMeta, type HlOpenOrder } from '@/lib/hyperliquid/hyperliquid-info-service';
import { submitStopOrder, submitBracket, submitCancel } from '@/lib/hyperliquid/hyperliquid-exchange-service';
import { formatHlPrice, formatHlSize } from '@/lib/hyperliquid/hyperliquid-order-business-logic';

/** A reduce-only Stop trigger order (vs a take-profit or a plain limit). */
function isStopOrder(o: HlOpenOrder): boolean {
  return o.isTrigger && o.reduceOnly && /stop/i.test(o.orderType);
}

/**
 * A row that makes its coin's stops unreadable: a row that the strict matcher above
 * cannot class (a stop-typed row without its trigger or reduce-only flag, or a row with
 * no order type that has, or may have, both flags), or a stop without a buy/sell side or
 * a positive trigger. Never report such a coin as unprotected.
 */
function isUnreadableStopRow(o: HlOpenOrder): boolean {
  const mayBeTriggerReduceOnly = o.flagsMissing === true || (o.isTrigger && o.reduceOnly);
  if (o.orderType.trim() === '' ? mayBeTriggerReduceOnly : o.flagsMissing === true && /stop/i.test(o.orderType)) return true;
  return isStopOrder(o) && ((o.side !== 'A' && o.side !== 'B') || !(o.triggerPx != null && o.triggerPx > 0));
}

/** Every resting protective stop for `coin`. Reads the live account orders. Throws
 *  when a row for the coin is incomplete (isUnreadableStopRow). */
export async function findOpenStops(coin: string): Promise<HlOpenOrder[]> {
  const mine = await readCoinOrders(coin);
  if (mine.some(isUnreadableStopRow)) throw new Error(`cannot read the ${coin.trim().toUpperCase()} stops: HL returned an incomplete order row (a missing trigger or reduce-only flag, side or trigger price)`);
  return mine.filter(isStopOrder);
}

async function readCoinOrders(coin: string): Promise<HlOpenOrder[]> {
  const address = getHlAccountAddress();
  if (!address) return [];
  const orders = await fetchOpenOrders(address, validateEnv().HL_NETWORK);
  const c = coin.trim().toUpperCase();
  return orders.filter((o) => o.coin === c);
}

export async function findOpenStop(coin: string): Promise<HlOpenOrder | null> {
  return (await findOpenStops(coin))[0] ?? null;
}

/**
 * The stop that an operator cancel acts on, and the count of the other stop or trigger
 * rows of the coin. Unlike findOpenStops, an incomplete row does not throw when the
 * cancel can still pick the stop. A complete stop comes first. Else the cancel takes an
 * incomplete stop-typed row on the order side that closes the live HL position: on the
 * other side it can be a ladder add trigger. Throws when no live position side tells
 * them apart, or when only a row with no order type rests. With `incompleteOnly` (the
 * cockpit cannot read the stops and the operator clears the unreadable row), a complete
 * stop is never chosen: it can be the one valid stop.
 */
export async function findStopToCancel(coin: string, opts: { incompleteOnly?: boolean } = {}): Promise<{ stop: HlOpenOrder | null; remaining: number }> {
  const c = coin.trim().toUpperCase();
  const rows = (await readCoinOrders(c)).filter((o) => isStopOrder(o) || isUnreadableStopRow(o));
  const remaining = new Set(rows.map((o) => o.oid)).size - 1;
  const complete = rows.find((o) => isStopOrder(o) && !isUnreadableStopRow(o));
  if (complete && !opts.incompleteOnly) return { stop: complete, remaining };
  if (!rows.some(isUnreadableStopRow)) return { stop: null, remaining: 0 };
  // fetchClearinghouseState reads mainnet only, so another network has no position side.
  const address = validateEnv().HL_NETWORK === 'mainnet' ? getHlAccountAddress() : null;
  const account = address ? await fetchClearinghouseState(address, { uncached: true }) : null;
  const position = account && !account.stale && !account.error && account.positionsListed === true
    ? account.positions.find((p) => p.coin.toUpperCase() === c && p.size > 0) : undefined;
  // Only a stop-typed row: a row with no order type can be a take-profit.
  const stop = position ? rows.find((o) => isUnreadableStopRow(o) && /stop/i.test(o.orderType) && o.side === (position.side === 'long' ? 'A' : 'B')) : undefined;
  if (!stop) throw new Error(position
    ? `cannot read the ${c} stops: no incomplete stop row rests on the side that closes the ${position.side}`
    : `cannot read the ${c} stops: HL returned an incomplete order row, and no live position side tells a stop from an add trigger`);
  return { stop, remaining };
}

/** The resting stops of one coin on one order side, taken together. */
export interface StopCover {
  /** The summed size. A ladder add places its own stop, so one position can rest
   *  several partial stops. */
  coveredSz: number;
  /** The trigger farthest from the market (the lowest sell stop, the highest buy
   *  stop): the price at which the whole cover has fired. */
  widestTriggerPx: number;
  /** A position-attached stop with size 0 (it closes the whole position) is among
   *  the rows. */
  isPositionTpsl: boolean;
}

/** A resting protective stop, trimmed to what the UI and review-ladder need. */
export interface RestingStop {
  oid: number;
  triggerPx: number | null;
  sz: number;
  /** Every stop row of the coin, by order side: 'A' sells (protects a long), 'B' buys
   *  (protects a short). */
  covers: Partial<Record<'A' | 'B', StopCover>>;
}

/**
 * ALL resting reduce-only protective stops, keyed by coin — in ONE HL call (so the
 * positions panel can flag every coin's protection without N per-row fetches). Empty
 * when no account address (paper has no resting exchange stops). oid, triggerPx and sz
 * come from the first stop row of the coin; `covers` takes in every row, since ladder
 * adds can rest more than one stop.
 * `unreadableCoins` lists each coin with an incomplete row (isUnreadableStopRow). Such a
 * coin has no entry in `stops`, and a caller must not read that as "no stop".
 */
export async function findAllStops(): Promise<{ stops: Record<string, RestingStop>; unreadableCoins: string[] }> {
  const address = getHlAccountAddress();
  if (!address) return { stops: {}, unreadableCoins: [] };
  const orders = await fetchOpenOrders(address, validateEnv().HL_NETWORK);
  const unreadable = new Set(orders.filter(isUnreadableStopRow).map((o) => o.coin));
  const stops: Record<string, RestingStop> = {};
  const seen = new Set<string>();
  for (const o of orders) {
    if (unreadable.has(o.coin) || !isStopOrder(o) || o.triggerPx == null || (o.side !== 'A' && o.side !== 'B')) continue;
    if (seen.has(`${o.coin}:${o.oid}`)) continue; // a repeated row must not count twice
    seen.add(`${o.coin}:${o.oid}`);
    const stop = (stops[o.coin] ??= { oid: o.oid, triggerPx: o.triggerPx, sz: o.sz, covers: {} });
    const prior = stop.covers[o.side];
    const widest = !prior ? o.triggerPx : o.side === 'A' ? Math.min(prior.widestTriggerPx, o.triggerPx) : Math.max(prior.widestTriggerPx, o.triggerPx);
    stop.covers[o.side] = {
      coveredSz: (prior?.coveredSz ?? 0) + o.sz,
      widestTriggerPx: widest,
      // Only a size-0 attached row closes the whole position; a sized one covers its size.
      isPositionTpsl: (prior?.isPositionTpsl ?? false) || (o.isPositionTpsl === true && o.sz === 0),
    };
  }
  return { stops, unreadableCoins: [...unreadable] };
}

/**
 * Place a reduce-only stop-market for `coin` at `triggerPx`, `size`, sized to the
 * position. `side` is the POSITION side; the stop order is the opposite (a long's
 * stop SELLS). LIVE only; PAPER no-op. Throws on HL rejection (fail-closed).
 */
export async function placeStopOnHl(coin: string, triggerPx: number, size: number, side: 'long' | 'short'): Promise<{ pushed: boolean; oid: number | null }> {
  if (getTradingMode() !== 'live') return { pushed: false, oid: null };
  const { oid } = await submitStopOrder(coin, triggerPx, size, side === 'short'); // short stop BUYS, long stop SELLS
  return { pushed: true, oid };
}

/** Cancel a resting order by (coin, oid). LIVE only; PAPER no-op. */
export async function cancelStopOnHl(coin: string, oid: number): Promise<{ pushed: boolean }> {
  if (getTradingMode() !== 'live') return { pushed: false };
  await submitCancel(coin, oid);
  return { pushed: true };
}

// ─── Take-profit: the profit-side sibling of the protective stop ───────────────
// Same reduce-only trigger mechanism, fires on a FAVOURABLE move ('tp'). Distinct
// HL orderType ("Take Profit Market") so it never collides with the stop matcher.

/** A reduce-only Take-Profit trigger order. */
function isTpOrder(o: HlOpenOrder): boolean {
  return o.isTrigger && o.reduceOnly && /take[\s-]?profit/i.test(o.orderType);
}

/** The resting take-profit for `coin`, or null. Reads the live account orders. */
export async function findOpenTp(coin: string): Promise<HlOpenOrder | null> {
  const address = getHlAccountAddress();
  if (!address) return null;
  const orders = await fetchOpenOrders(address, validateEnv().HL_NETWORK);
  const c = coin.trim().toUpperCase();
  return orders.find((o) => o.coin === c && isTpOrder(o)) ?? null;
}

/**
 * Every resting order for `coin` whose type is a take-profit, whatever its flags. The
 * strict matcher above skips a row with an unreadable reduce-only flag; a caller that
 * must not place a second take-profit counts such a row as occupied.
 */
export async function findTakeProfitTypedOrders(coin: string): Promise<HlOpenOrder[]> {
  const address = getHlAccountAddress();
  if (!address) throw new Error('cannot read take-profit orders: no HL account address');
  const orders = await fetchOpenOrders(address, validateEnv().HL_NETWORK);
  const c = coin.trim().toUpperCase();
  return orders.filter((o) => o.coin === c && /take[\s-]?profit/i.test(o.orderType));
}

/**
 * Place a reduce-only TAKE-PROFIT for `coin` — same order side as a stop (opposite
 * the position: a long's TP SELLS) but fires on the PROFIT side. LIVE only; PAPER
 * no-op. Throws on HL rejection (fail-closed).
 */
export async function placeTpOnHl(coin: string, triggerPx: number, size: number, side: 'long' | 'short'): Promise<{ pushed: boolean; oid: number | null }> {
  if (getTradingMode() !== 'live') return { pushed: false, oid: null };
  const { oid } = await submitStopOrder(coin, triggerPx, size, side === 'short', 'tp');
  return { pushed: true, oid };
}

/** Cancel a resting take-profit by (coin, oid) — same mechanism as a stop cancel. */
export const cancelTpOnHl = cancelStopOnHl;

/**
 * Place a native OCO BRACKET (stop + take-profit, mutually-cancelling) on the position
 * in ONE action. `side` is the POSITION side; both legs are the opposite (they close).
 * LIVE only; PAPER no-op. Throws if either leg is rejected (fail-closed). The two
 * orders auto-cancel each other on fill and both auto-cancel when the position closes —
 * no orphan reduce-only order on a flat position.
 */
export async function placeBracketOnHl(coin: string, stopPx: number, tpPx: number, size: number, side: 'long' | 'short'): Promise<{ pushed: boolean; stopOid: number | null; tpOid: number | null }> {
  if (getTradingMode() !== 'live') return { pushed: false, stopOid: null, tpOid: null };
  if (!getHlAccountAddress()) throw new Error('cannot verify bracket stop: no HL account address');
  // These reads look only for this bracket's own new stop, so an incomplete row of
  // another order must not throw here: a throw would flatten a fresh ladder fill.
  const ownStops = async () => (await readCoinOrders(coin)).filter(isStopOrder);
  const priorOids = new Set((await ownStops()).map((stop) => stop.oid));
  const universe = await fetchPerpMeta(validateEnv().HL_NETWORK);
  const asset = universe.find((item) => item.name.toUpperCase() === coin.trim().toUpperCase());
  if (!asset) throw new Error(`cannot verify bracket stop: unknown asset ${coin}`);
  const { stopOid, tpOid } = await submitBracket(coin, stopPx, tpPx, size, side === 'short'); // long bracket SELLS, short BUYS
  const expectedPx = Number(formatHlPrice(stopPx, asset.szDecimals));
  const expectedSize = Number(formatHlSize(size, asset.szDecimals));
  const expectedSide = side === 'long' ? 'A' : 'B';
  let confirmedStopOid = stopOid;
  for (let attempt = 0; confirmedStopOid == null && attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 250));
    confirmedStopOid = (await ownStops()).find((stop) =>
      !priorOids.has(stop.oid) && stop.side === expectedSide && stop.triggerPx === expectedPx &&
      (stop.sz === expectedSize || (stop.sz === 0 && stop.isPositionTpsl === true)),
    )?.oid ?? null;
  }
  return { pushed: true, stopOid: confirmedStopOid, tpOid };
}
