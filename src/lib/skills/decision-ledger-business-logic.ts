/**
 * decision-ledger: PURE shadow-trade resolution and probability scoring (fixture-tested).
 *
 * The decision ledger (migration 0054) holds one row for each alert and eligible setup,
 * taken or not. This module answers two questions with no I/O:
 *  1. What did the mechanical shadow trade of a row return, in R? (`resolveShadowTrade`)
 *  2. Do the stated probabilities of +2R beat the base rate? (`calibration`, `laneVerdict`)
 *
 * The shadow exit rule `swing4h-v1` is FROZEN (LADDER_DESK_PLAYBOOK, "Tail lane
 * contract"): no bank, no target, a stop that trails closed 4h swing structure, and a
 * hold of at most 14 days. A change of the rule needs a new rule name, so old rows keep
 * the rule that scored them.
 */

import type { LadderSide } from '@/lib/ladder/ladder-types';

export type LedgerDecision = 'armed' | 'declined' | 'shadow';
export type EntryKind = 'at-trigger' | 'resting';
export type ShadowOutcome = 'no_entry' | 'stopped' | 'time_exit';

export const HOUR_MS = 3_600_000;
export const SHADOW_HOLD_MS = 14 * 24 * HOUR_MS;
/** Round-trip cost as a fraction of notional (fees and slippage), from the contract study. */
export const DEFAULT_SHADOW_COST_FRAC = 0.0018;
/** A 4h bar is a swing when its extreme is beyond this many bars on each side. */
const SWING_SPAN = 2;
const BAR_MS = 4 * HOUR_MS;

/** One completed 1h candle. `t` is the open time in epoch ms. */
export interface PathCandle { t: number; o: number; h: number; l: number; c: number }

export interface ShadowInput {
  side: LadderSide;
  entryKind: EntryKind;
  entryPx: number;
  stopPx: number;
  triggerAtMs: number;
  costFrac?: number;
  holdMs?: number;
}

export interface ShadowResult {
  /** `open`: the candles do not yet decide the trade. Nothing else is set. */
  status: 'open' | 'resolved';
  outcome: ShadowOutcome | null;
  entryAtMs: number | null;
  exitAtMs: number | null;
  exitPx: number | null;
  /** Net R after the round-trip cost. Null for `no_entry`. */
  r: number | null;
  /** Best excursion in R before the exit (gross). */
  mfeR: number | null;
  hit2r: boolean | null;
  note: string | null;
}

const OPEN = (note: string | null = null): ShadowResult =>
  ({ status: 'open', outcome: null, entryAtMs: null, exitAtMs: null, exitPx: null, r: null, mfeR: null, hit2r: null, note });

/** One completed 4h bar. `t` is the open time in epoch ms. */
export interface Bar4h { t: number; h: number; l: number; c: number }

/** The trailing stop from confirmed 4h swings. It only tightens, and it never moves to
 *  the wrong side of the last 4h close (such a stop would be an instant exit). The live
 *  ladder trail (`moveTo: 'swing4h'`) calls this same function, so the live exit and the
 *  shadow exit are one rule. */
export function trailedStop(side: LadderSide, stop: number, bars: Bar4h[]): number {
  const last = bars.at(-1);
  if (!last) return stop;
  let next = stop;
  for (let i = SWING_SPAN; i < bars.length - SWING_SPAN; i += 1) {
    const near = [...bars.slice(i - SWING_SPAN, i), ...bars.slice(i + 1, i + 1 + SWING_SPAN)];
    if (side === 'long') {
      const level = bars[i].l;
      if (near.every((bar) => bar.l > level) && level > next && level < last.c) next = level;
    } else {
      const level = bars[i].h;
      if (near.every((bar) => bar.h < level) && level < next && level > last.c) next = level;
    }
  }
  return next;
}

/**
 * Replay one ledger row on completed 1h candles. Conservative sequencing: inside one
 * candle the stop is checked before any favourable excursion counts, and the candle that
 * fills a resting entry earns no excursion. A gap in the candles leaves the row open: a
 * missing hour must never be read as "the stop held".
 */
