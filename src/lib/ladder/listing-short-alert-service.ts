/**
 * listing-short drafter (I/O): the live expression of the listing-distribution candidate.
 * The cycle has two parts:
 *   1. Housekeeping, on EVERY run and with the drafter flag ON or OFF: disarm this
 *      drafter's armed ladders that have nothing left to manage (never entered, or entered
 *      and flat again). A spent ladder must not stay armed, because its close rung would
 *      close any later short on the coin at the cover time. With the flag on it also
 *      archives this drafter's drafts that can no longer enter.
 *   2. Drafting, only with the flag on: read the perp universe and the stored list of
 *      coins already handled. The first run stores the whole universe and drafts nothing,
 *      so only a perp listed AFTER the enable date can become a draft. For each coin not
 *      yet handled, read its first funding hour, draft ONE low-size LIVE ladder (or record
 *      why not) and ping Discord. A coin counts as handled only when its decision is final
 *      and the operator has heard about a draft.
 *
 * DRAFT only: the operator arms. The cycle never arms, fires or closes anything. The one
 * status write on an armed ladder is a DISARM (risk-reducing, moves no money, leaves the
 * exchange stop in place). Fail closed: a failed read drafts nothing and disarms nothing.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { fetchClearinghouseState, fetchPerpMeta } from '@/lib/hyperliquid/hyperliquid-info-service';
import { fetchFirstFundingTime } from '@/lib/hyperliquid/candle-service';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { sendDiscord, isDiscordConfigured } from '@/lib/infrastructure/notify/discord-notify';
import { validateEnv } from '@/lib/env/env';
import { archiveLadder, createLadder, disarmLadder, listLaddersWithRungs } from './ladder-service';
import type { LadderWithRungs } from './ladder-types';
import {
  LISTING_HOLD_MS,
  LISTING_MIN_LEAD_MS,
  buildListingShortLadderPlan,
  decideListing,
  isStaleListingDraft,
  listingClosedArmedOpener,
  listingEntryMs,
  listingShortAlertMessage,
  listingShortSkipMessage,
  listingShortTitle,
  listingSpentDisarmMessage,
  listingSpentReason,
  newListings,
  openListingLadders,
  parseKnownCoins,
  probeBatch,
  serialiseKnownCoins,
  type ListingBookPosition,
  type ListingSkipReason,
} from './listing-short-alert-business-logic';

export interface ListingShortAlertResult {
  /** Why the cycle drafted nothing, when it did not reach the drafting part. */
  skipped?: 'drafting-off';
  /** True on the run that stored the universe for the first time. */
  seeded?: boolean;
  newCoins: string[];
  /** New coins with no final decision yet: the next cycle looks again. */
  waiting: string[];
  drafted: Array<{ coin: string; ladderId: string }>;
  notDrafted: Array<{ coin: string; reason: ListingSkipReason }>;
  archivedStale: string[];
  disarmedSpent: string[];
  errors: string[];
}

const DISCORD_NAME = 'HL Listing Desk';
const STATE_SOURCE = 'listing-short';
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const stateRows = () => getServiceRoleClient().from('scout_heartbeat');

async function readKnown(): Promise<string[] | null> {
  const { data, error } = await stateRows().select('detail').eq('source', STATE_SOURCE).maybeSingle();
  if (error) throw new Error(`listing-short state read failed: ${error.message}`);
  const known = parseKnownCoins((data as { detail: string | null } | null)?.detail ?? null);
  // A row that exists but does not parse must not re-seed: that would hide a listing.
  if (data && !known) throw new Error('listing-short state row is unreadable: fix or delete it');
  return known;
}

/** `seed: true` inserts only when no row exists, so two first runs cannot overwrite each
 *  other: the later universe could hold a new perp and hide it. */
async function writeKnown(known: Iterable<string>, now: number, seed = false): Promise<void> {
  const { error } = await stateRows().upsert(
    { source: STATE_SOURCE, detail: serialiseKnownCoins(known), status: 'ok', last_tick_at: new Date(now).toISOString() },
    { onConflict: 'source', ignoreDuplicates: seed },
  );
  if (error) throw new Error(`listing-short state write failed: ${error.message}`);
}

/** The ids of every ladder with this exact title, in any status (archived included),
 *  earliest first. */
