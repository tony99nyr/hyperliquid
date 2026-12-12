/**
 * listing-short drafter: PURE. The live expression of the scout's listing-distribution
 * candidate (docs/scout/PREREGISTRATION_listing-distribution.md; live terms:
 * docs/scout/PREREGISTRATION_listing-short-live.md).
 *
 * For each new native perp the cron service drafts ONE low-size LIVE ladder:
 *   - OPEN short at a fixed TIME, not at a price: the first UTC 4h boundary strictly after
 *     the first funding hour, plus 24 h. The ladder's active_from holds that time and the
 *     open rung's price gate is always met, so the rung fires on the first watcher tick
 *     after it. The arm shows the instant-fire confirmation. That is intended.
 *   - The entry gate closes one hour later (entryDeadlineMs).
 *   - STOP: 12% above the fill, as stopFrac. About $30 risk on $250 notional.
 *   - EXIT: one CLOSE rung with notBeforeMs = entry + 6 days. Its price gate is always met,
 *     so it closes on the first tick after that time. No target, no adds, no stop move.
 *
 * HL holds one position per coin, so the close rung would close ANY short on the coin at
 * the cover time. The service therefore disarms an armed ladder of this lane that never
 * entered, or that entered and is flat again (listingSpentReason).
 *
 * This module shapes a draft and decides which drafts to make. The operator arms.
 */

import type { CreateLadderInput } from './ladder-service';
import { entryGateClosed, type LadderRung, type LadderSide, type LadderWithRungs } from './ladder-types';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const STEP_MS = 4 * HOUR_MS;

export const LISTING_RISK_USD = 30;
export const LISTING_STOP_FRAC = 0.12;
export const LISTING_NOTIONAL_USD = LISTING_RISK_USD / LISTING_STOP_FRAC;
export const LISTING_MAX_LEVERAGE = 2;
/** The entry gate stays open this long after the entry time. */
export const LISTING_ENTRY_WINDOW_MS = HOUR_MS;
/** The scheduled cover: this long after the entry time. */
export const LISTING_HOLD_MS = 6 * DAY_MS;
/** The ladder lives this long past the cover, so a late close rung can still fire. */
export const LISTING_EXPIRY_GRACE_MS = 6 * HOUR_MS;
/** A draft made later than this before the entry leaves no time to review and arm. */
export const LISTING_MIN_LEAD_MS = 30 * 60 * 1000;
/** Ladders of this drafter that may be open at once (drafts and armed). Two slipped stops
 *  fit under the standing 15% book-heat ceiling of a $1,000 account. A third does not. */
export const LISTING_MAX_CONCURRENT = 2;
/** First-funding reads per cycle: a bound on the Hyperliquid calls of one tick. */
export const LISTING_MAX_PROBES_PER_CYCLE = 3;
/** Funding headroom in the loss cap, as an annual rate on the notional over the ladder's
 *  life. Above this rate against the short, the arm refuses on the funding fold-in. */
export const LISTING_FUNDING_ALLOWANCE_APR = 3;
/** Worst stop fill slips this fraction OF PRICE (mirror of the risk read's tolerance). */
const STOP_SLIPPAGE_OF_PRICE = 0.1;
/** The always-met price gate of both rungs: a short's price_above far below any mark. */
const ALWAYS_MET_PX = 1e-9;

// --- Timing -----------------------------------------------------------------------------

/** The entry time for a perp whose first funding hour is `firstFundingMs`: the next
 *  strictly later UTC 4h boundary, plus 24 h. The same anchor as the paper lane. */
export function listingEntryMs(firstFundingMs: number): number {
  return (Math.floor(firstFundingMs / STEP_MS) + 1) * STEP_MS + DAY_MS;
}

// --- Titles (the dedupe key and the setup-family anchor) ----------------------------------

const TITLE_RE = /^([A-Z0-9]+) listing-short (\d{4}-\d{2}-\d{2} \d{2}:00) UTC \(auto-draft, review and arm\)$/;

const entryStamp = (entryMs: number): string => new Date(entryMs).toISOString().slice(0, 16).replace('T', ' ');