export function resolveShadowTrade(input: ShadowInput, candles: PathCandle[], nowMs: number): ShadowResult {
  const { side, entryPx, stopPx } = input;
  const dir = side === 'long' ? 1 : -1;
  const risk = (entryPx - stopPx) * dir;
  if (!(entryPx > 0) || !(stopPx > 0) || !(risk > 0)) throw new Error('shadow trade: the stop must be on the loss side of a positive entry');
  const holdMs = input.holdMs ?? SHADOW_HOLD_MS;
  const costR = ((input.costFrac ?? DEFAULT_SHADOW_COST_FRAC) * entryPx) / risk;

  // The path starts with the hour that holds the trigger. When the trigger is inside that
  // hour, the candle also holds prices from before the trigger: it can stop the trade (or
  // fill a resting entry), and it earns no excursion. Dropping it would hide a stop.
  const firstT = Math.floor(input.triggerAtMs / HOUR_MS) * HOUR_MS;
  const partialFirst = firstT < input.triggerAtMs;
  const path = candles
    .filter((candle) => candle.t >= firstT && candle.t + HOUR_MS <= nowMs)
    .sort((a, b) => a.t - b.t);
  if (path.length === 0) return OPEN();
  if (path[0].t !== firstT) return OPEN('candle gap at the trigger');

  let entryAtMs: number | null = input.entryKind === 'at-trigger' ? input.triggerAtMs : null;
  let stop = stopPx;
  let mfeR = 0;
  let hit2r = false;
  const bars: Bar4h[] = [];
  let bucket: PathCandle[] = [];
  const done = (outcome: ShadowOutcome, exitAtMs: number, exitPx: number): ShadowResult => ({
    status: 'resolved', outcome, entryAtMs, exitAtMs, exitPx,
    r: ((exitPx - entryPx) * dir) / risk - costR, mfeR, hit2r, note: null,
  });

  for (let i = 0; i < path.length; i += 1) {
    const candle = path[i];
    if (i > 0 && candle.t !== path[i - 1].t + HOUR_MS) return OPEN('candle gap');
    const partial = i === 0 && partialFirst;
    let entryCandle = partial;
    if (entryAtMs == null) {
      if (candle.t >= input.triggerAtMs + holdMs) {
        return { status: 'resolved', outcome: 'no_entry', entryAtMs: null, exitAtMs: null, exitPx: null, r: null, mfeR: null, hit2r: null, note: null };
      }
      if (!(candle.l <= entryPx && candle.h >= entryPx)) continue;
      entryAtMs = candle.t;
      entryCandle = true;
    }
    const end = candle.t + HOUR_MS;
    // 1) The stop. A resting entry cannot gap through its own stop on the fill candle.
    const gapped = !entryCandle && (candle.o - stop) * dir <= 0;
    if (gapped) return done('stopped', candle.t, candle.o);
    if ((side === 'long' ? candle.l : candle.h) * dir <= stop * dir) return done('stopped', end, stop);
    // 2) Favourable excursion (none on the fill candle of a resting entry).
    if (!entryCandle) {
      const best = ((side === 'long' ? candle.h : candle.l) - entryPx) * dir / risk;
      if (best > mfeR) mfeR = best;
      if (best >= 2) hit2r = true;
    }
    // 3) The time exit.
    if (end >= entryAtMs + holdMs) return done('time_exit', end, candle.c);
    // 4) Trail on each closed 4h bar that has all four of its hours after the trigger.
    if (!partial) bucket.push(candle);
    if (end % BAR_MS === 0) {
      if (bucket.length === 4 && bucket[0].t % BAR_MS === 0) {
        bars.push({ t: bucket[0].t, h: Math.max(...bucket.map((c) => c.h)), l: Math.min(...bucket.map((c) => c.l)), c: candle.c });
        stop = trailedStop(side, stop, bars);
      }
      bucket = [];
    }
  }
  return OPEN();
}

// ---------------------------------------------------------------------------
// Probability scoring
// ---------------------------------------------------------------------------

export interface LedgerRow {
  id: string;
  setupType: string;
  coin: string;
  side: LadderSide;
  decision: LedgerDecision;
  triggerAtMs: number;
  pPlus2r: number | null;
  panelProbs: Record<string, number>;
  shadowOutcome: ShadowOutcome | null;
  shadowR: number | null;
  shadowHit2r: boolean | null;
  realizedR: number | null;
}

export interface Calibration {
  who: string;
  n: number;
  /** Mean squared error of the stated probabilities. Lower is better. */
  brier: number | null;
  /** The share of the scored rows that reached +2R. */
  baseRate: number | null;
  /** The Brier score of always stating the base rate. */
  brierBase: number | null;
  beatsBase: boolean | null;
}

const isProb = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

