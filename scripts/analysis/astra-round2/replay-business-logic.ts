import type { Snapshot } from './inputs';

export const HOUR = 3_600_000;
export const DAY = HOUR * 24;
export const SLOT = HOUR / 12;
const BAR = 4 * HOUR;
const FEE = 0.00045;

export type Grid = Map<number, Snapshot>;
export type Panel = Map<string, Grid>;
export interface Period {
  start: number;
  end: number;
}
export interface Trade {
  coin: string;
  side: number;
  entry: number;
  exit: number;
  stopped: boolean;
  gross: number;
  fees: number;
  slip: number;
  funding: number;
  net: number;
  estimates: number;
  stale: number;
  late: number;
  marks: [number, number][];
}
export interface Replay {
  trades: Trade[];
  blocked: number;
  missed: number;
}
export interface Signal {
  time: number;
  coins: string[];
  side: number;
  hold: number;
}
export interface Bar {
  timestamp: number;
  high: number;
  low: number;
  open: number;
}
export interface Contract {
  coin: string;
  first: number;
  bars: Map<number, Bar>;
  rates: Map<number, number>;
}

function ticket(coin: string, entry: number, side: number): Trade {
  return {
    coin,
    side,
    entry,
    exit: entry,
    stopped: false,
    gross: 0,
    fees: 0,
    slip: 0,
    funding: 0,
    net: 0,
    estimates: 0,
    stale: 0,
    late: 0,
    marks: [],
  };
}

// A signed quantity is fixed at the slipped entry. All costs are positive debits.
function leg(side: number, raw: number, bp: number, size: number) {
  const fill = raw * (1 + (side * bp) / 10000);
  const qty = (side * size) / fill;
  return {
    fill,
    qty,
    mark(price: number, exitBp: number) {
      const close = price * (1 - (side * exitBp) / 10000);
      const gross = qty * (price - raw);
      const slip = qty * (fill - raw + price - close);
      const fees = FEE * (size + Math.abs(qty) * close);
      return { gross, slip, fees };
    },
  };
}
function value(t: Trade, time: number, legs: { gross: number; fees: number; slip: number }[]) {
  t.gross = t.slip = t.fees = 0;
  for (const l of legs) {
    t.gross += l.gross;
    t.slip += l.slip;
    t.fees += l.fees;
  }
  t.net = t.gross - t.slip - t.fees - t.funding;
  if (!Number.isFinite(t.net)) throw new Error('Invalid trade');
  t.exit = time;
  t.marks.push([time, t.net]);
}

export const windows = {
  launch: [0, 1],
  distribution: [1, 7],
  supply: [7, 28],
  reversal: [1, 7],
} as const;
export type Window = keyof typeof windows;

function openBar(c: Contract, time: number) {
  const b = c.bars.get(time);
  if (!b || !(b.low > 0 && b.low <= b.open && b.high >= b.open)) {
    throw new Error('Missing or invalid bar ' + c.coin + ' ' + time);
  }
  return b;
}

export function listingReplay(contracts: Contract[], rule: Window, period: Period, harsh: boolean): Replay {
  const result: Replay = { trades: [], blocked: 0, missed: 0 };
  const [from, to] = windows[rule];
  const sorted = contracts
    .map((c) => ({ c, anchor: (Math.floor(c.first / BAR) + 1) * BAR }))
    .sort((a, b) => a.anchor - b.anchor || a.c.coin.localeCompare(b.c.coin));
  for (const { c, anchor } of sorted) {
    const entry = anchor + from * DAY + (rule === 'reversal' ? BAR : 0);
    const exit = anchor + to * DAY;
    if (c.first < period.start || exit >= period.end) continue;
    const side =
      rule === 'reversal' ? -Math.sign(openBar(c, anchor + DAY).open - openBar(c, anchor).open) : -1;
    if (!side) continue;
    if (result.trades.filter((t) => t.exit > entry).length >= 3) {
      result.blocked++;
      continue;
    }
    const cost = (time: number) => (time < anchor + DAY ? 50 : 25) * (harsh ? 3 : 1);
    const unit = leg(side, openBar(c, entry).open, cost(entry), 250);
    const stop = unit.fill * (1 - side * 0.12);
    const t = ticket(c.coin, entry, side);
    for (let time = entry; time <= exit; time += BAR) {
      const b = openBar(c, time);
      value(t, time, [unit.mark(b.open, cost(time))]);
      if (time === exit) break;
      t.stopped = side > 0 ? b.low <= stop : b.high >= stop;
      const gap = side * (b.open - stop) <= 0;
      if (!gap) {
        for (let h = 1; h <= 4; h++) {
          const rate = c.rates.get(time + h * HOUR);
          if (rate === undefined) throw new Error('Missing funding ' + c.coin);
          const debit = unit.qty * b.open * rate;
          t.funding += t.stopped ? Math.max(0, debit) : debit;
        }
      }
      if (t.stopped) {
        value(t, gap ? time : time + BAR, [unit.mark(gap ? b.open : stop, cost(time))]);
        break;
      }
    }
    result.trades.push(t);
  }
  return result;
}

