/**
 * Desk review, tail lane section (PURE). It turns the decision ledger, the tail ladders
 * and the calendar into desk lines. Advisory text only: nothing here arms or trades.
 * Contract: docs/LADDER_DESK_PLAYBOOK.md, "Tail lane contract".
 */

import { TAIL_LANE, tailLaneOf } from '@/lib/ladder/tail-lane-business-logic';
import type { LaneReport } from './decision-ledger-business-logic';

const HOUR_MS = 3_600_000;
/** A coin that moved this far from the pre-print reference is a candidate (the
 *  event-window shadow test uses the same 1%). */
export const TAIL_EVENT_MOVE_FRAC = 0.01;
/** A print older than this is no longer a fresh catalyst. */
export const TAIL_EVENT_LOOKBACK_MS = 48 * HOUR_MS;
/** No directional position through FOMC or CPI: a straddle-class print this near blocks a candidate. */
export const TAIL_EVENT_BLOCK_MS = 24 * HOUR_MS;

const usd = (value: number): string => `$${value.toFixed(2)}`;
const r = (value: number | null): string => (value == null ? 'n/a' : `${value.toFixed(2)}R`);

export function tailLedgerLine(report: LaneReport | null): string {
  if (!report) return 'Ledger: UNAVAILABLE (the decision ledger did not read).';
  return `Ledger: ${report.verdict}, ${report.reason}. Taken ${report.taken.n} (mean ${r(report.taken.meanR)}), `
    + `benchmark ${report.benchmark.n} (mean ${r(report.benchmark.meanR)}), open rows ${report.open}.`;
}

export function tailLimitsLine(equityUsd: number | null): string {
  if (equityUsd == null || !Number.isFinite(equityUsd) || !(equityUsd > 0)) return 'Limits: live equity UNAVAILABLE, so the caps did not compute.';
  if (equityUsd < TAIL_LANE.stopEquityUsd) return `Limits: equity ${usd(equityUsd)} is below ${usd(TAIL_LANE.stopEquityUsd)}. The lane is over.`;
  const pause = equityUsd <= TAIL_LANE.pauseEquityUsd ? ` PAUSE: equity is at or below ${usd(TAIL_LANE.pauseEquityUsd)}, the operator review is due.` : '';
  return `Limits at equity ${usd(equityUsd)}: starter and campaign loss ${usd(equityUsd * TAIL_LANE.starterLossFrac)}, `
    + `book heat ${usd(equityUsd * TAIL_LANE.heatCapFrac)}, gross ${usd(equityUsd * TAIL_LANE.maxGrossLeverage)}.${pause}`;
}

export interface TailLadderView {
  id: string; title: string; status: 'armed' | 'draft'; mode: string;
  rungs: ReadonlyArray<{ action: string; status: string }>;
  /** A filled fire of the open rung exists (the rung status write can fail after a fill). */
  openFilled: boolean;
  /** The equity recorded when the open fired, or null when it was not recorded. */
  startEquityUsd: number | null;
}

export interface TailCampaignState { coin: string; side: 'long' | 'short'; upnlUsd: number | null; heatUsd: number | null }

const tailOpenFired = (ladder: TailLadderView): boolean => ladder.openFilled || ladder.rungs.some((rung) => rung.action === 'open' && rung.status === 'fired');

/** One line per tail ladder; a ladder of another lane gives no line. A fired open with a
 *  live position on the lane's side is an open campaign. */
