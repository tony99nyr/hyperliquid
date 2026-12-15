/**
 * Tail lane entry gate (I/O). The fire path calls this for a LIVE open or add of a
 * `tail-campaign` ladder, in place of the house book-heat gate, BEFORE the claim. It reads
 * the other armed ladders and this ladder's open fire, then asks the pure
 * `tailEntrySkip`. It never trades. Its one write is the lane claim row of
 * `claimTailOpen`. Any failed read THROWS: the fire path turns a throw into a skip with
 * the rung still pending.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { HL_FILLS_PAGE_CAP, fetchAllFills, type HlPosition } from '@/lib/hyperliquid/hyperliquid-info-service';
import type { RestingStop } from '@/lib/trading/stop-order-service';
import { listLaddersWithRungs } from './ladder-crud-service';
import { outcomeFires } from './ladder-outcome-service';
import { rungWorstCaseLoss } from './ladder-risk-business-logic';
import { entryGateClosed, WATCH_CANDLE_MS, type LadderRung, type LadderSide, type LadderWithRungs } from './ladder-types';
import {
  TAIL_LANE, campaignOpenStopOf, campaignStartEquityOf, tailAddClaimKey, tailEntrySkip, tailLaneOf, tailOpenClaimKey, tailRealisedLossUsd,
  type TailEntry, type TailLane, type TailPosition,
} from './tail-lane-business-logic';

/** The operator's review of the $500 pause (production env, set by the operator only). */
export const tailPauseReviewed = (): boolean => process.env.TAIL_LANE_PAUSE_REVIEWED === 'true';

/** The limit price of a tail entry: no fill can be worse than this. */
export function tailEntryLimitPx(side: LadderSide, markPx: number): number {
  return side === 'long' ? markPx * (1 + TAIL_LANE.entrySlipFrac) : markPx * (1 - TAIL_LANE.entrySlipFrac);
}

/** A rung as the fire path sends it: risk-sized and stopped at `markPx`, and filled at the
 *  worst price its limit allows. */
export function tailEntryAtMark(rung: Pick<LadderRung, 'side' | 'riskUsd' | 'stopFrac' | 'stopPx'>, markPx: number): TailEntry {
  const stopFrac = rung.stopFrac ?? (rung.stopPx != null && rung.stopPx > 0 ? Math.abs(markPx - rung.stopPx) / markPx : null);
  if (rung.riskUsd == null || !(rung.riskUsd > 0) || stopFrac == null || !(stopFrac > 0) || !(markPx > 0)) {
    return { side: rung.side, entryPx: markPx, stopPx: null, sizeCoins: null };
  }
  return {
    // The exchange rounds the order price to 5 significant figures (at most 0.005% of
    // price), so the gate prices the fill 0.01% beyond the limit.
    side: rung.side, entryPx: tailEntryLimitPx(rung.side, markPx) * (rung.side === 'long' ? 1.0001 : 0.9999),
    sizeCoins: rung.riskUsd / (markPx * stopFrac),
    stopPx: rung.side === 'long' ? markPx * (1 - stopFrac) : markPx * (1 + stopFrac),
  };
}

const isEntry = (rung: LadderRung): boolean => rung.action === 'open' || rung.action === 'add';

export function toTailPositions(positions: HlPosition[], stops: Record<string, RestingStop>, mids: Record<string, number>): TailPosition[] {
  return positions.map((position) => {
    const coin = position.coin.toUpperCase();
    const cover = stops[coin]?.covers[position.side === 'long' ? 'A' : 'B'];
    const stoppedSz = !cover ? 0 : cover.isPositionTpsl ? position.size : Math.min(position.size, cover.coveredSz);
    // No fallback to the entry price: a held coin with no fresh mark would understate its
    // heat and its notional. The throw skips the entry.
    const markPx = mids[coin];
    if (position.size > 0 && !(Number.isFinite(markPx) && markPx > 0)) throw new Error(`no fresh mark for the held ${coin} position`);
    return {
      coin, side: position.side, markPx: markPx ?? 0,
      stoppedSz, stopPx: cover?.widestTriggerPx ?? null, unstoppedSz: position.size - stoppedSz,
    };
  });
}

