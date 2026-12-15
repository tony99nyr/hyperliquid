/**
 * Tail lane: PURE limits for a `tail-campaign` ladder (LADDER_DESK_PLAYBOOK, "Tail lane
 * contract", operator-confirmed 2026-12-05). No I/O.
 *
 * The lane has its OWN entry limits. They replace the account circuit breaker and the
 * house book-heat gate for an open or add of a tail ladder, and for no other ladder:
 *  - the house heat model prices a stop fill 10% of price beyond the stop, so a 5% starter
 *    on a 3% stop reads as about 21% of equity and could never fire;
 *  - the account breaker halts at a 5% daily loss, which one tail loss reaches.
 * Every check here can only REFUSE an entry. A failed or unreadable input refuses.
 * Exits, reduces and stop moves never pass through this module.
 *
 * A ladder is in the lane by its anchored title: "<COIN> tail-campaign <side> ...".
 */

import type { LadderSide, RungAction } from './ladder-types';
import { addRiskCoveredByProfit } from './ladder-risk-business-logic';

export const TAIL_SETUP_TYPE = 'tail-campaign';

export const TAIL_LANE = {
  coins: ['BTC', 'ETH', 'SOL'] as readonly string[],
  /** The starter's loss at its stop, fees and slippage included, as a share of equity. */
  starterLossFrac: 0.05,
  /** The campaign's loss against the equity at its start, after any add. */
  campaignLossFrac: 0.05,
  dailyHaltFrac: 0.10,
  /** Book heat, pending entry rungs included, as a share of marked equity. */
  heatCapFrac: 0.10,
  /** At or below this equity the lane waits for an operator review. Nothing is flattened. */
  pauseEquityUsd: 500,
  /** Below this equity the lane is over. No review lifts this limit. */
  stopEquityUsd: 100,
  maxAdds: 2,
  maxGrossLeverage: 3,
  maxHoldMs: 14 * 24 * 3_600_000,
  /** Stop-fill slippage for BTC, ETH and SOL, as a share of the stop price (desk choice 2026-12-05). */
  stopSlipFrac: 0.005,
  /** The entry order is a limit this far beyond the mark, so no fill is worse (same date). */
  entrySlipFrac: 0.005,
  /** HL taker fee for one side, as a share of notional. */
  takerFeeFrac: 0.00045,
  /** An add needs the resting stop this far beyond the open's planned stop, as a share of
   *  that stop. The exchange rounds a stop price by at most 0.005%, so 0.05% is a real move. */
  minStopMoveFrac: 0.0005,
  /** An unstopped size is priced as this share of its notional (the house fallback). */
  unstoppedLossFrac: 0.3,
} as const;

export interface TailLane { coin: string; side: LadderSide }

const TITLE = /^([A-Z0-9]+) tail-campaign (long|short)(?![\w-])/;

/** The lane of a ladder title, or null for every other ladder. Anchored on purpose: a
 *  title that only mentions the lane must not get the lane's limits. */
export function tailLaneOf(title: string): TailLane | null {
  const match = TITLE.exec(title);
  if (!match || !TAIL_LANE.coins.includes(match[1])) return null;
  return { coin: match[1], side: match[2] as LadderSide };
}

// ---------------------------------------------------------------------------
// Arm time
// ---------------------------------------------------------------------------

export interface TailArmRung { seq: number; coin: string; side: LadderSide; action: RungAction }

/** Arm-time problems of a tail ladder. Empty for every ladder outside the lane, except a
 *  title that names the lane in a form the fire path would not recognise. */
export function tailArmProblems(input: { title: string; rungs: TailArmRung[]; expiresAtMs: number | null; now: number }): string[] {
  const lane = tailLaneOf(input.title);
  if (!lane) {
    return /tail-campaign/i.test(input.title)
      ? [`Tail lane: the title must start "<${TAIL_LANE.coins.join('|')}> tail-campaign <long|short>", or must not name the lane.`]
      : [];
  }
  const problems: string[] = [];
  const entries = input.rungs.filter((rung) => rung.action === 'open' || rung.action === 'add');
  for (const rung of input.rungs) {
    if (rung.coin.toUpperCase() !== lane.coin) problems.push(`Tail lane: rung ${rung.seq} trades ${rung.coin}, but the title names ${lane.coin}.`);
    if (rung.side !== lane.side) problems.push(`Tail lane: rung ${rung.seq} is ${rung.side}, but the title names ${lane.side}.`);
  }
  const opens = entries.filter((rung) => rung.action === 'open').length;
  if (opens !== 1) problems.push(`Tail lane: a campaign has exactly one open rung (found ${opens}).`);
  const adds = entries.length - opens;
  if (adds > TAIL_LANE.maxAdds) problems.push(`Tail lane: at most ${TAIL_LANE.maxAdds} adds (found ${adds}).`);
  if (input.expiresAtMs != null && input.expiresAtMs > input.now + TAIL_LANE.maxHoldMs) problems.push('Tail lane: the expiry must be at most 14 days away.');
  return problems;
}

