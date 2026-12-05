/**
 * Tail lane entry gate (I/O). The fire path calls this for a LIVE open or add of a
 * `tail-campaign` ladder, in place of the house book-heat gate, BEFORE the claim. It reads
 * the other armed ladders and this ladder's open fire, then asks the pure
 * `tailEntrySkip`. It never trades and never writes. Any failed read THROWS: the fire path
 * turns a throw into a skip with the rung still pending.
 */

import 'server-only';
import type { HlPosition } from '@/lib/hyperliquid/hyperliquid-info-service';
import type { RestingStop } from '@/lib/trading/stop-order-service';
import { listLaddersWithRungs } from './ladder-crud-service';
import { outcomeFires } from './ladder-outcome-service';
import { entryGateClosed, type LadderRung, type LadderWithRungs } from './ladder-types';
import {
  campaignStartEquityOf, tailEntrySkip, tailLaneOf,
  type TailEntry, type TailLane, type TailPosition,
} from './tail-lane-business-logic';

/** The operator's review of the $500 pause (production env, set by the operator only). */
export const tailPauseReviewed = (): boolean => process.env.TAIL_LANE_PAUSE_REVIEWED === 'true';

/** A rung as the fire path sizes it: risk-sized and stopped at `markPx`. */
export function tailEntryAtMark(rung: Pick<LadderRung, 'side' | 'riskUsd' | 'stopFrac' | 'stopPx'>, markPx: number): TailEntry {
  const stopFrac = rung.stopFrac ?? (rung.stopPx != null && rung.stopPx > 0 ? Math.abs(markPx - rung.stopPx) / markPx : null);
  if (rung.riskUsd == null || !(rung.riskUsd > 0) || stopFrac == null || !(stopFrac > 0) || !(markPx > 0)) {
    return { side: rung.side, entryPx: markPx, stopPx: null, sizeCoins: null };
  }
  return {
    side: rung.side, entryPx: markPx, sizeCoins: rung.riskUsd / (markPx * stopFrac),
    stopPx: rung.side === 'long' ? markPx * (1 - stopFrac) : markPx * (1 + stopFrac),
  };
}

const isEntry = (rung: LadderRung): boolean => rung.action === 'open' || rung.action === 'add';

export function toTailPositions(positions: HlPosition[], stops: Record<string, RestingStop>, mids: Record<string, number>): TailPosition[] {
  return positions.map((position) => {
    const coin = position.coin.toUpperCase();
    const cover = stops[coin]?.covers[position.side === 'long' ? 'A' : 'B'];
    const stoppedSz = !cover ? 0 : cover.isPositionTpsl ? position.size : Math.min(position.size, cover.coveredSz);
    return {
      coin, side: position.side, markPx: mids[coin] ?? position.entryPx ?? 0,
      stoppedSz, stopPx: cover?.widestTriggerPx ?? null, unstoppedSz: position.size - stoppedSz,
    };
  });
}

export async function tailLaneEntrySkip(args: {
  ladder: LadderWithRungs; rung: LadderRung; lane: TailLane; markPx: number; equityUsd: number;
  positions: HlPosition[]; stops: Record<string, RestingStop>; mids: Record<string, number>; now: number;
}): Promise<string | null> {
  const { ladder, rung, lane, markPx, now } = args;
  if (rung.action !== 'open' && rung.action !== 'add') throw new Error('tail lane gate: not an entry rung');

  // Pending entries that can still add heat: every other lane's armed live entries, and
  // this ladder's own. Another tail ladder cannot enter while this campaign is open (one
  // campaign at a time), so its rungs add no heat on top of this one.
  const armed = await listLaddersWithRungs('armed');
  const pendingEntries: TailEntry[] = [];
  for (const other of armed) {
    if (other.mode !== 'live') continue;
    if (other.id !== ladder.id && tailLaneOf(other.title)) continue;
    for (const pending of other.id === ladder.id ? ladder.rungs : other.rungs) {
      if (pending.id === rung.id || !isEntry(pending) || pending.status !== 'pending' || entryGateClosed(pending, now)) continue;
      const priceTrigger = pending.triggerKind === 'price_above' || pending.triggerKind === 'price_below';
      const at = priceTrigger && pending.triggerPx != null && pending.triggerPx > 0 ? pending.triggerPx : args.mids[pending.coin.toUpperCase()];
      pendingEntries.push(tailEntryAtMark(pending, at ?? 0));
    }
  }

  let campaignStartEquityUsd: number | null = null;
  if (rung.action === 'add') {
    const openIds = new Set(ladder.rungs.filter((item) => item.action === 'open').map((item) => item.id));
    const fire = (await outcomeFires([ladder.id])).find((item) => openIds.has(item.rungId) && item.status === 'filled');
    campaignStartEquityUsd = campaignStartEquityOf(fire?.detail ?? null);
  }

  return tailEntrySkip({
    lane, action: rung.action, coin: rung.coin, rung: tailEntryAtMark(rung, markPx), equityUsd: args.equityUsd,
    positions: toTailPositions(args.positions, args.stops, args.mids), pendingEntries,
    firedAdds: ladder.rungs.filter((item) => item.action === 'add' && item.status === 'fired').length,
    campaignStartEquityUsd,
  });
}
