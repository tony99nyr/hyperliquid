/**
 * skill:decision-ledger: the desk decision ledger and shadow log (migration 0054).
 *
 *   add      log one alert or setup, taken or not. Prints the row; persists with --write.
 *   resolve  replay the open rows on HL 1h candles and store each finished shadow trade,
 *            and copy the realised R of each armed ladder. Persists with --write.
 *   report   per setup type: attempts, mean R, benchmark, calibration and the verdict.
 *
 * ADVISORY ONLY. No command here can open, arm, fire or change an order.
 */

import { line, header, parseArgs, requireString, run } from './_skill-runtime';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import {
  HOUR_MS, SHADOW_HOLD_MS, laneReport, ledgerRowProblems, parsePanelProbs, resolveShadowTrade, triggerHourCandle,
  type LedgerDecision, type NewLedgerRow, type PathCandle,
} from '@/lib/skills/decision-ledger-business-logic';
import { insertLedgerRow, listLedgerRows, realisedRByLadder, saveRealisedR, saveShadowResult } from '@/lib/skills/decision-ledger-service';

type Args = Record<string, string | boolean>;
const text = (args: Args, key: string): string | null => (typeof args[key] === 'string' ? (args[key] as string).trim() : null);

function time(args: Args, key: string, fallback?: number): number | null {
  const raw = text(args, key);
  if (raw == null) return fallback ?? null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error(`Invalid --${key} time: ${raw}`);
  return ms;
}

function num(args: Args, key: string): number {
  const value = Number(requireString(args, key));
  if (!Number.isFinite(value)) throw new Error(`--${key} must be a number`);
  return value;
}

async function add(args: Args): Promise<void> {
  const side = requireString(args, 'side');
  const decision = requireString(args, 'decision');
  const entryKind = text(args, 'entry-kind') ?? 'at-trigger';
  if (side !== 'long' && side !== 'short') throw new Error('--side must be long or short');
  if (!['armed', 'declined', 'shadow'].includes(decision)) throw new Error('--decision must be armed, declined or shadow');
  if (entryKind !== 'at-trigger' && entryKind !== 'resting') throw new Error('--entry-kind must be at-trigger or resting');
  const p = text(args, 'p2r');
  const row: NewLedgerRow = {
    setupType: requireString(args, 'setup'), coin: requireString(args, 'coin').toUpperCase(), side,
    source: text(args, 'source') ?? 'manual', catalyst: requireString(args, 'catalyst'),
    catalystAtMs: time(args, 'catalyst-at'), triggerAtMs: time(args, 'trigger-at', Date.now())!,
    entryKind, entryPx: num(args, 'entry'), stopPx: num(args, 'stop'), decision: decision as LedgerDecision,
    reason: requireString(args, 'reason'), pPlus2r: p == null ? null : Number(p),
    panelProbs: parsePanelProbs(text(args, 'panel') ?? ''), ladderId: text(args, 'ladder'), notes: text(args, 'notes'),
  };
  const problems = ledgerRowProblems(row, Date.now());
  if (problems.length) throw new Error(`The row is not valid:\n- ${problems.join('\n- ')}`);
  const id = args['write'] === true ? await insertLedgerRow(row) : null;
  console.log(JSON.stringify({ written: id != null, id, row }, null, 2));
  if (id == null) line('Dry run. Add --write to store the row.');
}