// ---------------------------------------------------------------------------
// Fire time
// ---------------------------------------------------------------------------

const positive = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** The lane's account limits. Returns the skip reason, or null when entries may go on. */
export function tailBreakerSkip(input: { equityUsd: number; dayStartEquityUsd: number; pauseReviewed: boolean; stateVerified: boolean }): string | null {
  const { equityUsd, dayStartEquityUsd } = input;
  if (!Number.isFinite(equityUsd) || !positive(dayStartEquityUsd)) return 'cannot-verify-tail-lane: equity unreadable';
  // A day-start equity that was not read from, and stored to, the breaker state can be
  // today's equity: the daily loss would then read as zero.
  if (input.stateVerified !== true) return 'cannot-verify-tail-lane: the day-start equity is not verified';
  if (equityUsd < TAIL_LANE.stopEquityUsd) return `tail-lane-stopped (equity $${equityUsd.toFixed(0)} is below $${TAIL_LANE.stopEquityUsd})`;
  if (equityUsd <= TAIL_LANE.pauseEquityUsd && !input.pauseReviewed) return `tail-lane-paused (equity $${equityUsd.toFixed(0)} is at or below $${TAIL_LANE.pauseEquityUsd}: operator review)`;
  const dailyLoss = (dayStartEquityUsd - equityUsd) / dayStartEquityUsd;
  if (dailyLoss >= TAIL_LANE.dailyHaltFrac) return `tail-lane-daily-halt (down ${(dailyLoss * 100).toFixed(1)}% on the day)`;
  return null;
}

/** Exit cost of one coin at a stop: the slippage and the taker fee, on the stop price. */
const stopExitCost = (stopPx: number): number => (TAIL_LANE.stopSlipFrac + TAIL_LANE.takerFeeFrac) * stopPx;

/** Loss of an entry at its stop: the distance from `entryPx` (the worst fill) to the stop,
 *  the stop slippage, and both taker fees. Null when the inputs do not give a bounded
 *  loss (no stop, no size, a stop on the wrong side). */
export function tailEntryLossUsd(entry: TailEntry): number | null {
  const { entryPx, stopPx, sizeCoins } = entry;
  if (!positive(entryPx) || !positive(stopPx) || !positive(sizeCoins)) return null;
  const distance = entry.side === 'long' ? entryPx - stopPx : stopPx - entryPx;
  if (!(distance > 0)) return null;
  return sizeCoins * (distance + stopExitCost(stopPx) + TAIL_LANE.takerFeeFrac * entryPx);
}

/** One live position, split by the fire path into its stopped and unstopped size. */
export interface TailPosition {
  coin: string;
  side: LadderSide;
  markPx: number;
  stoppedSz: number;
  /** The widest resting stop that covers `stoppedSz`, or null when nothing is stopped. */
  stopPx: number | null;
  unstoppedSz: number;
}

/** Loss of a live position from its mark to its stop, with slippage and the exit fee. A
 *  stop already beyond the mark on the profit side still costs the slippage and the fee. */
export function tailPositionHeatUsd(position: TailPosition): number {
  const { markPx } = position;
  if (!positive(markPx)) return Number.POSITIVE_INFINITY;
  let heat = Math.max(0, position.unstoppedSz) * markPx * TAIL_LANE.unstoppedLossFrac;
  if (position.stoppedSz > 0) {
    if (!positive(position.stopPx)) return Number.POSITIVE_INFINITY;
    const distance = position.side === 'long' ? markPx - position.stopPx : position.stopPx - markPx;
    heat += position.stoppedSz * (Math.max(0, distance) + stopExitCost(position.stopPx));
  }
  return heat;
}

export interface TailEntry { side: LadderSide; entryPx: number | null; stopPx: number | null; sizeCoins: number | null }

