import { mulberry32, percentile } from '../../../src/lib/backtest/significance-business-logic';
import { DAY, type Trade, type Replay, type Period } from './replay-business-logic';

export const LOOKS = 38;

export function drawdown(trades: Trade[]) {
  const changes = new Map<number, number>();
  for (const t of trades) {
    let previous = 0;
    for (const [time, net] of t.marks) {
      changes.set(time, (changes.get(time) ?? 0) + net - previous);
      previous = net;
    }
  }
  let peak = 0,
    cash = 0,
    dd = 0;
  for (const [, change] of [...changes].sort(([a], [b]) => a - b)) {
    cash += change;
    peak = Math.max(peak, cash);
    dd = Math.max(dd, peak - cash);
  }
  return dd;
}

export function summary(replay: Replay, period: Period, listing: boolean, draws = 30000) {
  const { start, end } = period;
  const { trades, blocked, missed } = replay;
  const risk = listing ? 30 : 10;
  const width = DAY * (listing ? 28 : 7);
  const blocks = Array.from({ length: Math.ceil((end - start) / width) }, (_, i) => ({
    n: 0,
    net: 0,
    days: Math.min(width, end - start - i * width) / DAY,
  }));
  const n = trades.length;
  const cohorts: Record<string, { n: number; net: number }> = {};
  const halves = [0, 0];
  for (const t of trades) {
    if (t.entry < start || t.exit >= end || t.exit < t.entry) throw new Error('Outside partition');
    const block = blocks[Math.floor((t.entry - start) / width)];
    block.n++;
    block.net += t.net;
    halves[Number(t.entry >= (start + end) / 2)] += t.net;
    const key = new Date(t.entry).toISOString().slice(0, listing ? 4 : 7);
    const cohort = (cohorts[key] ??= { n: 0, net: 0 });
    cohort.n++;
    cohort.net += t.net;
  }
  const sum = (k: 'net' | 'funding' | 'fees' | 'slip' | 'gross' | 'estimates' | 'stale') =>
    trades.reduce((s, t) => s + t[k], 0);
  const net = sum('net');
  const best = blocks.reduce((a, b) => (a.net >= b.net ? a : b));
  const avg = n ? net / n : 0;
  const means: number[] = [],
    monthly: number[] = [];
  const random = mulberry32(20261212);
  let hits = 0;
  for (let i = 0; n && i < draws; i++) {
    let total = 0,
      count = 0,
      days = 0;
    for (let j = 0; j < blocks.length; j++) {
      const block = blocks[Math.floor(random() * blocks.length)];
      total += block.net;
      count += block.n;
      days += block.days;
    }
    monthly.push((total * 30.4375) / days);
    if (!count) continue;
    means.push(total / count / risk);
    if (total / count - avg >= avg) hits++;
  }
  means.sort((a, b) => a - b);
  monthly.sort((a, b) => a - b);
  const tail = n ? (hits + 1) / (means.length + 1) : null;
  return {
    n,
    blocked,
    missed,
    net,
    mean: n ? avg / risk : null,
    dd: drawdown(trades),
    month: (net * 30.4375 * DAY) / (end - start),
    interval: n ? [percentile(monthly, 0.025), percentile(monthly, 0.975)] : null,
    tail,
    adjusted: tail == null ? null : Math.min(1, LOOKS * tail),
    low: n ? percentile(means, 0.05 / LOOKS) : null,
    occupied: blocks.filter((b) => b.n).length,
    exBest: n > best.n ? (net - best.net) / (n - best.n) / risk : null,
    halves,
    cohorts,
    blocks,
    gross: sum('gross'),
    fees: sum('fees'),
    slip: sum('slip'),
    funding: sum('funding'),
    estimates: sum('estimates'),
    stale: sum('stale'),
    late: trades.filter((t) => t.late).length,
    stops: trades.filter((t) => t.stopped).length,
  };
}

type Cell = ReturnType<typeof summary>;
export function verdict(train: Cell, stressTrain: Cell, test: Cell, stressTest: Cell, control: boolean) {
  if (control) return 'control';
  if (train.n < 15 || test.n < 15 || test.occupied < 6) return 'thin';
  if (
    [train, stressTrain, test, stressTest].some((c) => (c.mean ?? 0) <= 0) ||
    (test.mean ?? 0) < 0.1 ||
    (train.exBest ?? 0) <= 0 ||
    (test.exBest ?? 0) <= 0 ||
    test.halves.some((x) => x <= 0) ||
    (test.tail ?? 1) > 0.1
  )
    return 'fail';
  return test.n >= 30 && (test.adjusted ?? 1) <= 0.05 && (test.low ?? 0) > 0 ? 'pass' : 'register';
}
