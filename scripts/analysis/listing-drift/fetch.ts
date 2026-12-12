/**
 * Fetch the inputs of the post-listing drift study. READ-ONLY Hyperliquid info calls.
 * Run from the main checkout root (the data folder is not in git):
 *   npx tsx --tsconfig tsconfig.scripts.json <path>/scripts/analysis/listing-drift/fetch.ts
 * Output: data/backups/hyperliquid-study/listing-drift/{manifest,bars4h-<coin>,bars1d-<coin>,funding-<coin>}.json
 * Hyperliquid keeps the last 5000 candles of an interval, so 4h bars reach back about 833 days.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { STUDY_CACHE_ROOT, cachedJson, hlCandles, hlFirstFunding, hlFundingHistory, hlInfo } from '../../_study-io';

const FROM = Date.UTC(2024, 8, 1);
const DAY = 86_400_000;
const WINDOW_DAYS = 45;
const OUT = path.join(STUDY_CACHE_ROOT, 'listing-drift');
const PANEL = path.join(STUDY_CACHE_ROOT, 'htf-replay');

interface Listing { coin: string; delisted: boolean; firstFunding: number | null; bars4h: number; bars1d: number; fundingRows: number; lastBar: number | null; error?: string }

class NoFundingYet extends Error {}

async function firstFunding(coin: string): Promise<number | null> {
  try {
    const raw = JSON.parse(await readFile(path.join(PANEL, `v2-firstfunding-${coin}.json`), 'utf8')) as { value?: number | null };
    if (typeof raw.value === 'number') return raw.value;
  } catch { /* not in the panel: ask Hyperliquid */ }
  // Do not cache a null: a new perp has no funding row in its first hour.
  try {
    return await cachedJson(OUT, `firstfunding-${coin}.json`, async () => {
      const first = await hlFirstFunding(coin);
      if (first === null) throw new NoFundingYet();
      return first;
    });
  } catch (error) {
    if (error instanceof NoFundingYet) return null;
    throw error;
  }
}

async function main(): Promise<void> {
  const now = Date.now();
  const meta = await hlInfo<{ universe: Array<{ name: string; isDelisted?: boolean }> }>({ type: 'meta' });
  const listings: Listing[] = [];
  for (const asset of meta.universe) {
    const row: Listing = { coin: asset.name, delisted: asset.isDelisted === true, firstFunding: null, bars4h: 0, bars1d: 0, fundingRows: 0, lastBar: null };
    try {
      row.firstFunding = await firstFunding(asset.name);
      if (row.firstFunding !== null && row.firstFunding >= FROM) {
        const start = row.firstFunding - DAY;
        const b4 = await cachedJson(OUT, `bars4h-${asset.name}.json`, () => hlCandles(asset.name, '4h', start, now));
        const b1 = await cachedJson(OUT, `bars1d-${asset.name}.json`, () => hlCandles(asset.name, '1d', start, now));
        const end = Math.min(now, row.firstFunding + WINDOW_DAYS * DAY);
        const f = await cachedJson(OUT, `funding-${asset.name}.json`, () => hlFundingHistory(asset.name, row.firstFunding as number, end));
        row.bars4h = b4.length; row.bars1d = b1.length; row.fundingRows = f.length;
        row.lastBar = b4.length ? b4[b4.length - 1].time : null;
      }
    } catch (error) { row.error = String(error); }
    listings.push(row);
    if (row.bars4h || row.error) console.log(`${row.coin} delisted=${row.delisted} first=${row.firstFunding} 4h=${row.bars4h} 1d=${row.bars1d} funding=${row.fundingRows} ${row.error ?? ''}`);
  }
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(OUT, 'manifest.json'), JSON.stringify({ fetchedAt: now, from: FROM, windowDays: WINDOW_DAYS, universe: meta.universe.length, listings }, null, 1));
  const kept = listings.filter((l) => l.bars4h > 0);
  console.log(`DONE universe=${meta.universe.length} listingsSince=${kept.length} delistedKept=${kept.filter((l) => l.delisted).length} errors=${listings.filter((l) => l.error).length}`);
}
main().catch((error) => { console.error(error); process.exit(1); });