export const listingShortTitle = (coin: string, entryMs: number): string =>
  `${coin} listing-short ${entryStamp(entryMs)} UTC (auto-draft, review and arm)`;

/** Parse one of this drafter's titles. Null for any other ladder, and for an edited title. */
export function parseListingShortTitle(title: string): { coin: string; entry: string } | null {
  const m = TITLE_RE.exec(title);
  return m ? { coin: m[1], entry: m[2] } : null;
}

// --- Plan -------------------------------------------------------------------------------

export interface ListingShortSignal {
  /** The coin name as Hyperliquid lists it. Upper case only (see decideListing). */
  coin: string;
  firstFundingMs: number;
  /** The coin's maximum leverage from the perp universe, when known. */
  maxLeverage?: number;
}

/** The sizing and caps of a plan: one source for the plan, the message and the tests. */
export function listingPlanNumbers(): { slippedLossUsd: number; maxTotalLossUsd: number; maxTotalNotionalUsd: number } {
  // The stop sits stopFrac above the fill and can fill 10% of PRICE beyond the stop.
  const slippedLossUsd = LISTING_NOTIONAL_USD * (STOP_SLIPPAGE_OF_PRICE + (1 + STOP_SLIPPAGE_OF_PRICE) * LISTING_STOP_FRAC);
  const lifeDays = (2 * DAY_MS + LISTING_HOLD_MS + LISTING_EXPIRY_GRACE_MS) / DAY_MS;
  const fundingAllowanceUsd = LISTING_NOTIONAL_USD * LISTING_FUNDING_ALLOWANCE_APR * (lifeDays / 365);
  return {
    slippedLossUsd,
    maxTotalLossUsd: Math.ceil(slippedLossUsd * 1.05 + fundingAllowanceUsd),
    maxTotalNotionalUsd: Math.ceil(LISTING_NOTIONAL_USD * 1.3),
  };
}

/** Build the LIVE draft ladder for one new listing. PURE + fixture-tested. */
export function buildListingShortLadderPlan(sig: ListingShortSignal): CreateLadderInput {
  const entryMs = listingEntryMs(sig.firstFundingMs);
  const coverMs = entryMs + LISTING_HOLD_MS;
  const n = listingPlanNumbers();
  const leverage = Math.max(1, Math.min(LISTING_MAX_LEVERAGE, Math.floor(sig.maxLeverage ?? LISTING_MAX_LEVERAGE)));
  return {
    title: listingShortTitle(sig.coin, entryMs),
    thesis:
      `AUTO-DRAFTED from the listing-short lane: ${sig.coin} is a new perp (first funding ` +
      `${entryStamp(sig.firstFundingMs)} UTC). The rule shorts it at a fixed TIME, ${entryStamp(entryMs)} UTC, and covers at ` +
      `${entryStamp(coverMs)} UTC (6 days later) or at the stop. The price gates of both rungs are always met on purpose: ` +
      `active_from holds the entry time and the close rung carries the cover time. The arm shows the instant-fire ` +
      `confirmation: confirm it. The entry gate closes one hour after the entry time. Stop 12% above the fill, about ` +
      `$${LISTING_RISK_USD} risk on $${LISTING_NOTIONAL_USD.toFixed(0)} notional. A gap through the stop can lose more. ` +
      `No target, no adds, no stop move. The loss cap holds the slipped stop plus funding at up to ` +
      `${(LISTING_FUNDING_ALLOWANCE_APR * 100).toFixed(0)}% APR. If the arm refuses on funding, the shorts pay more than that ` +
      `rate: skip. The rule is frozen: arm it or skip it, do not change the levels. Run the 4-skeptic panel before the ` +
      `arm. LIVE low-size draft. The operator arms.`,
    author: 'operator',
    mode: 'live',
    maxTotalLossUsd: n.maxTotalLossUsd,
    maxTotalNotionalUsd: n.maxTotalNotionalUsd,
    activeFromMs: entryMs,
    expiresAtMs: coverMs + LISTING_EXPIRY_GRACE_MS,
    rungs: [
      {
        seq: 1, coin: sig.coin, side: 'short', action: 'open', triggerKind: 'price_above', triggerPx: ALWAYS_MET_PX,
        riskUsd: LISTING_RISK_USD, stopFrac: LISTING_STOP_FRAC, leverage,
        triggerMeta: { entryDeadlineMs: entryMs + LISTING_ENTRY_WINDOW_MS },
      },
      {
        seq: 2, coin: sig.coin, side: 'short', action: 'close', triggerKind: 'price_above', triggerPx: ALWAYS_MET_PX,
        triggerMeta: { notBeforeMs: coverMs },
      },
    ],
  };
}