async function idsWithTitle(title: string): Promise<string[]> {
  const { data, error } = await getServiceRoleClient().from('ladders').select('id, created_at').eq('title', title);
  if (error) throw new Error(`listing-short dedupe read failed: ${error.message}`);
  return ((data ?? []) as Array<{ id: string; created_at: string }>)
    .map((row) => ({ id: String(row.id), at: Date.parse(row.created_at) }))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    .map((row) => row.id);
}

/** Every open live position, or null when the account cannot be read fresh. A response
 *  without the positions array is unreadable: it would parse as a flat account. */
async function readPositions(): Promise<ListingBookPosition[] | null> {
  try {
    const address = getHlAccountAddress();
    if (!address) return null;
    const state = await fetchClearinghouseState(address, { uncached: true });
    if (state.stale || state.error || state.positionsListed !== true) return null;
    return state.positions.map((p) => ({ coin: p.coin.toUpperCase(), side: p.side }));
  } catch {
    return null;
  }
}

/** Opener rungs that have a fire of ANY status on record. Throws on a failed read. */
async function openersWithFireOnRecord(rungIds: string[]): Promise<Set<string>> {
  const { data, error } = await getServiceRoleClient().from('ladder_fires').select('rung_id').in('rung_id', rungIds);
  if (error) throw new Error(`listing-short fire read failed: ${error.message}`);
  return new Set((data ?? []).map((row) => String((row as { rung_id: string }).rung_id)));
}

/** Sends one Discord message. True when it went out, or when Discord is not configured. */
async function ping(message: string): Promise<boolean> {
  if (!isDiscordConfigured()) return true;
  return sendDiscord(message, DISCORD_NAME).catch(() => false);
}

/** Disarm the spent armed ladders of this drafter. Fail closed: with an unreadable fire
 *  record or account, nothing is disarmed. A flat ladder needs a SECOND flat account read. */
async function disarmSpent(armed: LadderWithRungs[], now: number, out: ListingShortAlertResult): Promise<void> {
  const candidates = armed.filter((l) => listingClosedArmedOpener(l, now));
  if (candidates.length === 0) return;
  let fired: Set<string>;
  let positions: ListingBookPosition[] | null;
  try {
    fired = await openersWithFireOnRecord(candidates.map((l) => listingClosedArmedOpener(l, now)!.id));
    positions = await readPositions();
    if (!positions) throw new Error('account read failed or stale');
  } catch (e) {
    out.errors.push(`housekeeping: ${errText(e)}: no armed ladder disarmed this cycle`);
    return;
  }
  for (const l of candidates) {
    try {
      const o = listingClosedArmedOpener(l, now)!;
      const reason = listingSpentReason(l, now, positions, fired.has(o.id));
      if (!reason) continue;
      if (reason === 'flat') {
        const again = await readPositions();
        if (!again || again.some((p) => p.coin === o.coin.toUpperCase() && p.side === o.side)) {
          out.errors.push(`housekeeping ${l.id.slice(0, 8)}: the second account read did not confirm a flat ${o.coin} short: not disarmed this cycle`);
          continue;
        }
      }
      if (!(await disarmLadder(l.id, 'listing-short-spent'))) continue; // done or expired meanwhile
      out.disarmedSpent.push(l.id);
      if (!(await ping(listingSpentDisarmMessage(l, reason)))) out.errors.push(`housekeeping ${l.id.slice(0, 8)}: disarmed but the Discord ping FAILED`);
    } catch (e) {
      out.errors.push(`housekeeping ${l.id.slice(0, 8)}: ${errText(e)}`);
    }
  }
}

/** Run one listing-short cycle. Reads, DRAFT writes and housekeeping only: never arms or
 *  fires. `draft: false` (the drafter flag is off) runs the spent-ladder disarm alone. */
