/**
 * The live structural trail read (I/O) for a `stop_move` rung with `moveTo: 'swing4h'`.
 * The fire path calls it BEFORE the claim. It reads the open's fire time, the completed
 * 4h bars and the resting stops, and asks the pure rule for the stop. It never places or
 * cancels an order. A failed read THROWS, and the fire path turns a throw into a skip with
 * the rung still pending: the resting stop stays where it is.
 */

import 'server-only';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import { findOpenStops } from '@/lib/trading/stop-order-service';
import { outcomeFires } from './ladder-outcome-service';
import { fullCoverStopPx, type StopRow } from './ladder-stop-cover-business-logic';
import { SWING_BAR_MS, swingTrailBars, swingTrailStop } from './ladder-swing-trail-business-logic';
import type { LadderRung, LadderSide, LadderWithRungs } from './ladder-types';

/** The resting stop rows on the side that closes a `side` position. THROWS when a row of
 *  the coin does not read (findOpenStops). */
export async function closingStopRows(coin: string, side: LadderSide): Promise<StopRow[]> {
  const orderSide = side === 'long' ? 'A' : 'B';
  return (await findOpenStops(coin))
    .filter((order) => order.side === orderSide && order.triggerPx != null && order.triggerPx > 0)
    .map((order) => ({ oid: order.oid, triggerPx: Number(order.triggerPx), sz: order.sz, isPositionTpsl: order.isPositionTpsl === true }));
}

export type SwingTrailRead = { stopPx: number; skip: null } | { stopPx: null; skip: string };

/**
 * The stop that the frozen rule `swing4h-v1` asks for now, or the reason it asks for no
 * move. The bars start after the fill of this ladder's own open, so a ladder with no
 * filled open never trails (it must not manage a position of another lane).
 */
export async function readSwingTrailStop(args: {
  ladder: LadderWithRungs; rung: LadderRung; coin: string; positionSz: number; markPx: number; now: number;
}): Promise<SwingTrailRead> {
  const { ladder, rung, coin, now } = args;
  const openIds = new Set(ladder.rungs.filter((item) => item.action === 'open' && item.coin.toUpperCase() === coin).map((item) => item.id));
  const openFire = (await outcomeFires([ladder.id])).find((fire) => openIds.has(fire.rungId) && fire.status === 'filled');
  if (!openFire) return { stopPx: null, skip: 'swing-trail: this ladder has no filled open' };

  const firstT = Math.ceil(openFire.firedAt / SWING_BAR_MS) * SWING_BAR_MS;
  const candles = await fetchCandles(coin, '4h', firstT - SWING_BAR_MS, now);
  if (candles.stale || candles.error) return { stopPx: null, skip: `swing-trail: the 4h candles did not read (${candles.error ?? 'stale'})` };
  const read = swingTrailBars(candles.candles, openFire.firedAt, now);
  if (read.skip != null) return { stopPx: null, skip: read.skip };

  // The stop to beat is the price at which the rows cover the whole position. With part
  // of the position uncovered there is no such price, and any confirmed swing is a move.
  const cover = fullCoverStopPx(rung.side, await closingStopRows(coin, rung.side), args.positionSz);
  const stopPx = swingTrailStop(rung.side, cover, read.bars);
  if (stopPx == null) return { stopPx: null, skip: 'swing-trail: no confirmed 4h swing beyond the resting stop' };
  const protective = rung.side === 'long' ? stopPx < args.markPx : stopPx > args.markPx;
  if (!protective) return { stopPx: null, skip: 'swing-trail: the swing is at or through the mark' };
  return { stopPx, skip: null };
}