/** The Discord ping for a fresh draft. PURE (the caller sends it). */
export function listingShortAlertMessage(sig: ListingShortSignal, ladderId: string, cockpitBaseUrl?: string): string {
  const entryMs = listingEntryMs(sig.firstFundingMs);
  const link = cockpitBaseUrl ? `\n👉 ${cockpitBaseUrl.replace(/\/$/, '')}/cockpit?tab=ladders` : '';
  return (
    `🆕 **listing-short: ${sig.coin} is a new perp** (first funding ${entryStamp(sig.firstFundingMs)} UTC)\n` +
    `Drafted LIVE ladder \`${ladderId.slice(0, 8)}\`: short at ${entryStamp(entryMs)} UTC, about $${LISTING_RISK_USD} risk on ` +
    `$${LISTING_NOTIONAL_USD.toFixed(0)}, stop 12%, cover 6 days later. **Panel first, then arm before ` +
    `${entryStamp(entryMs)} UTC or skip it.** The arm asks for the instant-fire confirmation. Nothing fires until you arm.${link}`
  );
}

export type ListingSkipReason = 'missed' | 'cap' | 'already-drafted' | 'unsupported-name';

/** The Discord note for a listing the lane did not draft. PURE. */
export function listingShortSkipMessage(coin: string, reason: 'missed' | 'unsupported-name'): string {
  const why = reason === 'missed'
    ? `no draft could be made in time to arm before the entry (seen too late, or ${LISTING_MAX_CONCURRENT} ladders of this lane were open)`
    : 'the fire path reads marks by the upper-case name, so a mixed-case coin could never fire';
  return `🆕 **listing-short: ${coin} is a new perp, NOT drafted**: ${why}. No action is needed.`;
}

// --- Book decisions ---------------------------------------------------------------------

const opener = (l: LadderWithRungs) => l.rungs.find((r) => r.action === 'open') ?? null;

/** A DRAFT of this drafter whose entry gate has closed: it can never enter, archive it. */
export function isStaleListingDraft(l: LadderWithRungs, now: number): boolean {
  if (l.status !== 'draft' || !parseListingShortTitle(l.title)) return false;
  const o = opener(l);
  return !!o && entryGateClosed(o, now);
}

/** Ladders of this drafter that hold a slot: every draft that can still enter, and every
 *  armed ladder. The service disarms a spent armed ladder, so a ladder that never entered
 *  or that is flat again frees its slot within minutes. */
export function openListingLadders(ladders: LadderWithRungs[], now: number): number {
  return ladders.filter((l) => parseListingShortTitle(l.title) && (l.status === 'armed' || (l.status === 'draft' && !isStaleListingDraft(l, now)))).length;
}

export type ListingDecision = { action: 'draft' } | { action: 'skip'; reason: ListingSkipReason };

/** Decide what to do with one new perp whose first funding hour is known. PURE. */
export function decideListing(input: { coin: string; firstFundingMs: number; now: number; openLadders: number; alreadyDrafted: boolean }): ListingDecision {
  // The fire path looks the mark up by coin.toUpperCase(). A mixed-case name (kPEPE) would
  // never find its mark, so the ladder could never fire: do not draft it.
  if (!/^[A-Z0-9]+$/.test(input.coin)) return { action: 'skip', reason: 'unsupported-name' };
  if (input.alreadyDrafted) return { action: 'skip', reason: 'already-drafted' };
  if (input.now > listingEntryMs(input.firstFundingMs) - LISTING_MIN_LEAD_MS) return { action: 'skip', reason: 'missed' };
  if (input.openLadders >= LISTING_MAX_CONCURRENT) return { action: 'skip', reason: 'cap' };
  return { action: 'draft' };
}

