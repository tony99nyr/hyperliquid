/**
 * Desk review, tail lane section (I/O, read-only). It reads the decision ledger, live
 * equity, the resting stops and 15m candles, and returns the desk lines. Every read is
 * fail-soft: an unreadable input prints UNAVAILABLE, never a silent zero. It never
 * arms, trades or writes.
 */

import 'server-only';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import type { HlPosition } from '@/lib/hyperliquid/hyperliquid-info-service';
import { outcomeFires } from '@/lib/ladder/ladder-outcome-service';
import { TAIL_LANE, TAIL_SETUP_TYPE, campaignStartEquityOf, tailLaneOf, tailPositionHeatUsd } from '@/lib/ladder/tail-lane-business-logic';
import { toTailPositions } from '@/lib/ladder/tail-lane-gate-service';
import { computeLiveEquity } from '@/lib/risk/circuit-breaker-service';
import { findAllStops } from '@/lib/trading/stop-order-service';
import { laneReport } from './decision-ledger-business-logic';
import { listLedgerRows } from './decision-ledger-service';
import {
  TAIL_EVENT_LOOKBACK_MS, tailEventCandidate, tailLadderLines, tailLedgerLine, tailLimitsLine,
  type TailCampaignState, type TailLadderView,
} from './desk-review-tail-business-logic';
import { ECONOMIC_EVENTS } from './economic-events';

const QUARTER_MS = 15 * 60_000;

/** The close of the 15m candle that ends at `printMs`, or null when it does not read. */
async function referencePx(coin: string, printMs: number): Promise<number | null> {
  const res = await fetchCandles(coin, '15m', printMs - QUARTER_MS, printMs).catch(() => null);
  if (!res || res.stale || res.error) return null;
  const candle = res.candles.find((item) => item.timestamp === printMs - QUARTER_MS);
  return candle && candle.close > 0 ? candle.close : null;
}

/** Heat of each live tail-coin position, from the lane's own cost model. */
async function campaignStates(positions: HlPosition[], mids: Record<string, number>): Promise<TailCampaignState[]> {
  const held = positions.filter((position) => position.size > 0 && TAIL_LANE.coins.includes(position.coin.toUpperCase()));
  if (held.length === 0) return [];
  const read = await findAllStops().catch(() => null);
  return held.map((position) => {
    const coin = position.coin.toUpperCase();
    const upnlUsd = position.unrealizedPnlValid !== false && Number.isFinite(position.unrealizedPnl) ? position.unrealizedPnl : null;
    let heatUsd: number | null = null;
    try {
      if (read && !read.unreadableCoins.map((item) => item.toUpperCase()).includes(coin)) heatUsd = tailPositionHeatUsd(toTailPositions([position], read.stops, mids)[0]);
      if (!Number.isFinite(heatUsd)) heatUsd = null;
    } catch { /* no fresh mark: the heat stays unavailable */ }
    return { coin, side: position.side, upnlUsd, heatUsd };
  });
}

export interface TailLadderInput {
  id: string; title: string; status: 'armed' | 'draft'; mode: string;
  rungs: ReadonlyArray<{ id: string; action: string; status: string }>;
}

/** Adds the fire evidence of each tail ladder: a filled open, and its recorded start equity. THROWS when the fires do not read. */
async function tailLadderViews(ladders: TailLadderInput[]): Promise<TailLadderView[]> {
  const tail = ladders.filter((ladder) => tailLaneOf(ladder.title));
  const fires = await outcomeFires(tail.map((ladder) => ladder.id));
  return tail.map((ladder) => {
    const openIds = new Set(ladder.rungs.filter((rung) => rung.action === 'open').map((rung) => rung.id));
    const fire = fires.find((item) => item.ladderId === ladder.id && openIds.has(item.rungId) && item.status === 'filled');
    return { ...ladder, openFilled: fire != null, startEquityUsd: campaignStartEquityOf(fire?.detail ?? null) };
  });
}

export async function tailLaneSection(args: {
  /** Armed and draft ladders, or null when the ladder read failed. */
  ladders: TailLadderInput[] | null; positions: HlPosition[]; positionsUnavailable: boolean; mids: Record<string, number>; now: number;
}): Promise<string[]> {
  const { now, mids } = args;
  const printed = ECONOMIC_EVENTS.map((event) => ({ event, printMs: Date.parse(event.atIso) }))
    .filter((item) => Number.isFinite(item.printMs) && item.printMs <= now && now - item.printMs <= TAIL_EVENT_LOOKBACK_MS);
  const nextStraddle = ECONOMIC_EVENTS.filter((event) => event.straddleCoin).map((event) => Date.parse(event.atIso))
    .filter((ms) => Number.isFinite(ms) && ms > now).sort((a, b) => a - b)[0] ?? null;

  const [rows, equity, views, campaigns, reads] = await Promise.all([
    listLedgerRows(TAIL_SETUP_TYPE).catch(() => null),
    computeLiveEquity().catch(() => null),
    args.ladders == null ? Promise.resolve(null) : tailLadderViews(args.ladders).catch(() => null),
    args.positionsUnavailable ? Promise.resolve(null) : campaignStates(args.positions, mids).catch(() => null),
    Promise.all(printed.flatMap(({ event, printMs }) => TAIL_LANE.coins.map(async (coin) => ({
      coin, eventName: event.name, printMs, referencePx: await referencePx(coin, printMs),
      markPx: Number.isFinite(Number(mids[coin])) ? Number(mids[coin]) : null,
    })))),
  ]);

  const out = [tailLedgerLine(rows ? laneReport(TAIL_SETUP_TYPE, rows) : null), tailLimitsLine(equity)];
  if (views == null) out.push('Tail ladders: UNAVAILABLE (the ladders or their fires did not read). Do NOT read the lane as empty.');
  else if (campaigns == null) out.push(`Tail ladders: ${views.length} armed or drafted, but positions are UNAVAILABLE, so the campaign state did not compute.`);
  else {
    const lines = tailLadderLines(views, campaigns);
    if (lines.length === 0) out.push('Tail ladders: none armed or drafted, and no BTC, ETH or SOL position is live.');
    else out.push(views.length === 0 ? 'Tail ladders: none armed or drafted.' : 'Tail ladders:', ...lines);
  }

  const candidates = reads.map((read) => tailEventCandidate(read, now, nextStraddle)).filter((item) => item != null);
  if (candidates.length === 0) out.push('Event candidates: no calendar print in the last 48h.');
  else out.push('Event candidates (move since the print, 1% bar):', ...candidates.map((item) => item.line));
  return out;
}