async function resolve(args: Args): Promise<void> {
  const write = args['write'] === true;
  const now = Date.now();
  const rows = await listLedgerRows(text(args, 'setup') ?? undefined);
  header(`Shadow trades (${write ? 'write' : 'dry run'})`);
  for (const row of rows.filter((item) => item.resolvedAt == null)) {
    const end = Math.min(now, row.triggerAtMs + 2 * SHADOW_HOLD_MS + HOUR_MS);
    const candles = await fetchCandles(row.coin, '1h', row.triggerAtMs - HOUR_MS, end);
    if (candles.error || candles.stale) { line(`${row.id.slice(0, 8)} ${row.coin} ${row.side}: candles unreadable (${candles.error ?? 'stale'}), left open`); continue; }
    const toPath = (c: { timestamp: number; open: number; high: number; low: number; close: number }): PathCandle => ({ t: c.timestamp, o: c.open, h: c.high, l: c.low, c: c.close });
    const hourStart = Math.floor(row.triggerAtMs / HOUR_MS) * HOUR_MS;
    let path: PathCandle[] = candles.candles.map(toPath);
    if (hourStart < row.triggerAtMs) {
      // A mid-hour trigger: build its first candle from 15m candles, so prices from before the trigger do not count.
      const quarters = await fetchCandles(row.coin, '15m', hourStart, hourStart + HOUR_MS);
      const lead = quarters.error || quarters.stale ? null : triggerHourCandle(row.triggerAtMs, quarters.candles.map(toPath));
      if (!lead) { line(`${row.id.slice(0, 8)} ${row.coin} ${row.side}: the trigger hour is unreadable on 15m candles, left open`); continue; }
      path = [lead, ...path.filter((candle) => candle.t !== hourStart)];
    }
    const result = resolveShadowTrade(row.shadow, path, now);
    if (result.status === 'open') { line(`${row.id.slice(0, 8)} ${row.coin} ${row.side}: open${result.note ? ` (${result.note})` : ''}`); continue; }
    line(`${row.id.slice(0, 8)} ${row.coin} ${row.side}: ${result.outcome}${result.r == null ? '' : ` ${result.r.toFixed(2)}R, best ${result.mfeR?.toFixed(2)}R, +2R ${result.hit2r ? 'reached' : 'not reached'}`}`);
    if (write) await saveShadowResult(row.id, result);
  }
  const armed = rows.filter((row) => row.decision === 'armed' && row.ladderId && row.realizedR == null);
  const realised = await realisedRByLadder(armed.map((row) => row.ladderId!));
  for (const row of armed) {
    const r = realised.get(row.ladderId!);
    if (r == null) continue;
    line(`${row.id.slice(0, 8)} ${row.coin} ${row.side}: realised ${r.toFixed(2)}R (ladder ${row.ladderId!.slice(0, 8)})`);
    if (write) await saveRealisedR(row.id, r);
  }
  if (!write) line('Dry run. Add --write to store the results.');
}

async function report(args: Args): Promise<void> {
  const rows = await listLedgerRows(text(args, 'setup') ?? undefined);
  const fmt = (value: number | null): string => (value == null ? 'n/a' : `${value.toFixed(2)}R`);
  for (const setup of [...new Set(rows.map((row) => row.setupType))].sort()) {
    const r = laneReport(setup, rows);
    header(`${setup}: ${r.verdict}`);
    line(r.reason);
    line(`attempts ${r.attempts} mean ${fmt(r.meanR)} | taken ${r.taken.n} mean ${fmt(r.taken.meanR)} | benchmark ${r.benchmark.n} mean ${fmt(r.benchmark.meanR)} | declined ${r.declined.n} mean ${fmt(r.declined.meanR)} | open ${r.open}`);
    for (const c of r.calibration.filter((item) => item.n > 0)) {
      line(`  ${c.who}: n ${c.n}, Brier ${c.brier?.toFixed(3)}, base rate ${((c.baseRate ?? 0) * 100).toFixed(0)}% (Brier ${c.brierBase?.toFixed(3)}), ${c.beatsBase ? 'beats' : 'does not beat'} the base rate`);
    }
  }
  if (rows.length === 0) line('The ledger has no rows.');
}

run(async () => {
  const command = process.argv[2];
  const args = parseArgs(process.argv.slice(3));
  if (command === 'add') await add(args);
  else if (command === 'resolve') await resolve(args);
  else if (command === 'report') await report(args);
  else throw new Error('Use `skill:decision-ledger add|resolve|report`.');
});