// --- Spent armed ladders ----------------------------------------------------------------

export interface ListingBookPosition {
  coin: string;
  side: LadderSide;
}

/** The spent check waits this long past the entry deadline, so a fire that the watcher
 *  started just before the deadline has its `ladder_fires` row and its position on record. */
export const LISTING_SPENT_GRACE_MS = 15 * 60 * 1000;

/** The opener of an ARMED ladder of this drafter whose entry gate closed at least
 *  LISTING_SPENT_GRACE_MS ago, else null. Only these ladders can be disarmed as spent. */
export function listingClosedArmedOpener(l: LadderWithRungs, now: number): LadderRung | null {
  if (l.status !== 'armed' || !parseListingShortTitle(l.title)) return null;
  const o = opener(l);
  return o && entryGateClosed(o, now - LISTING_SPENT_GRACE_MS) ? o : null;
}

export type ListingSpentReason = 'never-entered' | 'flat';

/**
 * Why an ARMED ladder of this drafter has nothing left to manage, or null when it still
 * has work:
 *   - `never-entered`: the opener is not `fired` and has NO fire of any status on record;
 *   - `flat`: it entered, or may have entered, and the account holds no short on its coin
 *     (the stop filled, or the operator closed it).
 * `positions` MUST come from a fresh, successful account read. `openerFireOnRecord` MUST
 * come from a successful `ladder_fires` read that counts EVERY status: a `failed` fire can
 * be an unknown outcome with a late fill, so any fire counts as "may have entered".
 */
export function listingSpentReason(l: LadderWithRungs, now: number, positions: ListingBookPosition[], openerFireOnRecord: boolean): ListingSpentReason | null {
  const o = listingClosedArmedOpener(l, now);
  if (!o) return null;
  if (o.status !== 'fired' && !openerFireOnRecord) return 'never-entered';
  const coin = o.coin.toUpperCase();
  return positions.some((p) => p.coin.toUpperCase() === coin && p.side === o.side) ? null : 'flat';
}

/** The Discord note for a housekeeping disarm. PURE (the caller sends it). */
export function listingSpentDisarmMessage(l: LadderWithRungs, reason: ListingSpentReason): string {
  const why = reason === 'never-entered'
    ? 'its entry window closed and it never entered'
    : 'it entered and the account now holds no short on the coin (the stop, the scheduled cover or a manual close)';
  return `🧹 **listing-short housekeeping: disarmed \`${l.id.slice(0, 8)}\`** (${l.title}): ${why}. A disarm moves no money and cancels no order.`;
}

/** The coins to probe this cycle: at most `max`, starting at an offset that moves every
 *  10 minutes, so coins that keep failing or have no funding yet cannot starve the rest. */
export function probeBatch(coins: string[], now: number, max: number = LISTING_MAX_PROBES_PER_CYCLE): string[] {
  if (coins.length <= max) return coins;
  const start = Math.floor(now / (10 * 60 * 1000)) % coins.length;
  return Array.from({ length: max }, (_, i) => coins[(start + i) % coins.length]);
}

// --- Known-universe state ---------------------------------------------------------------

/** Parse the stored list of coins the drafter has already handled. Null when the row is
 *  absent or unreadable: the caller then seeds the list and drafts nothing. */
export function parseKnownCoins(detail: string | null | undefined): string[] | null {
  if (!detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    const known = (parsed as { known?: unknown } | null)?.known;
    return Array.isArray(known) && known.every((c) => typeof c === 'string') ? (known as string[]) : null;
  } catch {
    return null;
  }
}

export const serialiseKnownCoins = (known: Iterable<string>): string => JSON.stringify({ known: [...new Set(known)].sort() });

/** Coins of the live universe that the drafter has not handled yet, in universe order. */
export function newListings(universe: Array<{ name: string; isDelisted?: boolean }>, known: ReadonlySet<string>): string[] {
  return universe.filter((a) => !a.isDelisted && !known.has(a.name)).map((a) => a.name);
}