export function calibrationOf(who: string, pairs: Array<{ p: number; hit: boolean }>): Calibration {
  const n = pairs.length;
  if (n === 0) return { who, n, brier: null, baseRate: null, brierBase: null, beatsBase: null };
  const brier = pairs.reduce((sum, pair) => sum + (pair.p - (pair.hit ? 1 : 0)) ** 2, 0) / n;
  const baseRate = pairs.filter((pair) => pair.hit).length / n;
  const brierBase = baseRate * (1 - baseRate);
  return { who, n, brier, baseRate, brierBase, beatsBase: brier < brierBase };
}

/** Calibration of the desk probability (`desk`) and of each panel reviewer. A row counts
 *  once its shadow trade entered and resolved: the hit is always the shadow path's +2R. */
export function calibration(rows: LedgerRow[]): Calibration[] {
  const scored = rows.filter((row) => row.shadowHit2r != null);
  const byWho = new Map<string, Array<{ p: number; hit: boolean }>>([['desk', []]]);
  for (const row of scored) {
    const hit = row.shadowHit2r === true;
    if (isProb(row.pPlus2r)) byWho.get('desk')!.push({ p: row.pPlus2r, hit });
    for (const [who, p] of Object.entries(row.panelProbs)) {
      if (!isProb(p)) continue;
      (byWho.get(who) ?? byWho.set(who, []).get(who)!).push({ p, hit });
    }
  }
  return [...byWho.entries()].map(([who, pairs]) => calibrationOf(who, pairs));
}

export interface LaneBar { minAttempts: number; meanFloorR: number }
/** The pre-registered stop rule of the tail lane contract. */
export const TAIL_LANE_BAR: LaneBar = { minAttempts: 30, meanFloorR: -0.4 };

export interface LaneReport {
  setupType: string;
  /** Rows the desk took or shadowed, with a result: realised R when armed, else shadow R. */
  attempts: number;
  meanR: number | null;
  taken: { n: number; meanR: number | null };
  /** The mechanical benchmark: the shadow R of every resolved row, declined rows included. */
  benchmark: { n: number; meanR: number | null };
  declined: { n: number; meanR: number | null };
  open: number;
  calibration: Calibration[];
  verdict: 'COLLECT' | 'CONTINUE' | 'STOP';
  reason: string;
}

const mean = (values: number[]): number | null => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const finite = (value: number | null): value is number => value != null && Number.isFinite(value);

export function laneReport(setupType: string, all: LedgerRow[], bar: LaneBar = TAIL_LANE_BAR): LaneReport {
  const rows = all.filter((row) => row.setupType === setupType);
  // An armed row counts only with its realised R: a live campaign that is still open must
  // not enter the verdict through its hypothetical shadow exit.
  const attemptR = rows.filter((row) => row.decision !== 'declined')
    .map((row) => (row.decision === 'armed' ? row.realizedR : row.shadowR)).filter(finite);
  const takenR = rows.filter((row) => row.decision === 'armed').map((row) => row.realizedR).filter(finite);
  const benchR = rows.map((row) => row.shadowR).filter(finite);
  const declinedR = rows.filter((row) => row.decision === 'declined').map((row) => row.shadowR).filter(finite);
  const cal = calibration(rows);
  const desk = cal.find((item) => item.who === 'desk');
  const meanR = mean(attemptR);
  let verdict: LaneReport['verdict'] = 'CONTINUE';
  let reason = `mean ${meanR?.toFixed(2)}R at ${attemptR.length} attempts, and the stated probabilities beat the base rate`;
  if (attemptR.length < bar.minAttempts) {
    verdict = 'COLLECT';
    reason = `${attemptR.length} of ${bar.minAttempts} attempts: no verdict yet`;
  } else if (meanR != null && meanR < bar.meanFloorR) {
    verdict = 'STOP';
    reason = `mean ${meanR.toFixed(2)}R is below ${bar.meanFloorR}R at ${attemptR.length} attempts`;
  } else if (!desk || desk.n < bar.minAttempts) {
    // A few sharp forecasts must not carry a lane whose other rows state no probability.
    verdict = 'COLLECT';
    reason = `only ${desk?.n ?? 0} of ${bar.minAttempts} scored probabilities: state a probability of +2R on every row`;
  } else if (desk.beatsBase !== true) {
    verdict = 'STOP';
    reason = `the stated probabilities do not beat the base rate (Brier ${desk.brier?.toFixed(3)} against ${desk.brierBase?.toFixed(3)})`;
  }
  return {
    setupType, attempts: attemptR.length, meanR,
    taken: { n: takenR.length, meanR: mean(takenR) },
    benchmark: { n: benchR.length, meanR: mean(benchR) },
    declined: { n: declinedR.length, meanR: mean(declinedR) },
    open: rows.filter((row) => row.shadowOutcome == null).length,
    calibration: cal, verdict, reason,
  };
}

