/**
 * listing-short drafter (I/O): the live expression of the listing-distribution candidate.
 * One cycle, only with the drafter flag on:
 *   1. Archive this drafter's drafts that can no longer enter.
 *   2. Read the perp universe and the stored list of coins already handled. The first run
 *      stores the whole universe and drafts nothing, so only a perp listed AFTER the
 *      enable date can become a draft.
 *   3. For each coin not yet handled: read its first funding hour. With none yet, look
 *      again next cycle. Else draft ONE low-size LIVE ladder (or record why not), ping
 *      Discord, and mark the coin as handled.
 *
 * DRAFT only: the operator arms. The cycle never arms, fires, disarms or closes anything.
 * Fail closed: a failed read drafts nothing. The stored list is written AFTER the draft,
 * and the title is the dedupe key, so a failed write can never make a second draft.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { fetchPerpMeta } from '@/lib/hyperliquid/hyperliquid-info-service';
import { fetchFirstFundingTime } from '@/lib/hyperliquid/candle-service';
import { sendDiscord, isDiscordConfigured } from '@/lib/infrastructure/notify/discord-notify';
import { validateEnv } from '@/lib/env/env';
import { archiveLadder, createLadder, listLaddersWithRungs } from './ladder-service';
import {
  LISTING_HOLD_MS,
  LISTING_MAX_PROBES_PER_CYCLE,
  buildListingShortLadderPlan,
  decideListing,
  isStaleListingDraft,
  listingEntryMs,
  listingShortAlertMessage,
  listingShortSkipMessage,
  listingShortTitle,
  newListings,
  openListingLadders,
  parseKnownCoins,
  serialiseKnownCoins,
  type ListingSkipReason,
} from './listing-short-alert-business-logic';

export interface ListingShortAlertResult {
  /** True on the run that stored the universe for the first time. */
  seeded?: boolean;
  newCoins: string[];
  /** New coins with no funding row yet: the next cycle looks again. */
  waiting: string[];
  drafted: Array<{ coin: string; ladderId: string }>;
  notDrafted: Array<{ coin: string; reason: ListingSkipReason }>;
  archivedStale: string[];
  errors: string[];
}

const DISCORD_NAME = 'HL Listing Desk';
const STATE_SOURCE = 'listing-short';
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const stateRows = () => getServiceRoleClient().from('scout_heartbeat');

async function readKnown(): Promise<string[] | null> {
  const { data, error } = await stateRows().select('detail').eq('source', STATE_SOURCE).maybeSingle();
  if (error) throw new Error(`listing-short state read failed: ${error.message}`);
  const detail = (data as { detail: string | null } | null)?.detail ?? null;
  const known = parseKnownCoins(detail);
  // A row that exists but does not parse must not re-seed: that would hide a listing.
  if (data && !known) throw new Error('listing-short state row is unreadable: fix or delete it');
  return known;
}

async function writeKnown(known: Iterable<string>, now: number): Promise<void> {
  const { error } = await stateRows().upsert(
    { source: STATE_SOURCE, detail: serialiseKnownCoins(known), status: 'ok', last_tick_at: new Date(now).toISOString() },
    { onConflict: 'source' },
  );
  if (error) throw new Error(`listing-short state write failed: ${error.message}`);
}

/** The ids of every ladder with this exact title, in any status (archived included). */
async function idsWithTitle(title: string): Promise<string[]> {
  const { data, error } = await getServiceRoleClient().from('ladders').select('id').eq('title', title);
  if (error) throw new Error(`listing-short dedupe read failed: ${error.message}`);
  return (data ?? []).map((row) => String((row as { id: string }).id));
}

async function ping(message: string, result: ListingShortAlertResult, what: string): Promise<void> {
  if (!isDiscordConfigured()) return;
  const sent = await sendDiscord(message, DISCORD_NAME).catch(() => false);
  if (!sent) result.errors.push(`${what}: the Discord ping FAILED`);
}

/** Run one listing-short cycle. Reads and DRAFT writes only: never arms or fires. */
export async function runListingShortAlertCycle(now: number = Date.now()): Promise<ListingShortAlertResult> {
  const result: ListingShortAlertResult = { newCoins: [], waiting: [], drafted: [], notDrafted: [], archivedStale: [], errors: [] };

  const ladders = [...(await listLaddersWithRungs('draft')), ...(await listLaddersWithRungs('armed'))];
  for (const l of ladders) {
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
    await writeKnown(universe.map((a) => a.name), now);
    return { ...result, seeded: true };
  }
  const known = new Set(stored);
  result.newCoins = newListings(universe, known);
  if (result.newCoins.length === 0) return result;

  let open = openListingLadders(ladders, now);
  const handled: string[] = [];
  for (const coin of result.newCoins.slice(0, LISTING_MAX_PROBES_PER_CYCLE)) {
    try {
      const firstFundingMs = await fetchFirstFundingTime(coin);
      if (firstFundingMs === null) {
        result.waiting.push(coin);
        continue;
      }
      const title = listingShortTitle(coin, listingEntryMs(firstFundingMs));
      const alreadyDrafted = (await idsWithTitle(title)).length > 0;
      const decision = decideListing({ coin, firstFundingMs, now, openLadders: open, alreadyDrafted });
      if (decision.action === 'skip') {
        result.notDrafted.push({ coin, reason: decision.reason });
        // An old coin that only now reads as new (a rename) is not news: no ping.
        const stale = decision.reason === 'missed' && now > listingEntryMs(firstFundingMs) + LISTING_HOLD_MS;
        if (decision.reason !== 'already-drafted' && !stale) await ping(listingShortSkipMessage(coin, decision.reason), result, `${coin} not drafted`);
        handled.push(coin);
        continue;
      }
      const sig = { coin, firstFundingMs, maxLeverage: universe.find((a) => a.name === coin)?.maxLeverage };
      const ladderId = await createLadder(buildListingShortLadderPlan(sig));
      // Two overlapping cycles can both pass the dedupe read. Insert first, read second:
      // each then sees both rows, and every one but the lowest id archives its own draft.
      const twins = (await idsWithTitle(title)).sort();
      if (twins.length > 1 && twins[0] !== ladderId) {
        await archiveLadder(ladderId);
        result.notDrafted.push({ coin, reason: 'already-drafted' });
        handled.push(coin);
        continue;
      }
      result.drafted.push({ coin, ladderId });
      open += 1;
      handled.push(coin);
      // The ping is the product of this lane: a draft the operator never hears about
      // expires unarmed. A failed send is reported in the cron response.
      await ping(listingShortAlertMessage(sig, ladderId, validateEnv().COCKPIT_BASE_URL), result, `${coin}: drafted ${ladderId.slice(0, 8)} but`);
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
