/** Reconcile the independent paper scorer against both frozen historical ledgers. */
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { updateDrafts, type Draft } from '../../../src/lib/scout/listing-distribution-business-logic';
import { cache, listed } from './inputs';

const dir = 'data/backups/hyperliquid-study/astra-round2';
const hour = 3600000;
for (const phase of ['is', 'oos']) {
  for (const cost of ['base', 'harsh'] as const) {
    const file = dir + '/' + phase + '-distribution' + (cost === 'base' ? '' : '-harsh') + '.json';
    const rows = JSON.parse(readFileSync(file, 'utf8')) as {
      coin: string;
      entry: number;
      exit: number;
      net: number;
      funding: number;
      stopped: boolean;
    }[];
    let delisted = 0;
    let netDelisted = 0;
    for (const r of rows) {
      const record = listed.find((l) => l.coin === r.coin)!;
      if (record.delisted) {
        delisted++;
        netDelisted += r.net;
      }
      const bars = cache<{ value: { timestamp: number; open: number; high: number; volume: number }[] }>(
        'listing-drift/bars4h-' + r.coin,
      ).value;
      const rates = cache<{ value: { time: number; fundingHourly: number }[] }>(
        'listing-drift/funding-' + r.coin,
      ).value;
      const entry = (Math.floor(record.firstFunding! / (4 * hour)) + 7) * 4 * hour;
      assert.equal(entry, r.entry);
      const d: Draft = {
        coin: r.coin,
        firstFunding: record.firstFunding!,
        entry,
        due: entry + 144 * hour,
        decidedAt: entry - hour,
        status: 'draft',
      };
      const data = {
        bars: new Map(bars.map((b) => [b.timestamp, b])),
        rates: new Map(rates.map((x) => [Math.floor(x.time / hour) * hour, x.fundingHourly])),
      };
      const got = updateDrafts([d], [], new Map([[r.coin, data]]), d.due).drafts[0].result![cost];
      assert.equal(got.at, r.exit);
      assert.equal(got.stopped, r.stopped);
      assert(Math.abs(got.funding - r.funding) < 1e-8 && Math.abs(got.net - r.net) < 1e-8, r.coin);
    }
    console.log(phase, cost, rows.length, 'matched, delisted', delisted, netDelisted.toFixed(2));
  }
}
