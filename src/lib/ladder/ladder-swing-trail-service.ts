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
import { HL_FILLS_PAGE_CAP, fetchAllFills } from '@/lib/hyperliquid/hyperliquid-info-service';
import { findOpenStops } from '@/lib/trading/stop-order-service';
import { outcomeFires } from './ladder-outcome-service';
import { fullCoverStopPx, type StopRow } from './ladder-stop-cover-business-logic';
import { SWING_BAR_MS, heldPositionOpenedAtMs, swingTrailBars, swingTrailStop } from './ladder-swing-trail-business-logic';
import type { LadderRung, LadderSide, LadderWithRungs } from './ladder-types';

/** The resting stop rows on the side that closes a `side` position. THROWS when a row of
 *  the coin does not read (findOpenStops). */
export async function closingStopRows(coin: string, side: LadderSide): Promise<StopRow[]> {
  const orderSide = side === 'long' ? 'A' : 'B';
  return (await findOpenStops(coin))
    .filter((order) => order.side === orderSide && order.triggerPx != null && order.triggerPx > 0)
    .map((order) => ({ oid: order.oid, triggerPx: Number(order.triggerPx), sz: order.sz, isPositionTpsl: order.isPositionTpsl === true }));
}

/** `ended`: the held position is not the one this ladder opened. The rung must end. */
export type SwingTrailRead = { stopPx: number; skip: null } | { stopPx: null; skip: string; ended?: true };

/** The fill of an open follows its claim by seconds. The first 4h bar must open after the
 *  fill, so the bars start this long after the claim time. */
const FILL_SETTLE_MS = 2 * 60_000;
/** Clock difference between the fire row and the exchange fills, both ways. */
const FILLS_MARGIN_MS = 5 * 60_000;
/** HL publishes a closed 4h bar within seconds. A bar still missing this long after the
 *  4h close is a feed fault, and a fault pages the operator. */
const FEED_SETTLE_MS = 10 * 60_000;

/** True when the position held now was opened by this ladder's open (and not later, by
 *  another lane, after this ladder's campaign ended). THROWS when the fills do not read in
 *  full: a missed fill could hide the end of the campaign. */
async function heldSinceOpen(coin: string, openFiredAt: number): Promise<boolean> {
  const address = getHlAccountAddress();
  if (!address) throw new Error('swing-trail: no account address');
  const read = await fetchAllFills(address, { sinceMs: openFiredAt - FILLS_MARGIN_MS });
  if (read.stale || read.truncated || read.error || read.fills.length >= HL_FILLS_PAGE_CAP / 2) {
    throw new Error(`swing-trail: the fills did not read in full (${read.error ?? 'truncated'})`);
  }
  // A held position has the fill of its open in this window at least: none is a failed read.
  if (!read.fills.some((fill) => fill.coin.toUpperCase() === coin)) throw new Error('swing-trail: the fills hold no fill of the coin');
  const openedAt = heldPositionOpenedAtMs(read.fills, coin);
  if (openedAt === 'unreadable') throw new Error('swing-trail: a fill has no start position');
  return openedAt == null || openedAt <= openFiredAt + FILLS_MARGIN_MS;
}

/**
 * The stop that the frozen rule `swing4h-v1` asks for now, or the reason it asks for no
 * move. The bars start after the fill of this ladder's own open, so a ladder with no
 * filled open never trails (it must not manage a position of another lane). Before a
 * move, the fills must show that the held position is the one that open started.
 * THROWS on a failed read and on a feed fault (the fire path skips and pages).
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

  const entryAtMs = openFire.firedAt + FILL_SETTLE_MS;
  const firstT = Math.ceil(entryAtMs / SWING_BAR_MS) * SWING_BAR_MS;
  const candles = await fetchCandles(coin, '4h', firstT - SWING_BAR_MS, now);
  if (candles.stale || candles.error) throw new Error(`swing-trail: the 4h candles did not read (${candles.error ?? 'stale'})`);
  const read = swingTrailBars(candles.candles, entryAtMs, now);
  if (read.skip != null) {
    if (read.fault && now % SWING_BAR_MS > FEED_SETTLE_MS) throw new Error(read.skip);
    return { stopPx: null, skip: read.skip };
  }

  // The stop to beat is the price at which the rows cover the whole position. With part
  // of the position uncovered there is no such price, and any confirmed swing is a move.
  const cover = fullCoverStopPx(rung.side, await closingStopRows(coin, rung.side), args.positionSz);
  const stopPx = swingTrailStop(rung.side, cover, read.bars);
  if (stopPx == null) return { stopPx: null, skip: 'swing-trail: no confirmed 4h swing beyond the resting stop' };
  const protective = rung.side === 'long' ? stopPx < args.markPx : stopPx > args.markPx;
  if (!protective) return { stopPx: null, skip: 'swing-trail: the swing is at or through the mark' };
  if (!(await heldSinceOpen(coin, openFire.firedAt))) {
    return { stopPx: null, skip: 'swing-trail: the held position is not the one this ladder opened (its campaign ended)', ended: true };
  }
  return { stopPx, skip: null };
}