export interface TailEntryGateInput {
  lane: TailLane;
  action: 'open' | 'add';
  coin: string;
  /** The rung as the fire path will send it: sized and stopped at the fresh mark, and
   *  entered at the worst price its limit allows. */
  rung: TailEntry;
  equityUsd: number;
  /** Every live position of the account, all coins. */
  positions: TailPosition[];
  /** Every OTHER pending open or add of an armed live ladder that can still enter. */
  pendingEntries: TailEntry[];
  /** Adds of this ladder that already fired. */
  firedAdds: number;
  /** Equity recorded when this ladder's open fired. Needed for an add. */
  campaignStartEquityUsd: number | null;
  /** The planned stop recorded when this ladder's open fired. Needed for an add. */
  openStopPx: number | null;
  /** An add: the campaign's realised losses since its open fired, zero or negative
   *  (`tailRealisedLossUsd`). Null when the fills did not read in full. */
  campaignRealisedLossUsd: number | null;
  /** An open: another armed tail ladder whose open already fired (its campaign may be
   *  live, and its adds could act on this ladder's position). */
  otherCampaignLadderId: string | null;
  /** An add: the position's unrealised profit (it also bounds the campaign loss cap), and
   *  the add's worst case in the HOUSE model. The fire path applies `addRiskCoveredByProfit` to them AFTER the claim, where
   *  a refusal ends the rung. The gate applies it first, so an uncovered add stays pending. */
  positionUpnlUsd: number | null;
  houseAddRiskUsd: number | null;
}

const usd = (value: number): string => `$${value.toFixed(0)}`;

/**
 * The lane's entry gate. Returns the skip reason, or null when the entry may fire.
 * Order: identity, a bounded loss, the campaign rules, the heat cap, the gross cap.
 */
export function tailEntrySkip(input: TailEntryGateInput): string | null {
  const { lane, rung, equityUsd, positions } = input;
  const coin = input.coin.toUpperCase();
  if (coin !== lane.coin || rung.side !== lane.side) return 'tail-lane-mismatch (the rung does not trade the coin and side of the title)';
  if (!positive(equityUsd)) return 'cannot-verify-tail-lane: equity unreadable';
  const rungLoss = tailEntryLossUsd(rung);
  if (rungLoss == null) return 'tail-lane-unbounded (the entry has no size or no stop on its loss side)';

  const held = positions.filter((position) => position.stoppedSz + position.unstoppedSz > 0);
  const own = held.filter((position) => position.coin.toUpperCase() === coin);
  if (input.action === 'open') {
    const busy = held.find((position) => TAIL_LANE.coins.includes(position.coin.toUpperCase()));
    if (busy) return `tail-campaign-active (a ${busy.coin} position is open: one campaign at a time)`;
    if (input.otherCampaignLadderId) return `tail-campaign-active (tail ladder ${input.otherCampaignLadderId.slice(0, 8)} is armed and its open fired: disarm it first)`;
    const cap = TAIL_LANE.starterLossFrac * equityUsd;
    if (rungLoss > cap) return `tail-starter-over-cap (${usd(rungLoss)} > ${usd(cap)}, ${TAIL_LANE.starterLossFrac * 100}% of ${usd(equityUsd)})`;
  } else {
    if (input.firedAdds >= TAIL_LANE.maxAdds) return `tail-max-adds (${input.firedAdds} adds fired)`;
    const start = input.campaignStartEquityUsd;
    if (!positive(start)) return 'cannot-verify-tail-campaign: no starting equity on the open fire';
    if (own.length !== 1 || own[0].side !== lane.side) return 'cannot-verify-tail-campaign: no position of the campaign side';
    if (own[0].unstoppedSz > 1e-9) return 'tail-add-unstopped (the position is not fully covered by a resting stop)';
    // An add needs a resting stop tighter than the OPEN's planned stop (every add compares
    // with the open's stop, not with the stop at the add before it).
    const openStop = input.openStopPx;
    const resting = own[0].stopPx;
    if (!positive(openStop) || !positive(resting)) return 'cannot-verify-tail-campaign: no stop on the open fire or on the position';
    const moved = lane.side === 'long' ? resting - openStop : openStop - resting;
    if (!(moved >= TAIL_LANE.minStopMoveFrac * openStop)) return `tail-add-stop-not-moved (the resting stop ${resting} is not tighter than the open's stop ${openStop}: move the stop first)`;
    const upnl = input.positionUpnlUsd;
    if (input.houseAddRiskUsd == null || upnl == null || !Number.isFinite(upnl) || !addRiskCoveredByProfit(input.houseAddRiskUsd, upnl)) {
      return 'tail-add-not-covered (open profit does not cover the add in the house model)';
    }
    // The campaign's equity if the whole position and this add stop out now, against the
    // starting equity. Only the campaign's own result counts: gains in another lane raise
    // the account equity and must not widen the cap. Each losing fill of the campaign (a
    // stopped-out add, a losing reduce, the fees) counts in full. A realised profit never
    // counts and never offsets a loss, which errs on the safe side.
    const realisedLoss = input.campaignRealisedLossUsd;
    if (realisedLoss == null || !(realisedLoss <= 0)) return 'cannot-verify-tail-campaign: the fills of the campaign did not read';
    const campaignEquity = Math.min(equityUsd, start + upnl + realisedLoss);
    const lossFromStart = start - (campaignEquity - tailPositionHeatUsd(own[0]) - rungLoss);
    const cap = TAIL_LANE.campaignLossFrac * start;
    if (!(lossFromStart <= cap)) return `tail-campaign-loss-over-cap (${usd(lossFromStart)} > ${usd(cap)} against the starting ${usd(start)}: move the stop first)`;
  }

  let heat = rungLoss;
  for (const position of held) heat += tailPositionHeatUsd(position);
  for (const pending of input.pendingEntries) {
    const loss = tailEntryLossUsd(pending);
    if (loss == null) return 'cannot-verify-tail-heat: a pending entry rung has no bounded loss';
    heat += loss;
  }
  const heatCap = TAIL_LANE.heatCapFrac * equityUsd;
  if (!(heat <= heatCap)) return `tail-heat-exceeded (${usd(heat)} > ${usd(heatCap)}, pending rungs counted)`;

  const gross = held.reduce((sum, position) => sum + (position.stoppedSz + position.unstoppedSz) * position.markPx, 0) + rung.sizeCoins! * rung.entryPx!;
  const grossCap = TAIL_LANE.maxGrossLeverage * equityUsd;
  if (!(gross <= grossCap)) return `tail-gross-over-cap (${usd(gross)} > ${usd(grossCap)})`;
  return null;
}

