/**
 * The live structural trail read (I/O) for a `stop_move` rung with `moveTo: 'swing4h'`.
 * The fire path calls it BEFORE the claim. It reads the open's fire time, the completed
 * 4h bars and the resting stops, and asks the pure rule for the stop. It never places or
 * cancels an order. A failed read or a feed fault THROWS, and the fire path turns a throw
 * into a skip with the rung still pending and one page per 30 min: the resting stop stays
 * where it is.
 */

import 'server-only';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import { fetchAllFills } from '@/lib/hyperliquid/hyperliquid-info-service';
import { findOpenStops } from '@/lib/trading/stop-order-service';
import { outcomeFires } from './ladder-outcome-service';
import { fullCoverStopPx, type StopRow } from './ladder-stop-cover-business-logic';
import { SWING_BAR_MS, heldPositionOpenedAtMs, swingTrailBars, swingTrailStop } from './ladder-swing-trail-business-logic';
import type { LadderRung, LadderSide, LadderWithRungs } from './ladder-types';

/** The resting stop rows on the side that closes a `side` position, one per order. THROWS
 *  when a row of the coin does not read (findOpenStops), or when two rows of one order
 *  disagree: a wrong trigger could cancel a tighter stop. */
export async function closingStopRows(coin: string, side: LadderSide): Promise<StopRow[]> {
  const orderSide = side === 'long' ? 'A' : 'B';
  const byOid = new Map<number, StopRow>();
  for (const order of await findOpenStops(coin)) {
    if (order.side !== orderSide || order.triggerPx == null || !(order.triggerPx > 0)) continue;
    const row = { oid: order.oid, triggerPx: Number(order.triggerPx), sz: order.sz, isPositionTpsl: order.isPositionTpsl === true };
    const seen = byOid.get(row.oid);
    if (seen && (seen.triggerPx !== row.triggerPx || seen.sz !== row.sz)) throw new Error(`cannot read the ${coin} stops: two rows of order ${row.oid} disagree`);
    byOid.set(row.oid, row);
  }
  return [...byOid.values()];
}

/** `ended`: the held position is not the one this ladder opened. The rung must end. */
export type SwingTrailRead = { stopPx: number; skip: null } | { stopPx: null; skip: string; ended?: true };

/** The fill of an open follows its claim by seconds. This is the most that the two times
 *  may differ (the order round trip and the clock difference), both ways. */
const FILLS_MARGIN_MS = 3 * 60_000;
/** HL publishes a closed 4h bar within seconds. A bar still missing this long after the
 *  4h close is a feed fault, and a fault pages the operator. */
const FEED_SETTLE_MS = 10 * 60_000;

/**
 * The time of the exchange fill that opened the held position, when that fill is this
 * ladder's open (it sits within the margin of the open's claim). Null when the held
 * position is another one: it is older than the open, or a later position that another
 * lane opened after this ladder's campaign ended. THROWS when the fills do not read in
 * full: a missed fill could hide the end of the campaign.
 */
async function ownOpenFillAtMs(coin: string, openFiredAt: number): Promise<number | null> {
  const address = getHlAccountAddress();
  if (!address) throw new Error('swing-trail: no account address');
  const read = await fetchAllFills(address, { sinceMs: openFiredAt - FILLS_MARGIN_MS });
  if (read.stale || read.truncated || read.error) throw new Error(`swing-trail: the fills did not read in full (${read.error ?? 'truncated'})`);
  const own = read.fills.filter((fill) => fill.coin.toUpperCase() === coin);
  // A held position has a fill in this window at least (its open, or a later one): none is a failed read.
  if (own.length === 0) throw new Error('swing-trail: the fills hold no fill of the coin');
  const openedAt = heldPositionOpenedAtMs(own, coin);
  if (openedAt === 'unreadable') throw new Error('swing-trail: a fill has no start position');
  return openedAt != null && Math.abs(openedAt - openFiredAt) <= FILLS_MARGIN_MS ? openedAt : null;
}

/**
 * The stop that the frozen rule `swing4h-v1` asks for now, or the reason it asks for no
 * move. A ladder with no filled open never trails (it must not manage a position of
 * another lane). The read has two passes. The first counts the bars from the earliest
 * time the open can have filled (its claim time less the margin): it needs no fills read,
 * and an earlier start can only add a swing. When it finds a move, the second pass reads the account fills, proves
 * that the held position is the one that open started, and counts the bars again from the
 * real fill time. THROWS on a failed read and on a feed fault (the fire path skips and pages).
 */
export async function readSwingTrailStop(args: {
  ladder: LadderWithRungs; rung: LadderRung; coin: string; positionSz: number; markPx: number; now: number;
}): Promise<SwingTrailRead> {
  const { ladder, rung, coin, now } = args;
  // The newest fill of an open of this coin and side. A fire row that stayed `claimed`
  // counts when its rung is `fired`: the outcome write can fail after a fill.
  const opens = new Map(ladder.rungs.filter((item) => item.action === 'open' && item.side === rung.side && item.coin.toUpperCase() === coin).map((item) => [item.id, item]));
  const openFire = (await outcomeFires([ladder.id]))
    .filter((fire) => opens.has(fire.rungId) && (fire.status === 'filled' || (fire.status === 'claimed' && opens.get(fire.rungId)?.status === 'fired')))
    .sort((a, b) => b.firedAt - a.firedAt)[0];
  if (!openFire) return { stopPx: null, skip: 'swing-trail: this ladder has no filled open' };

  const candles = await fetchCandles(coin, '4h', Math.floor((openFire.firedAt - FILLS_MARGIN_MS) / SWING_BAR_MS) * SWING_BAR_MS, now);
  if (candles.stale || candles.error) throw new Error(`swing-trail: the 4h candles did not read (${candles.error ?? 'stale'})`);
  // The stop to beat is the price at which the rows cover the whole position. With part
  // of the position uncovered there is no such price, and any confirmed swing is a move.
  const cover = fullCoverStopPx(rung.side, await closingStopRows(coin, rung.side), args.positionSz);
  const stopFrom = (entryAtMs: number): SwingTrailRead => {
    const read = swingTrailBars(candles.candles, entryAtMs, now);
    if (read.skip != null) {
      if (read.fault && now % SWING_BAR_MS > FEED_SETTLE_MS) throw new Error(read.skip);
      return { stopPx: null, skip: read.skip };
    }
    const stopPx = swingTrailStop(rung.side, cover, read.bars);
    if (stopPx == null) return { stopPx: null, skip: 'swing-trail: no confirmed 4h swing beyond the resting stop' };
    const protective = rung.side === 'long' ? stopPx < args.markPx : stopPx > args.markPx;
    return protective ? { stopPx, skip: null } : { stopPx: null, skip: 'swing-trail: the swing is at or through the mark' };
  };

  // The fill can carry a time up to the margin before the claim (clock difference).
  const first = stopFrom(openFire.firedAt - FILLS_MARGIN_MS);
  if (first.stopPx == null) return first;
  const fillAtMs = await ownOpenFillAtMs(coin, openFire.firedAt);
  if (fillAtMs == null) return { stopPx: null, skip: 'swing-trail: the held position is not the one this ladder opened (its campaign ended)', ended: true };
  return stopFrom(fillAtMs);
}