export async function runListingShortAlertCycle(now: number = Date.now(), opts: { draft: boolean } = { draft: true }): Promise<ListingShortAlertResult> {
  const result: ListingShortAlertResult = { newCoins: [], waiting: [], drafted: [], notDrafted: [], archivedStale: [], disarmedSpent: [], errors: [] };

  const armed = await listLaddersWithRungs('armed');
  await disarmSpent(armed, now, result);
  if (!opts.draft) return { ...result, skipped: 'drafting-off' };

  const drafts = await listLaddersWithRungs('draft');
  for (const l of drafts) {
    if (!isStaleListingDraft(l, now)) continue;
    try {
      if (await archiveLadder(l.id)) result.archivedStale.push(l.id);
    } catch (e) {
      result.errors.push(`housekeeping ${l.id.slice(0, 8)}: ${errText(e)}`);
    }
  }

  const universe = await fetchPerpMeta();
  const stored = await readKnown();
  if (!stored) {
    await writeKnown(universe.map((a) => a.name), now, true);
    return { ...result, seeded: true };
  }
  const known = new Set(stored);
  result.newCoins = newListings(universe, known);
  if (result.newCoins.length === 0) return result;

  const spent = new Set(result.disarmedSpent);
  let open = openListingLadders([...drafts, ...armed.filter((l) => !spent.has(l.id))], now);
  const handled: string[] = [];
  for (const coin of probeBatch(result.newCoins, now)) {
    try {
      const firstFundingMs = await fetchFirstFundingTime(coin);
      if (firstFundingMs === null) {
        result.waiting.push(coin);
        continue;
      }
      const entryMs = listingEntryMs(firstFundingMs);
      const title = listingShortTitle(coin, entryMs);
      const sig = { coin, firstFundingMs, maxLeverage: universe.find((a) => a.name === coin)?.maxLeverage };
      const existing = await idsWithTitle(title);
      const decision = decideListing({ coin, firstFundingMs, now, openLadders: open, alreadyDrafted: existing.length > 0 });

      if (decision.action === 'skip' && decision.reason === 'already-drafted') {
        // The earlier cycle made the draft but did not finish (a failed ping, a failed
        // state write or a failed read). Send the ping again: a duplicate beats a lost one.
        result.notDrafted.push({ coin, reason: decision.reason });
        // Past the arm cutoff the "arm before" ping would mislead: mark the coin as handled.
        if (now > entryMs - LISTING_MIN_LEAD_MS || (await ping(listingShortAlertMessage(sig, existing[0], validateEnv().COCKPIT_BASE_URL)))) handled.push(coin);
        else result.errors.push(`${coin}: draft ${existing[0].slice(0, 8)} exists but the Discord ping FAILED: the next cycle sends it again`);
        continue;
      }
      if (decision.action === 'skip' && decision.reason === 'cap' && now <= entryMs - LISTING_MIN_LEAD_MS) {
        // A slot can still free before the entry time: decide this coin again next cycle.
        result.waiting.push(coin);
        continue;
      }
      if (decision.action === 'skip') {
        const reason = decision.reason === 'unsupported-name' ? 'unsupported-name' : 'missed';
        result.notDrafted.push({ coin, reason });
        // An old coin that only now reads as new (a rename) is not news: no ping.
        const old = now > entryMs + LISTING_HOLD_MS;
        if (!old && !(await ping(listingShortSkipMessage(coin, reason)))) result.errors.push(`${coin} not drafted: the Discord ping FAILED`);
        handled.push(coin);
        continue;
      }

      const ladderId = await createLadder(buildListingShortLadderPlan(sig));
      // Two overlapping cycles can both pass the dedupe read. Insert first, read second:
      // the later insert always sees the earlier row, and only the earliest row stays.
      const twins = await idsWithTitle(title);
      if (twins.length > 1 && twins[0] !== ladderId) {
        result.notDrafted.push({ coin, reason: 'already-drafted' });
        if (!(await archiveLadder(ladderId))) result.errors.push(`${coin}: duplicate draft ${ladderId.slice(0, 8)} was not archived: archive it by hand`);
        continue; // the next cycle takes the already-drafted path and marks the coin as handled
      }
      result.drafted.push({ coin, ladderId });
      open += 1;
      // The ping is the product of this lane: a draft the operator never hears about
      // expires unarmed. On a failed send the coin stays unhandled and the next cycle retries.
      if (await ping(listingShortAlertMessage(sig, ladderId, validateEnv().COCKPIT_BASE_URL))) handled.push(coin);
      else result.errors.push(`${coin}: drafted ${ladderId.slice(0, 8)} but the Discord ping FAILED: the next cycle sends it again`);
    } catch (e) {
      const msg = `${coin}: ${errText(e)}`;
      result.errors.push(msg);
      console.warn(`[listing-short] ${msg}`);
    }
  }
  if (handled.length > 0) {
    try {
      await writeKnown([...known, ...handled], now);
    } catch (e) {
      // The title dedupe stops a second draft. A skipped coin is decided again next cycle.
      result.errors.push(errText(e));
    }
  }
  return result;
}