/** The realised losses of one coin over `fills`: the sum of every fill whose closed P&L
 *  less its fee is negative. Zero or negative. A winning fill adds nothing, so a profit
 *  (also one from before the campaign) never hides a loss. Null when a fill of the coin has
 *  no readable closed P&L or fee: HL sends both on every fill, an open included. Null also
 *  when no fill of the coin is present: a live campaign has the fill of its open at least,
 *  so an empty list is a failed read. */
export function tailRealisedLossUsd(fills: ReadonlyArray<{ coin: string; closedPnl: number | null; fee: number | null }>, coin: string): number | null {
  const own = fills.filter((fill) => fill.coin.toUpperCase() === coin.toUpperCase());
  if (own.length === 0) return null;
  let loss = 0;
  for (const fill of own) {
    if (fill.closedPnl == null || fill.fee == null || !Number.isFinite(fill.closedPnl) || !Number.isFinite(fill.fee)) return null;
    loss += Math.min(0, fill.closedPnl - fill.fee);
  }
  return loss;
}

/** One positive number of a fire detail (a JSON object), or null. */
function detailNumber(detail: string | null, key: string): number | null {
  if (!detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const raw = (parsed as Record<string, unknown>)[key];
    return positive(raw as number) ? (raw as number) : null;
  } catch {
    return null;
  }
}

/** The starting equity that a tail open recorded in its fire detail, or null. */
export const campaignStartEquityOf = (detail: string | null): number | null => detailNumber(detail, 'campaignStartEquityUsd');

/** The planned stop that a tail open recorded in its fire detail, or null. */
export const campaignOpenStopOf = (detail: string | null): number | null => detailNumber(detail, 'stopPx');

/** The `ladder_fires.dedupe_key` of the lane claim of one candle bucket (guard 5e). The row
 *  is a marker, not a fire: a reader that counts fire rows must leave it out. */
export const tailOpenClaimKey = (bucket: number): string => `tail-open:${bucket}`;
/** The claim of one campaign's adds in one candle bucket (guard 5e2). Also a marker. */
export const tailAddClaimKey = (ladderId: string, bucket: number): string => `tail-add:${ladderId}:${bucket}`;
/** True for a lane claim marker of either kind (an open claim or an add claim). */
export const isTailClaimKey = (key: string | null | undefined): boolean => typeof key === 'string' && (key.startsWith('tail-open:') || key.startsWith('tail-add:'));