// ---------------------------------------------------------------------------
// Input validation for a new row
// ---------------------------------------------------------------------------

export interface NewLedgerRow {
  setupType: string;
  coin: string;
  side: LadderSide;
  source: string;
  catalyst: string;
  catalystAtMs: number | null;
  triggerAtMs: number;
  entryKind: EntryKind;
  entryPx: number;
  stopPx: number;
  decision: LedgerDecision;
  reason: string;
  pPlus2r: number | null;
  panelProbs: Record<string, number>;
  ladderId: string | null;
  notes: string | null;
}

/** Problems that make a new row unusable. An empty list means the row is valid. */
export function ledgerRowProblems(row: NewLedgerRow, nowMs: number): string[] {
  const problems: string[] = [];
  if (!row.setupType.trim()) problems.push('setup type is empty');
  if (!/^[A-Z0-9]{2,10}$/.test(row.coin)) problems.push(`coin '${row.coin}' is not an upper-case ticker`);
  if (!row.catalyst.trim()) problems.push('catalyst text is empty');
  if (!row.reason.trim()) problems.push('reason is empty');
  if (!Number.isFinite(row.triggerAtMs)) problems.push('trigger time is not a valid time');
  else if (row.triggerAtMs > nowMs + HOUR_MS) problems.push('trigger time is in the future: log the row when the setup triggers');
  if (row.catalystAtMs != null && !Number.isFinite(row.catalystAtMs)) problems.push('catalyst time is not a valid time');
  if (!(row.entryPx > 0) || !(row.stopPx > 0)) problems.push('entry and stop must be positive prices');
  else if (row.side === 'long' ? row.stopPx >= row.entryPx : row.stopPx <= row.entryPx) problems.push(`stop ${row.stopPx} is not on the loss side of a ${row.side} entry ${row.entryPx}`);
  if (row.pPlus2r != null && !isProb(row.pPlus2r)) problems.push('probability of +2R must be between 0 and 1');
  for (const [who, p] of Object.entries(row.panelProbs)) if (!isProb(p)) problems.push(`panel probability of '${who}' must be between 0 and 1`);
  if (row.decision === 'armed' && !row.ladderId) problems.push('an armed row needs the ladder id');
  return problems;
}

/** Parse `event=0.2,quant=0.15` into a reviewer-to-probability map. Throws on a bad pair. */
export function parsePanelProbs(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pair of text.split(',').map((part) => part.trim()).filter(Boolean)) {
    const [who, raw, ...rest] = pair.split('=');
    const p = Number(raw);
    if (!who?.trim() || raw === undefined || raw.trim() === '' || rest.length > 0 || !Number.isFinite(p)) throw new Error(`Bad panel probability '${pair}': use name=0.2`);
    out[who.trim()] = p;
  }
  return out;
}

const QUARTER_MS = HOUR_MS / 4;

/**
 * The first path candle of a MID-HOUR trigger, built from 15m candles. The 1h candle of
 * that hour holds prices from before the trigger, and a stop that traded before the
 * trigger must not stop the shadow trade. This candle starts at the 15m candle that holds
 * the trigger and ends with the hour, under the hour's open time. Returns null when a 15m
 * candle of that span is missing: the caller then leaves the row open.
 */
export function triggerHourCandle(triggerAtMs: number, quarters: PathCandle[]): PathCandle | null {
  const hourStart = Math.floor(triggerAtMs / HOUR_MS) * HOUR_MS;
  const from = Math.floor(triggerAtMs / QUARTER_MS) * QUARTER_MS;
  const span: PathCandle[] = [];
  for (let t = from; t < hourStart + HOUR_MS; t += QUARTER_MS) {
    const quarter = quarters.find((candle) => candle.t === t);
    if (!quarter) return null;
    span.push(quarter);
  }
  return { t: hourStart, o: span[0].o, h: Math.max(...span.map((c) => c.h)), l: Math.min(...span.map((c) => c.l)), c: span[span.length - 1].c };
}
