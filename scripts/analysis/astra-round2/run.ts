import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { normaliseAlphaFunding } from '../../../src/lib/backtest/calendar-alpha-data-business-logic';
import { cache, fingerprint, listed, snapshots } from './inputs';
import {
  HOUR,
  windows,
  listingReplay,
  settlementGrid,
  snapshotReplay,
  type Window,
  type Contract,
  type Bar,
  type Funding,
  type Panel,
} from './replay-business-logic';
import { candidates, grid, turnover, type Candle } from './signals-business-logic';
import { LOOKS, summary, verdict } from './results-business-logic';

const phase = process.argv[2];
if (phase !== 'is' && phase !== 'oos') throw new Error('Choose is or oos');
const out = 'data/backups/hyperliquid-study/astra-round2';
const train = phase === 'is';
const end = Date.parse('2026-12-12');
const listing = train
  ? { start: Date.parse('2024-09-01'), end: Date.parse('2025-04-01') }
  : { start: Date.parse('2025-04-08'), end };
const snapshot = train
  ? { start: Date.parse('2026-06-26'), end: Date.parse('2026-10-01') }
  : { start: Date.parse('2026-10-04'), end };
const sources = ['inputs', 'replay-business-logic', 'signals-business-logic', 'results-business-logic', 'run']
  .map((file) => 'scripts/analysis/astra-round2/' + file + '.ts')
  .concat([
    'docs/scout/ASTRA_ALPHA_PLAN_2026-12-12_round2.md',
    'src/lib/backtest/calendar-alpha-data-business-logic.ts',
    'src/lib/backtest/significance-business-logic.ts',
  ]);
const code = createHash('sha256');
for (const file of sources) code.update(readFileSync(file));
function rates(file: string) {
  return normaliseAlphaFunding(cache<{ value: { time: number; fundingHourly: number }[] }>(file).value);
}
const contracts: Contract[] = [];
for (const l of listed) {
  const bars = cache<{ value: Bar[] }>('listing-drift/bars4h-' + l.coin).value;
  const funding = rates('listing-drift/funding-' + l.coin);
  if (l.error || bars.length !== l.bars4h || !l.firstFunding) throw new Error('Bad manifest');
  const first = Math.floor(l.firstFunding / HOUR) * HOUR;
  const index = new Map(bars.filter((b) => b.timestamp < listing.end).map((b) => [b.timestamp, b]));
  if (index.size !== bars.filter((b) => b.timestamp < listing.end).length) throw new Error('Duplicate bar');
  contracts.push({ coin: l.coin, first, bars: index, rates: funding });
}
const panel: Panel = new Map();
const funding: Funding = new Map();
for (const [coin, series] of snapshots()) {
  const rows = series.filter((s) => s.time < snapshot.end);
  panel.set(coin, grid(rows));
  funding.set(coin, settlementGrid(rows, rates('spot-perp-carry/funding-' + coin)));
}
const busy = turnover(
  ['BTC', 'ETH', 'SOL'].map((coin) =>
    cache<Candle[]>('htf-entry-delay/' + coin + '_4h').filter((b) => b.t + 4 * HOUR <= snapshot.end),
  ),
);
const freeze = { source: code.digest('hex'), data: fingerprint() };
type Stats = ReturnType<typeof summary>;
interface Row {
  name: string;
  base: Stats;
  harsh: Stats;
  decision?: string;
}
const prior = train
  ? null
  : (JSON.parse(readFileSync(out + '/is.json', 'utf8')) as {
      freeze: typeof freeze;
      rows: Row[];
      phase: string;
    });
if (prior && (prior.phase !== 'is' || JSON.stringify(freeze) !== JSON.stringify(prior.freeze))) {
  throw new Error('IS inputs, code or plan changed');
}
const { rules, af } = candidates(panel, busy, snapshot.start, snapshot.end);
const names = [...Object.keys(windows), ...Object.keys(rules)];
if (names.length * 2 !== LOOKS) throw new Error('Wrong family size');
const rows: Row[] = [];
mkdirSync(out, { recursive: true });
for (const name of names) {
  const isListing = Object.hasOwn(windows, name);
  const period = isListing ? listing : snapshot;
  function analyse(harsh: boolean) {
    const result = isListing
      ? listingReplay(contracts, name as Window, period, harsh)
      : snapshotReplay(rules[name], panel, funding, period, harsh);
    const ledger = result.trades.map(({ marks: _marks, ...trade }) => trade);
    writeFileSync(out + '/' + phase + '-' + name + (harsh ? '-harsh' : '') + '.json', JSON.stringify(ledger));
    return summary(result, period, isListing);
  }
  const base = analyse(false),
    harsh = analyse(true);
  const match = prior?.rows.find((r) => r.name === name);
  if (prior && !match) throw new Error('Unmatched rule');
  const decision = match && verdict(match.base, match.harsh, base, harsh, name.startsWith('busy'));
  rows.push({ name, base, harsh, decision });
  console.log(
    name,
    base.n,
    base.mean?.toFixed(3),
    harsh.mean?.toFixed(3),
    base.exBest?.toFixed(3),
    base.tail?.toFixed(3),
    decision ?? '',
  );
}
console.log(freeze, af);
writeFileSync(
  out + '/' + phase + '.json',
  JSON.stringify({ phase, freeze, listing, snapshot, af, rows }, null, 2),
);
