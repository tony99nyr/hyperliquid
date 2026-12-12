/** Local, forward-only paper drafts. The input folder is supplied by the operator. */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { getTradingMode } from '../src/lib/env/mode';
import { assertScoutPaperMode } from '../src/lib/scout/scout-execution-guard';
import {
  LANE,
  updateDrafts,
  type Draft,
  type ListingEvidence,
} from '../src/lib/scout/listing-distribution-business-logic';

const hour = 3_600_000;
const symbol = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const time = z.number().int().nonnegative();
const manifest = z.object({
  fetchedAt: time,
  listings: z.array(
    z.object({
      coin: symbol,
      firstFunding: time.nullable(),
    }),
  ),
});
const candles = z.object({
  savedAt: time,
  value: z.array(
    z.object({
      timestamp: time,
      open: z.number().positive(),
      high: z.number().positive(),
      volume: z.number().nonnegative(),
    }),
  ),
});
const funding = z.object({
  savedAt: time,
  value: z.array(z.object({ time, fundingHourly: z.number().finite() })),
});
const outcome = z.object({
  at: time,
  net: z.number(),
  funding: z.number(),
  stopped: z.boolean(),
  fill: z.number(),
  close: z.number(),
});
const journal = z.object({
  asOf: time,
  drafts: z.array(
    z.object({
      coin: symbol,
      firstFunding: time,
      entry: time,
      due: time,
      decidedAt: time,
      status: z.enum(['draft', 'missed', 'cap', 'halt']),
      result: z.object({ base: outcome, harsh: outcome }).optional(),
    }),
  ),
});

function read(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function load(folder: string, coin: string, now: number): ListingEvidence {
  const bars = candles.parse(read(join(folder, 'bars4h-' + coin + '.json')));
  const rates = funding.parse(read(join(folder, 'funding-' + coin + '.json')));
  if (bars.savedAt > now || rates.savedAt > now) throw new Error('Future evidence');
  const data: ListingEvidence = { bars: new Map(), rates: new Map() };
  for (const b of bars.value) {
    if (data.bars.has(b.timestamp)) throw new Error('Duplicate bar');
    // An unfinished candle may supply its open but never a stop touch.
    if (b.timestamp + 4 * hour <= bars.savedAt || b.timestamp + 4 * hour > now) data.bars.set(b.timestamp, b);
  }
  for (const r of rates.value) {
    const h = Math.floor(r.time / hour) * hour;
    if (data.rates.has(h) && data.rates.get(h) !== r.fundingHourly) throw new Error('Conflicting funding');
    if (r.time <= rates.savedAt) data.rates.set(h, r.fundingHourly);
  }
  return data;
}

function main() {
  if (process.env.SCOUT_LISTING_DRAFTS !== 'true') {
    console.log('Listing drafts off');
    return;
  }
  assertScoutPaperMode(getTradingMode());
  const folder = process.argv[2];
  if (!folder) throw new Error('Supply the local listing capture folder');
  const now = Date.now();
  const feed = manifest.parse(read(join(folder, 'manifest.json')));
  if (feed.fetchedAt > now || now - feed.fetchedAt > 4 * hour) throw new Error('Need a fresh manifest');
  // A perp with no funding settlement yet has no listing time. Skip it, do not stop the lane.
  const unlisted = feed.listings.filter((l) => l.firstFunding === null).map((l) => l.coin);
  if (unlisted.length) console.log('No first funding yet, skipped: ' + unlisted.join(', '));
  const listings = feed.listings.flatMap(({ coin, firstFunding }) => {
    if (firstFunding === null) return [];
    if (!firstFunding || firstFunding > feed.fetchedAt) throw new Error('Future listing time for ' + coin);
    return [{ coin, firstFunding }];
  });
  if (!listings.length || new Set(listings.map((l) => l.coin)).size !== listings.length)
    throw new Error('Invalid universe');
  const dir = join('data/backups/hyperliquid-study', LANE);
  mkdirSync(dir, { recursive: true });
  const history = readdirSync(dir)
    .filter((s) => /^\d{8}\.json$/.test(s))
    .sort();
  const last = history.length ? journal.parse(read(join(dir, history.at(-1)!))) : null;
  if (last && last.asOf > now) throw new Error('Clock moved backwards');
  const prior: Draft[] = last?.drafts ?? [];
  const evidence = new Map<string, ListingEvidence>();
  for (const d of prior) {
    if (d.status === 'draft' && !d.result && d.entry <= now) evidence.set(d.coin, load(folder, d.coin, now));
  }
  const result = updateDrafts(prior, listings, evidence, now);
  if (result.drafts.slice(prior.length).some((d) => d.status === 'draft' && d.entry <= Date.now())) {
    throw new Error('Draft deadline passed during scan. Run again to record misses.');
  }
  if (JSON.stringify(prior) !== JSON.stringify(result.drafts)) {
    const next = String(history.length + 1).padStart(8, '0') + '.json';
    writeFileSync(join(dir, next), JSON.stringify({ asOf: now, ...result }, null, 2), { flag: 'wx' });
  }
  console.log(
    JSON.stringify({ card: result.card, changes: result.drafts.filter((d, i) => d !== prior[i]) }, null, 2),
  );
}
main();
