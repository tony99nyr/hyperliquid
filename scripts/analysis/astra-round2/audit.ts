import { snapshots, manifest, listed, books, cache } from './inputs';

const panel = snapshots();
const date = (t: number) => new Date(t).toISOString().slice(0, 16);
const quantiles = (xs: number[]) => {
  xs.sort((a, b) => a - b);
  return [0, 0.5, 0.95, 0.99, 1].map((p) => +xs[Math.floor(p * (xs.length - 1))]?.toFixed(5));
};
console.log(
  'manifest',
  manifest.listings.length,
  manifest.listings.filter((x) => x.delisted).length,
  'missing dates',
  manifest.listings.filter((x) => !x.firstFunding).length,
  'since Sep',
  listed.length,
  listed.filter((x) => x.delisted).length,
);
console.log(
  'coverage',
  listed.filter((x) => !x.bars4h || !x.bars1d || x.fundingRows < 840 || x.error),
);
console.log(
  'quarters',
  Object.entries(
    Object.groupBy(
      listed,
      (r) =>
        date(r.firstFunding!).slice(0, 4) +
        'Q' +
        (1 + Math.floor(new Date(r.firstFunding!).getUTCMonth() / 3)),
    ),
  ).map(([k, v]) => [k, v?.length]),
);
for (const [coin, rows] of panel) {
  const gaps = rows.slice(1).map((s, i) => (s.time - rows[i].time) / 60000);
  const keys = [
    'mark_px',
    'funding_hourly',
    'open_interest',
    'premium',
    'leader_net',
    'leader_derisk',
    'taker_flow',
    'book_imbalance',
    'af_hype_balance',
  ] as const;
  console.log(
    coin,
    rows.length,
    date(rows[0].time),
    date(rows.at(-1)!.time),
    'gap minutes',
    quantiles(gaps),
    'over 10',
    gaps.filter((x) => x > 10).length,
    'same ms',
    gaps.filter((x) => !x).length,
    'null %',
    keys.map((k) => +((100 * rows.filter((s) => s[k] == null).length) / rows.length).toFixed(2)),
  );
  const early = rows.filter((x) => x.time < Date.parse('2026-10-01'));
  for (const k of ['leader_net', 'leader_derisk', 'premium', 'af_hype_balance'] as const) {
    const xs = early.flatMap((x) => (x[k] == null ? [] : [x[k]]));
    if (xs.length)
      console.log(k, quantiles(k === 'af_hype_balance' ? xs.slice(1).map((x, i) => x - xs[i]) : xs));
  }
  const bars = cache<{ t: number }[]>('htf-entry-delay/' + coin + '_4h');
  console.log('last 4h', date(bars.at(-1)!.t));
}
for (const event of ['cpi-2026-12-10', 'fomc-2026-12-09']) {
  const rows = books(event);
  console.log(
    event,
    rows.length,
    quantiles(rows.map((r) => r.spreadBps)),
    quantiles(rows.map((r) => Math.min(r.bidUsd10, r.askUsd10))),
  );
}
for (const [coin, rows] of panel) {
  const holes = rows.filter((r, i) => i && r.time - rows[i - 1].time > 3600000);
  console.log(
    coin,
    'hour outages',
    holes.length,
    holes.slice(0, 8).map((r) => date(r.time)),
    '5min cells',
    new Set(rows.map((x) => Math.round(x.time / 300000))).size,
  );
  if (coin === 'HYPE') console.log('AF first', rows.find((r) => r.af_hype_balance != null)?.captured_at);
}
const hour = 3600000;
let before = 0;
for (const l of listed) {
  const bars = cache<{ value: { timestamp: number; volume: number }[] }>(
    'listing-drift/bars4h-' + l.coin,
  ).value;
  const rates = cache<{ value: { time: number }[] }>('listing-drift/funding-' + l.coin).value;
  const t = Math.floor(l.firstFunding! / hour) * hour;
  if (bars.some((b) => b.timestamp < t - 4 * hour && !b.volume)) before++;
  const empty = bars.filter((b) => b.timestamp > t && b.timestamp < t + 29 * 24 * hour && !b.volume);
  if (empty.length)
    console.log(
      'empty bars',
      l.coin,
      empty.map((b) => date(b.timestamp)),
    );
  const grid = new Set(bars.map((x) => x.timestamp));
  const first = Math.floor(t / (4 * hour)) * 4 * hour + 4 * hour;
  const n = Array.from({ length: 211 }, (_, i) => grid.has(first + i * 4 * hour)).filter(Boolean).length;
  const hours = new Set(rates.map((x) => Math.floor(x.time / hour) * hour));
  const m = Array.from({ length: 844 }, (_, i) => hours.has(t + i * hour)).filter(Boolean).length;
  if (n < 211 || m < 844) console.log(l.coin, date(t), date(bars[0].timestamp), n, m);
}
console.log('Pre-funding zero-volume history', before);