/** The fills window starts this long before the open's fire row (clock difference). A
 *  fill of the coin from before the campaign can only add a loss, never hide one. */
const FILLS_MARGIN_MS = 5 * 60_000;

/** The campaign's realised losses since its open fired, or null when a fill row is
 *  incomplete or the fill of the open is absent. An uncached read of one page. THROWS when the fills do not read in full: a missed
 *  losing fill would widen the campaign loss cap. */
async function campaignRealisedLossUsd(address: string, coin: string, openFiredAt: number, now: number): Promise<number | null> {
  if (!Number.isFinite(openFiredAt) || !(openFiredAt <= now)) throw new Error('tail lane gate: the open fire has no time');
  const read = await fetchAllFills(address, { sinceMs: openFiredAt - FILLS_MARGIN_MS });
  // A read of a full page was paged, and the pager can drop fills that share the
  // millisecond of a page edge. Half a page is the limit, because the pager counts the
  // fills after it drops duplicate rows. A campaign has a few fills, never hundreds.
  if (read.fills.length >= HL_FILLS_PAGE_CAP / 2) throw new Error('tail lane gate: too many fills to read in one page');
  if (read.stale || read.truncated || read.error) throw new Error(`tail lane gate: the fills did not read in full (${read.error ?? 'truncated'})`);
  return tailRealisedLossUsd(read.fills, coin);
}

export async function tailLaneEntrySkip(args: {
  address: string; ladder: LadderWithRungs; rung: LadderRung; lane: TailLane; markPx: number; equityUsd: number;
  positions: HlPosition[]; stops: Record<string, RestingStop>; mids: Record<string, number>; now: number;
}): Promise<string | null> {
  const { ladder, rung, lane, markPx, now } = args;
  if (rung.action !== 'open' && rung.action !== 'add') throw new Error('tail lane gate: not an entry rung');

  // Pending entries that can still add heat: every other lane's armed live entries, and
  // this ladder's own. Another tail ladder cannot enter while this campaign is open (one
  // campaign at a time), so its rungs add no heat on top of this one.
  const armed = await listLaddersWithRungs('armed');
  const pendingEntries: TailEntry[] = [];
  // An armed tail ladder whose open fired can still fire its adds: on this ladder's
  // position they would break the two-add and the campaign-loss limits. The evidence is a
  // fired open rung OR a filled fire of it (the rung status write can fail after a fill).
  const otherTail = armed.filter((other) => other.mode === 'live' && other.id !== ladder.id && tailLaneOf(other.title));
  const otherFires = rung.action === 'open' ? await outcomeFires(otherTail.map((other) => other.id)) : [];
  const otherCampaignLadderId = otherTail.find((other) => other.rungs.some((item) => item.action === 'open'
    && (item.status === 'fired' || otherFires.some((fire) => fire.rungId === item.id && fire.status === 'filled'))))?.id ?? null;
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

  const entry = tailEntryAtMark(rung, markPx);
  let campaignStartEquityUsd: number | null = null;
  let openStopPx: number | null = null;
  let realisedLossUsd: number | null = null;
  let positionUpnlUsd: number | null = null;
  let houseAddRiskUsd: number | null = null;
  if (rung.action === 'add') {
    const openIds = new Set(ladder.rungs.filter((item) => item.action === 'open').map((item) => item.id));
    const fire = (await outcomeFires([ladder.id])).find((item) => openIds.has(item.rungId) && item.status === 'filled');
    campaignStartEquityUsd = campaignStartEquityOf(fire?.detail ?? null);
    openStopPx = campaignOpenStopOf(fire?.detail ?? null);
    if (fire) realisedLossUsd = await campaignRealisedLossUsd(args.address, rung.coin, fire.firedAt, now);
    const position = args.positions.find((item) => item.coin.toUpperCase() === rung.coin.toUpperCase());
    if (position && position.unrealizedPnlValid !== false && Number.isFinite(position.unrealizedPnl)) positionUpnlUsd = position.unrealizedPnl;
    // The same figure that fireOpenOrAdd gives to addRiskCoveredByProfit after the claim.
    houseAddRiskUsd = rungWorstCaseLoss({ side: rung.side, action: 'add', entryPx: markPx, sizeCoins: entry.sizeCoins, stopPx: entry.stopPx });
  }

  return tailEntrySkip({
    lane, action: rung.action, coin: rung.coin, rung: entry, equityUsd: args.equityUsd,
    positions: toTailPositions(args.positions, args.stops, args.mids), pendingEntries,
    firedAdds: ladder.rungs.filter((item) => item.action === 'add' && item.status === 'fired').length,
    campaignStartEquityUsd, openStopPx, campaignRealisedLossUsd: realisedLossUsd, otherCampaignLadderId, positionUpnlUsd, houseAddRiskUsd,
  });
}

