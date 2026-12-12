/** A forward paper ledger. No order intents and no retrospective entries. */
import { registeredLaneBar } from './scout-lane-bars-business-logic';
import { meanRWithoutLargestCluster } from './scout-review-business-logic';

export const LANE = 'listing-distribution';
const bar = registeredLaneBar(LANE)!;
const HOUR = 3_600_000;
const STEP = 4 * HOUR;
const DAY = 24 * HOUR;
export const START = Date.parse(bar.registeredAt);
const END = START + 730 * DAY;
const RISK = 30;
const SIZE = 250;

export interface ListingSource {
  coin: string;
  firstFunding: number;
}
export interface ListingEvidence {
  bars: Map<number, { open: number; high: number; volume: number }>;
  rates: Map<number, number>;
}
interface Outcome {
  at: number;
  net: number;
  funding: number;
  stopped: boolean;
  fill: number;
  close: number;
}
export interface Draft extends ListingSource {
  decidedAt: number;
  entry: number;
  due: number;
  status: 'draft' | 'missed' | 'cap' | 'halt';
  result?: { base: Outcome; harsh: Outcome };
}

function score(d: Draft, evidence: ListingEvidence, now: number, slip: number): Outcome | undefined {
  const { bars, rates } = evidence;
  let fill = 0;
  let funding = 0;
  for (let time = d.entry; time <= d.due && time <= now; time += STEP) {
    const b = bars.get(time);
    if (!b || !(b.volume > 0 && b.high >= b.open && b.open > 0)) {
      throw new Error('Missing tradable bar for ' + d.coin + ' at ' + time);
    }
    if (time === d.entry) fill = b.open * (1 - slip);
    const qty = SIZE / fill;
    const stop = fill * 1.12;
    const gap = b.open >= stop;
    const expired = time === d.due;
    if (!expired && !gap && time + STEP > now) return;
    const stopped = !expired && b.high >= stop;
    if (!expired && !gap) {
      for (let h = 1; h <= 4; h++) {
        const rate = rates.get(time + h * HOUR);
        if (rate === undefined)
          throw new Error('Missing settlement for ' + d.coin + ' at ' + (time + h * HOUR));
        const debit = -rate * b.open * qty;
        funding += stopped ? Math.max(0, debit) : debit;
      }
    }
    if (expired || stopped) {
      const close = (expired || gap ? b.open : stop) * (1 + slip);
      const net = (fill - close) * qty - (SIZE + qty * close) * 0.00045 - funding;
      if (!Number.isFinite(net)) throw new Error('Invalid settlement');
      return { at: expired || gap ? time : time + STEP, net, funding, stopped, fill, close };
    }
  }
}

export function listingCard(drafts: Draft[], now: number) {
  const closed = drafts
    .flatMap((d) => (d.result ? [{ ...d.result, entry: d.entry }] : []))
    .sort((a, b) => a.base.at - b.base.at || a.entry - b.entry);
  const cfg = bar.config;
  const slow = START + cfg.slowBleedDays * DAY;
  let net = 0,
    stress = 0,
    killed = false;
  for (let i = 0; i < closed.length; i++) {
    const { base, harsh } = closed[i];
    net += base.net;
    stress += harsh.net;
    // Assess every historical prefix, even after downtime. Simultaneous exits form one batch.
    const next = closed[i + 1]?.base.at ?? Infinity;
    if (base.at === next) continue;
    if (
      net < 0 &&
      (i + 1 >= cfg.killAfterTrades || (i + 1 >= cfg.slowBleedMinTrades && now >= slow && next > slow))
    )
      killed = true;
  }
  const count = closed.length;
  const meanR = count ? net / count / RISK : null;
  const cluster = bar.clusterCheck!;
  const robust = meanRWithoutLargestCluster(
    closed.map((d) => ({ r: d.base.net / RISK, at: d.entry })),
    cluster.windowDays,
  );
  const robustR = robust.meanR === null ? null : robust.meanR * cluster.multiplier;
  const pass = (meanR ?? 0) >= bar.minExpectancyR && (robustR ?? 0) >= bar.minExpectancyR && stress > 0;
  const pending = drafts.filter((d) => d.status === 'draft' && !d.result).length;
  const complete = count >= cfg.minTradesToGraduate;
  const verdict = killed
    ? 'kill'
    : complete
      ? pass
        ? 'review'
        : 'kill'
      : now >= END && pending === 0
        ? 'insufficient'
        : 'collect';
  return { lane: LANE, version: bar.version, count, pending, net, stress, meanR, robustR, verdict };
}

export function updateDrafts(
  prior: Draft[],
  listings: ListingSource[],
  evidence: Map<string, ListingEvidence>,
  now: number,
) {
  const drafts = prior.map((d) => {
    if (d.status !== 'draft' || d.result || d.entry > now) return d;
    const data = evidence.get(d.coin);
    if (!data) throw new Error('Missing evidence for ' + d.coin);
    const base = score(d, data, now, 0.0025);
    const harsh = score(d, data, now, 0.0075);
    return base && harsh ? { ...d, result: { base, harsh } } : d;
  });
  const card = listingCard(drafts, now);
  const seen = new Set(drafts.map((d) => d.coin));
  const ordered = listings
    .map((l) => ({ ...l, entry: (Math.floor(l.firstFunding / STEP) + 1) * STEP + DAY }))
    .sort((a, b) => a.entry - b.entry || a.coin.localeCompare(b.coin));
  for (const { coin, firstFunding, entry } of ordered) {
    if (seen.has(coin) || firstFunding < START || entry >= END || now < entry - STEP) continue;
    const active = drafts.filter((d) => d.status === 'draft' && !d.result);
    const status =
      now >= entry
        ? 'missed'
        : card.verdict !== 'collect' || card.count + active.length >= bar.config.minTradesToGraduate
          ? 'halt'
          : active.filter((d) => d.due > entry).length >= 3
            ? 'cap'
            : 'draft';
    drafts.push({ coin, firstFunding, entry, due: entry + 6 * DAY, decidedAt: now, status });
    seen.add(coin);
  }
  return { drafts, card: listingCard(drafts, now) };
}
