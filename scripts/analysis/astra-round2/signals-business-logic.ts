import { mean, percentile, stdDev } from '../../../src/lib/backtest/significance-business-logic';
import type { Snapshot } from './inputs';
import { DAY, HOUR, SLOT, type Panel, type Grid, type Signal } from './replay-business-logic';

const median = (xs: number[]) =>
  percentile(
    xs.sort((a, b) => a - b),
    0.5,
  );

export function grid(rows: Snapshot[]): Grid {
  const out: Grid = new Map();
  for (const row of rows) {
    const slot = Math.round(row.time / SLOT) * SLOT;
    if (Math.abs(row.time - slot) <= 120000 && !out.has(slot)) out.set(slot, row);
  }
  return out;
}

function z(value: number | null, history: number[]) {
  if (value == null || history.length < 140) return 0;
  const sd = stdDev(history);
  return sd > 0 ? (value - mean(history)) / sd : 0;
}

export interface Candle {
  t: number;
  c: string;
  v: string;
}
export function turnover(bars: Candle[][]) {
  const days = new Map<number, number>();
  const counts = new Map<number, number>();
  for (const series of bars) {
    const seen = new Set<number>();
    for (const b of series) {
      const end = (Math.floor(b.t / DAY) + 1) * DAY;
      if (seen.has(b.t) || b.t % (4 * HOUR) || !(+b.c > 0 && +b.v >= 0)) throw new Error('Invalid turnover');
      seen.add(b.t);
      days.set(end, (days.get(end) ?? 0) + Number(b.c) * Number(b.v));
      counts.set(end, (counts.get(end) ?? 0) + 1);
    }
  }
  const high = new Set<number>();
  for (const [end, total] of days) {
    const trailing: number[] = [];
    for (let d = 1; d <= 20; d++) {
      if (counts.get(end - d * DAY) === 18) trailing.push(days.get(end - d * DAY)!);
    }
    if (counts.get(end) === 18 && trailing.length === 20 && total >= 1.5 * median(trailing)) high.add(end);
  }
  return high;
}

// Balance snapshots are point observations. Do not attribute a transfer to trading.
export function accumulation(hype: Grid) {
  const anchors = new Map<number, number>();
  for (const [time, s] of hype) {
    const day = Math.floor(time / DAY) * DAY;
    if (s.af_hype_balance != null && s.time >= day && s.time <= day + 3 * SLOT && !anchors.has(day)) {
      anchors.set(day, time);
    }
  }
  const gains = new Map<number, number>();
  const scored = new Map<number, { time: number; high: boolean }>();
  for (const [day, end] of anchors) {
    const start = anchors.get(day - DAY);
    if (!start) continue;
    let last = start;
    let clean = true;
    for (let time = start + SLOT; time <= end; time += SLOT) {
      const x = hype.get(time)?.af_hype_balance;
      if (x == null) continue;
      const delta = x - hype.get(last)!.af_hype_balance!;
      if (delta < 0 || delta > 5000 || time - last > 6 * SLOT) {
        clean = false;
        break;
      }
      last = time;
    }
    if (!clean) continue;
    const gain = hype.get(end)!.af_hype_balance! - hype.get(start)!.af_hype_balance!;
    gains.set(day, gain);
    const past: number[] = [];
    for (let d = 1; d <= 14 && past.length < 7; d++) {
      const prev = gains.get(day - d * DAY);
      if (prev !== undefined) past.push(prev);
    }
    if (past.length < 7 || median(past) <= 0) continue;
    scored.set(day, { time: end, high: gain >= 1.5 * median(past) });
  }
  return { anchors: anchors.size, valid: gains.size, scored };
}