/**
 * The lane claim: at most ONE tail open per completed-candle bucket, for the whole lane.
 * The position check of the gate is a read, so two overlapping ticks could both see a flat
 * account and open two campaigns. The claim is a unique `ladder_fires.dedupe_key`, the
 * same atomic insert as the rung claim.
 *
 * Two ticks can also sit in ADJACENT buckets (one started before a candle edge). So the
 * claimer INSERTS its own bucket first and THEN reads both neighbour buckets, and it
 * backs off when another ladder holds one. Each read follows its own insert, so of two
 * racing claimers at least one sees the other: both can back off, both can never go on.
 * A tick runs for at most 5 minutes, so two live ticks are never more than one bucket apart.
 *
 * The row is a marker, not an order: status `failed`, with a detail that says so.
 * Returns false when another tail open holds a claim. THROWS on a failed read or write.
 */
export async function claimTailOpen(ladderId: string, rungId: string, now: number): Promise<boolean> {
  const db = getServiceRoleClient();
  const bucket = Math.floor(now / WATCH_CANDLE_MS);
  const { data, error } = await db.from('ladder_fires')
    .upsert({ ladder_id: ladderId, rung_id: rungId, dedupe_key: tailOpenClaimKey(bucket), status: 'failed', detail: 'tail lane campaign claim (a marker, not an order)' },
      { onConflict: 'dedupe_key', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(`tail lane claim failed: ${error.message}`);
  if ((data ?? []).length === 0) return false;
  const { data: near, error: readError } = await db.from('ladder_fires').select('ladder_id')
    .in('dedupe_key', [tailOpenClaimKey(bucket - 1), tailOpenClaimKey(bucket + 1)]);
  if (readError || !near) throw new Error(`tail lane claim read failed: ${readError?.message ?? 'no rows'}`);
  return !near.some((row) => row.ladder_id !== ladderId);
}

/**
 * The add claim: at most ONE add of a campaign per completed-candle bucket (task p42). The
 * gate reads the position and the fills, so two overlapping ticks could each pass a
 * different add before either fill shows. The claim uses the same insert-then-read order
 * as `claimTailOpen`: the claimer inserts its own bucket, then reads both neighbour
 * buckets and backs off when ANOTHER rung of the campaign holds one. Of two racing
 * claimers at least one sees the other. The refused add stays pending, so it fires on a
 * later candle when the gate has read the fill of the first add.
 *
 * The row is a marker, not an order: status `failed`. Returns false when another add
 * holds a claim. THROWS on a failed read or write.
 */
export async function claimTailAdd(ladderId: string, rungId: string, now: number): Promise<boolean> {
  const db = getServiceRoleClient();
  const bucket = Math.floor(now / WATCH_CANDLE_MS);
  const { data, error } = await db.from('ladder_fires')
    .upsert({ ladder_id: ladderId, rung_id: rungId, dedupe_key: tailAddClaimKey(ladderId, bucket), status: 'failed', detail: 'tail lane add claim (a marker, not an order)' },
      { onConflict: 'dedupe_key', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(`tail add claim failed: ${error.message}`);
  if ((data ?? []).length === 0) return false;
  const { data: near, error: readError } = await db.from('ladder_fires').select('rung_id')
    .in('dedupe_key', [tailAddClaimKey(ladderId, bucket - 1), tailAddClaimKey(ladderId, bucket + 1)]);
  if (readError || !near) throw new Error(`tail add claim read failed: ${readError?.message ?? 'no rows'}`);
  return !near.some((row) => row.rung_id !== rungId);
}
