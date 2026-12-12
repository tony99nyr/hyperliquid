import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const root = '/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study';
const archive = '/home/tony/hl-archive';
const digest = createHash('sha256');
function read(file: string) {
  const data = readFileSync(file);
  digest.update(file).update(data);
  return data;
}
export const fingerprint = () => digest.digest('hex');
export function cache<T>(file: string): T {
  return JSON.parse(read(root + '/' + file + '.json').toString());
}
export function books(print: string): { spreadBps: number; bidUsd10: number; askUsd10: number }[] {
  return read(archive + '/event-windows/' + print + '.ndjson')
    .toString()
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row))
    .filter((row) => Number.isFinite(row.spreadBps));
}
export interface Snapshot {
  coin: string;
  captured_at: string;
  time: number;
  mark_px: number;
  funding_hourly: number;
  open_interest: number;
  premium: number | null;
  leader_net: number | null;
  leader_derisk: number | null;
  taker_flow: number | null;
  book_imbalance: number | null;
  af_hype_balance: number | null;
}
export function snapshots() {
  const series = new Map<string, Snapshot[]>();
  for (const day of ['05', '12']) {
    const data = read(archive + '/market_snapshots-2026-12-' + day + '.ndjson.gz');
    for (const line of gunzipSync(data).toString().trim().split('\n')) {
      const s: Snapshot = JSON.parse(line);
      s.time = Date.parse(s.captured_at);
      if (
        !Number.isFinite(s.time) ||
        !(s.mark_px > 0) ||
        !Number.isFinite(s.funding_hourly) ||
        !(s.open_interest > 0)
      )
        throw new Error('Bad snapshot ' + s.captured_at);
      if (!series.has(s.coin)) series.set(s.coin, []);
      series.get(s.coin)!.push(s);
    }
  }
  for (const rows of series.values()) rows.sort((a, b) => a.time - b.time);
  return series;
}
export interface Listing {
  coin: string;
  firstFunding: number | null;
  delisted: boolean;
  bars4h: number;
  bars1d: number;
  fundingRows: number;
  error?: string;
}
export const manifest = cache<{ from: number; listings: Listing[] }>('listing-drift/manifest');
export const listed = manifest.listings.filter((r) => r.firstFunding && r.firstFunding >= manifest.from);