export const horizons = { '5m': SLOT, '4h': 4 * HOUR, '48h': 48 * HOUR };
export function candidates(panel: Panel, busy: Set<number>, start: number, end: number) {
  const rules: Record<string, Signal[]> = {
    flushFade: [],
    flushFollow: [],
    trapped: [],
    premium: [],
    agreement: [],
    fund: [],
    fundSpread: [],
    busyHigh: [],
    busyOther: [],
  };
  for (const h of Object.keys(horizons)) {
    rules['crowd' + h] = [];
    rules['retreat' + h] = [];
  }
  const { anchors, valid, scored } = accumulation(panel.get('HYPE')!);
  for (const [day, { time, high }] of scored) {
    if (time < start || time >= end) continue;
    const spread = { time, coins: ['HYPE', 'ETH'], side: 1, hold: 2 * DAY };
    if (high) {
      rules.fund.push({ ...spread, coins: ['HYPE'] });
      rules.fundSpread.push(spread);
    }
    if (busy.has(day) && day <= Date.parse('2026-11-14')) {
      rules[high ? 'busyHigh' : 'busyOther'].push(spread);
    }
  }
  for (const [coin, rows] of panel) {
    for (const [time, r] of rows) {
      if (time < start || time >= end) continue;
      function add(name: string, side: number, hold: number) {
        if (side) rules[name].push({ coins: [coin], time, side, hold });
      }
      const one = rows.get(time - HOUR);
      const two = rows.get(time - 2 * HOUR);
      const four = rows.get(time - 4 * HOUR);
      if (
        one &&
        r.open_interest <= 0.98 * one.open_interest &&
        Math.abs(r.mark_px / one.mark_px - 1) >= 0.01
      ) {
        const direction = Math.sign(r.mark_px - one.mark_px);
        add('flushFade', -direction, 4 * HOUR);
        add('flushFollow', direction, 4 * HOUR);
      }
      if (
        four &&
        r.open_interest >= 1.03 * four.open_interest &&
        Math.abs(r.mark_px / four.mark_px - 1) <= 0.004 &&
        r.premium != null
      ) {
        add('trapped', -Math.sign(r.premium), DAY);
      }
      if (
        r.taker_flow != null &&
        r.book_imbalance != null &&
        Math.abs(r.taker_flow) >= 0.5 &&
        Math.abs(r.book_imbalance) >= 0.5 &&
        r.taker_flow * r.book_imbalance > 0
      ) {
        add('agreement', Math.sign(r.taker_flow), HOUR / 2);
      }
      const nets: number[] = [];
      const basis: number[] = [];
      for (let i = 1; i <= 168; i++) {
        const prev = rows.get(time - i * HOUR);
        if (prev?.leader_net != null) nets.push(prev.leader_net);
        if (prev?.premium != null) basis.push(prev.premium);
      }
      const premium = z(r.premium, basis);
      const net = z(r.leader_net, nets);
      if (Math.abs(premium) >= 3) add('premium', -Math.sign(premium), 4 * HOUR);
      for (const [h, hold] of Object.entries(horizons)) {
        if (Math.abs(net) >= 2) add('crowd' + h, -Math.sign(net), hold);
        if (
          two?.leader_net != null &&
          Math.abs(two.leader_net) >= 0.5 &&
          r.leader_net != null &&
          Math.abs(r.leader_net) <= Math.abs(two.leader_net) / 2 &&
          r.leader_derisk != null &&
          r.leader_derisk >= 0.8
        ) {
          add('retreat' + h, -Math.sign(two.leader_net), hold);
        }
      }
    }
  }
  for (const events of Object.values(rules)) {
    events.sort((a, b) => a.time - b.time || a.coins[0].localeCompare(b.coins[0]));
  }
  const usable = [...scored.entries()].filter(([day]) => day >= start && day < end);
  return {
    rules,
    af: {
      anchors,
      valid,
      scored: usable.length,
      high: usable.filter(([, x]) => x.high).length,
      busy: [...busy].filter((d) => d >= start && d < end && d <= Date.parse('2026-11-14')).length,
    },
  };
}
