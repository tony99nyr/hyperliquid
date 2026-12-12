/** Offline only. Reads named local caches. Never loads env or imports service I/O. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { normaliseAlphaFunding } from '../../../src/lib/backtest/calendar-alpha-data-business-logic';
import { ALPHA_VARIANTS, LOOKS, SLIPPAGE_BPS, weeklyBreadth, ALPHA_DAY, type DailySeries } from '../../../src/lib/backtest/calendar-alpha-signals-business-logic';
import { replayCalendarAlpha, type AlphaMarket } from '../../../src/lib/backtest/calendar-alpha-replay-business-logic';
import { alphaFailureReasons, summariseCalendarAlpha, type AlphaSummary } from '../../../src/lib/backtest/calendar-alpha-statistics-business-logic';

const ROOT = '/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study';
const OUTPUT = path.resolve('data/backups/hyperliquid-study/calendar-alpha');
const PLAN = 'docs/scout/ASTRA_ALPHA_PLAN_2026-12-12.md';
const SOURCE_FILES = ['data', 'signals', 'replay', 'statistics'].map((part) =>
  `src/lib/backtest/calendar-alpha-${part}-business-logic.ts`);
const phase = process.argv[2];
if (phase !== 'is' && phase !== 'oos') throw new Error('Usage: run.ts is|oos');
const start = Date.parse(phase === 'is' ? '2024-09-01' : '2025-07-08');
const end = Date.parse(phase === 'is' ? '2025-07-01' : '2026-10-24');
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const rawBars = z.array(z.object({ t: z.number(), o: z.string(), h: z.string(), l: z.string(), c: z.string(), v: z.string(), s: z.string(), i: z.literal('4h'), T: z.number() }));
const rawFunding = z.object({ value: z.array(z.object({ time: z.number(), fundingHourly: z.number() })) });
interface Cell { start: string; id: string; slippageBps: number; summary: AlphaSummary; tradesSha256: string; failures?: string[] }
interface Report {
  phase: string; breadth: { names: number; minVotes: number; maxVotes: number }; planSha256: string; codeSha256: string; sources: { path: string; sha256: string }[];
  start: string; end: string; variants: number; performanceCells: number; correctionLooks: number;
  iterations: number; seed: number; cells: Cell[];
}

async function main(): Promise<void> {
  const planSha256 = hash(await readFile(PLAN, 'utf8'));
  const codeSha256 = hash((await Promise.all([...SOURCE_FILES, 'src/lib/backtest/significance-business-logic.ts', 'scripts/analysis/calendar-alpha/run.ts']
    .map((file) => readFile(file, 'utf8')))).join('\n'));
  const sources: Report['sources'] = [];
  const markets: AlphaMarket[] = [];
  for (const coin of ['BTC', 'ETH', 'SOL', 'HYPE'] as const) {
    const barPath = path.join(ROOT, 'htf-entry-delay', `${coin}_4h.json`);
    const fundingPath = path.join(ROOT, 'spot-perp-carry', `funding-${coin}.json`);
    const [barText, fundingText] = await Promise.all([readFile(barPath, 'utf8'), readFile(fundingPath, 'utf8')]);
    sources.push({ path: barPath, sha256: hash(barText) }, { path: fundingPath, sha256: hash(fundingText) });
    const bars = rawBars.parse(JSON.parse(barText)).filter((r) => r.t < end);
    if (bars.some((r) => r.s !== coin || r.T !== r.t + ALPHA_DAY / 6 - 1)) {
      throw new Error(`Wrong instrument or interval for ${coin}`);
    }
    const funding = rawFunding.parse(JSON.parse(fundingText)).value.filter((r) => r.time < end);
    markets.push({ coin, bars: bars.map((b) => ({
      time: b.t, open: Number(b.o), high: Number(b.h), low: Number(b.l),
      close: Number(b.c), volume: Number(b.v),
    })), funding: normaliseAlphaFunding(funding) });
  }
  const panelHash = createHash('sha256');
  async function panelFile(name: string): Promise<unknown> {
    const raw = await readFile(path.join(ROOT, 'htf-replay', name), 'utf8');
    panelHash.update(name).update(raw);
    return JSON.parse(raw);
  }
  const names = z.object({ value: z.array(z.object({ name: z.string().regex(/^[a-zA-Z0-9]+$/) })) })
    .parse(await panelFile('v2-meta.json')).value;
  const daily = z.object({ value: z.array(z.object({ time: z.number(), close: z.number() })) });
  const series: DailySeries[] = [];
  for (const { name } of names) {
    const firstFunding = z.object({ value: z.number() })
      .parse(await panelFile(`v2-firstfunding-${name}.json`)).value;
    const bars = daily.parse(await panelFile(`v2-bars-${name}-1640995200000-1792800000000.json`)).value;
    series.push({ coin: name, firstFunding, bars: bars.filter((b) =>
      b.time >= start - 8 * ALPHA_DAY && b.time < end && b.time >= firstFunding) });
  }
  sources.push({ path: path.join(ROOT, 'htf-replay'), sha256: panelHash.digest('hex') });
  const breadth = weeklyBreadth(series);
  const votes: number[] = [];
  for (let t = start; t < end; t += ALPHA_DAY) {
    const row = breadth.get(t);
    if (!row) throw new Error(`Missing breadth on ${t}`);
    votes.push(row.votes);
  }
  let prior: Report | null = null;
  if (phase === 'oos') {
    prior = JSON.parse(await readFile(path.join(OUTPUT, 'screen-is.json'), 'utf8')) as Report;
    if (prior.phase !== 'is' || prior.planSha256 !== planSha256 || prior.codeSha256 !== codeSha256 ||
      JSON.stringify(prior.sources) !== JSON.stringify(sources)) {
      throw new Error('IS freeze differs from OOS inputs, plan or code');
    }
  }
  const cells: Cell[] = [];
  for (const variant of ALPHA_VARIANTS) {
    const from = variant.family === 'activity' ? Math.max(start, Date.parse('2025-01-01')) : start;
    for (const slippageBps of SLIPPAGE_BPS) {
      const replay = replayCalendarAlpha(markets, variant, from, end, slippageBps, breadth);
      const summary = summariseCalendarAlpha(replay, from, end);
      const cell: Cell = { start: new Date(from).toISOString(), id: variant.id, slippageBps, summary, tradesSha256: hash(JSON.stringify(replay.trades)) };
      if (prior) {
        const matched = prior.cells.find((c) => c.id === variant.id && c.slippageBps === slippageBps);
        if (!matched) throw new Error('Missing IS cell');
        cell.failures = alphaFailureReasons(matched.summary, summary);
      }
      cells.push(cell);
    }
  }
  const report: Report = { phase: phase!, planSha256, codeSha256, sources,
    start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    breadth: { names: names.length, minVotes: Math.min(...votes), maxVotes: Math.max(...votes) },
    variants: ALPHA_VARIANTS.length, performanceCells: cells.length, correctionLooks: LOOKS, iterations: 20_000, seed: 20261212, cells };
  await mkdir(OUTPUT, { recursive: true });
  const text = JSON.stringify({ ...report, cells: [] }, null, 2).replace('"cells": []',
    '"cells": [\n    ' + cells.map((cell) => JSON.stringify(cell)).join(',\n    ') + '\n  ]') + '\n';
  if (Buffer.byteLength(text) > 400_000) throw new Error('Result too large');
  await writeFile(path.join(OUTPUT, `screen-${phase}.json`), text);
  for (const cell of cells) {
    const s = cell.summary;
    console.log(`${cell.id} slip=${cell.slippageBps} n=${s.n} mean=${s.meanR?.toFixed(4)}R ` +
      `USD/mo=${s.usdPerMonth.toFixed(2)} DD=${s.drawdownUsd.toFixed(2)} ` +
      `correctedLow=${s.correctedLowerR?.toFixed(4)} ${cell.failures?.join('; ') ?? ''}`);
  }
}

main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