export interface Settlement {
  rate: number;
  mark: number;
  estimated: boolean;
  stale: boolean;
}
export type Funding = Map<string, Map<number, Settlement>>;
export function settlementGrid(rows: Snapshot[], rates: Map<number, number>) {
  const result = new Map<number, Settlement>();
  let i = 0;
  for (let h = (Math.floor(rows[0].time / HOUR) + 1) * HOUR; h <= rows.at(-1)!.time; h += HOUR) {
    while (rows[i + 1]?.time < h) i++;
    const last = rows[i];
    const actual = rates.get(h);
    result.set(h, {
      rate: actual ?? last.funding_hourly,
      estimated: actual === undefined,
      mark: last.mark_px,
      stale: h - last.time > HOUR / 3,
    });
  }
  return result;
}

function capture(panel: Panel, coins: string[], time: number) {
  const rows: Snapshot[] = [];
  for (const coin of coins) {
    const s = panel.get(coin)?.get(time);
    if (!s) return null;
    rows.push(s);
  }
  return rows;
}

export function snapshotReplay(
  signals: Signal[],
  panel: Panel,
  funding: Funding,
  period: Period,
  harsh: boolean,
): Replay {
  const result: Replay = { trades: [], blocked: 0, missed: 0 };
  let free = period.start;
  const bp = harsh ? 6 : 2;
  for (const s of signals) {
    const entry = s.time + SLOT;
    const due = entry + s.hold;
    if (s.time < period.start || due >= period.end) continue;
    if (s.time < free) {
      result.blocked++;
      continue;
    }
    const start = capture(panel, s.coins, entry);
    if (!start) {
      result.missed++;
      continue;
    }
    const legs = start.map((r, i) => ({
      unit: leg(i ? -s.side : s.side, r.mark_px, bp, 250 / start.length),
      rates: funding.get(r.coin)!,
      last: r.time,
    }));
    const t = ticket(s.coins.join('/'), entry, s.side);
    let done = false;
    for (let slot = entry; slot < period.end; slot += SLOT) {
      const now = capture(panel, s.coins, slot);
      if (!now) continue;
      let pnl = 0;
      const marks = legs.map((l, i) => {
        const r = now[i];
        for (let h = (Math.floor(l.last / HOUR) + 1) * HOUR; h <= r.time; h += HOUR) {
          const f = l.rates.get(h);
          if (!f) throw new Error('Missing settlement ' + h);
          const debit = l.unit.qty * f.mark * f.rate;
          if (f.estimated) t.estimates++;
          if (f.stale) t.stale++;
          t.funding +=
            f.stale && f.estimated ? Math.max(debit, Math.abs(l.unit.qty) * f.mark * 0.0001) : debit;
        }
        l.last = r.time;
        pnl += l.unit.qty * (r.mark_px - l.unit.fill);
        return l.unit.mark(r.mark_px, bp);
      });
      value(t, slot, marks);
      if (slot >= due || t.stopped) {
        t.late = Math.max(0, (slot - due) / SLOT);
        done = true;
        break;
      }
      if (pnl <= -10) t.stopped = true;
    }
    if (!done) throw new Error('Unresolved trade at partition end');
    result.trades.push(t);
    free = t.exit;
  }
  return result;
}