export function tailLadderLines(ladders: TailLadderView[], campaigns: TailCampaignState[]): string[] {
  const out: string[] = [];
  for (const ladder of ladders) {
    const lane = tailLaneOf(ladder.title);
    if (!lane) continue;
    const head = `${lane.coin} ${lane.side} ${ladder.id.slice(0, 8)} [${ladder.status}]`;
    if (ladder.mode !== 'live') { out.push(`  ${head}: mode ${ladder.mode}. It cannot fire on the live watcher and it is not a campaign.`); continue; }
    const opens = ladder.rungs.filter((rung) => rung.action === 'open');
    const openFired = tailOpenFired(ladder);
    if (!openFired) {
      const status = opens.length === 1 ? opens[0].status : `${opens.length} open rungs`;
      // No tail open fires while a BTC, ETH or SOL position is live.
      const blocked = campaigns.length > 0 ? ` BLOCKED while the ${campaigns.map((item) => item.coin.toUpperCase()).join(', ')} position is live.` : '';
      out.push(status === 'pending' ? `  ${head}: the open is pending.${blocked}` : `  ${head}: the open is ${status}, not pending and not fired. Check the ladder.`);
      continue;
    }
    const adds = ladder.rungs.filter((rung) => rung.action === 'add' && rung.status === 'fired').length;
    const state = campaigns.find((item) => item.coin.toUpperCase() === lane.coin);
    if (!state) { out.push(`  ${head}: the open fired and no ${lane.coin} position is live. The campaign ended: disarm this ladder (it blocks every other tail open).`); continue; }
    if (state.side !== lane.side) { out.push(`  ${head}: the open fired, but the live ${lane.coin} position is ${state.side}. It is not this campaign: check the book, then disarm this ladder.`); continue; }
    const start = ladder.startEquityUsd;
    const cap = start != null && start > 0 ? `campaign loss cap ${usd(start * TAIL_LANE.campaignLossFrac)} (5% of the start equity ${usd(start)})` : 'campaign loss cap UNAVAILABLE (no start equity on the open fire)';
    // The loss against the campaign start if the stop fills now: the heat from the mark to
    // the stop, less the open profit. Realised fills of the campaign are not in this figure.
    const atStop = state.heatUsd == null || state.upnlUsd == null ? 'result at the stop UNAVAILABLE'
      : state.heatUsd - state.upnlUsd > 0 ? `loss at the stop about ${usd(state.heatUsd - state.upnlUsd)} (realised fills not counted)`
        : `the stop locks about ${usd(state.upnlUsd - state.heatUsd)} of profit (realised fills not counted)`;
    out.push(`  ${head}: campaign OPEN (matched to the position by coin and side), adds ${adds} of ${TAIL_LANE.maxAdds}, uPnL ${state.upnlUsd == null ? 'n/a' : usd(state.upnlUsd)}, ${atStop}, ${cap}.`);
  }
  // A live tail-coin position that no listed tail ladder explains: a house position, or a
  // campaign whose ladder is done or disarmed. It still counts against the lane's heat.
  for (const state of campaigns) {
    const owned = ladders.some((ladder) => { const lane = tailLaneOf(ladder.title); return lane != null && ladder.mode === 'live' && tailOpenFired(ladder) && lane.coin === state.coin.toUpperCase() && lane.side === state.side; });
    if (!owned) out.push(`  ${state.coin.toUpperCase()} ${state.side} position is live and no listed tail ladder opened it: another lane holds it, or its tail ladder is done or disarmed.`);
  }
  return out;
}

export interface TailEventRead {
  coin: string; eventName: string; printMs: number;
  /** The close of the 15m candle that ends at the print. */
  referencePx: number | null;
  markPx: number | null;
}

export interface TailEventCandidate { qualifies: boolean; line: string }

/**
 * A coin's move since a calendar print. `nextStraddlePrintMs` is the next FOMC or CPI
 * print: inside the block window the line says that the contract bars the position.
 */
export function tailEventCandidate(read: TailEventRead, now: number, nextStraddlePrintMs: number | null): TailEventCandidate | null {
  const age = now - read.printMs;
  if (!Number.isFinite(age) || age < 0 || age > TAIL_EVENT_LOOKBACK_MS) return null;
  const head = `  ${read.coin} since ${read.eventName} (${Math.floor(age / HOUR_MS)}h ago)`;
  const { referencePx, markPx } = read;
  if (referencePx == null || markPx == null || !(referencePx > 0) || !(markPx > 0)) return { qualifies: false, line: `${head}: UNAVAILABLE (no reference price or mark).` };
  const move = (markPx - referencePx) / referencePx;
  const moveText = `${move >= 0 ? '+' : ''}${(move * 100).toFixed(2)}% from ${referencePx}`;
  if (Math.abs(move) < TAIL_EVENT_MOVE_FRAC) return { qualifies: false, line: `${head}: ${moveText}, under ${TAIL_EVENT_MOVE_FRAC * 100}%. No candidate.` };
  const side = move > 0 ? 'long' : 'short';
  const untilNext = nextStraddlePrintMs == null ? null : nextStraddlePrintMs - now;
  if (untilNext != null && untilNext > 0 && untilNext <= TAIL_EVENT_BLOCK_MS) {
    return { qualifies: false, line: `${head}: ${moveText}. A ${side} candidate, but BLOCKED: the next FOMC or CPI print is ${Math.ceil(untilNext / HOUR_MS)}h away.` };
  }
  const flat = untilNext != null && untilNext > 0 && untilNext <= TAIL_LANE.maxHoldMs ? ` Be flat before the next FOMC or CPI print, ${Math.floor(untilNext / HOUR_MS)}h away.` : '';
  return { qualifies: true, line: `${head}: ${moveText}. CANDIDATE ${side}, invalidation at the reference. Needs a failed counter-move, the panel and a ledger row before a draft.${flat}` };
}
