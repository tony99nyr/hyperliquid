/**
 * Retention pruning for the append-only cockpit HISTORY tables (I/O).
 *
 * market_snapshots, analysis_log and position_reviews joined the sweep on 2026-12-05
 * (the Free Plan database quota, operator choice).
 *
 * pnl, health_snapshots and rubric_scores are written every daemon tick / rubric
 * scan and were never pruned — by Aug 2026 they had grown to ~250 MB combined
 * (393k / 344k / 106k rows) with every consumer reading only the recent tail:
 * the cockpit panels reduce to latest-per-coin, the Performance curve looks back
 * 30 days, and the scout reads the last 2 hours of rubric scans. Everything past
 * the windows below is dead weight on storage and on every unbounded read.
 *
 * Mirrors the existing pruneLeaderActions pattern (leader-watch-service): no
 * `.select()` so deleted rows are never returned (zero egress for the prune
 * itself), fail-soft at the CALLER (a prune error must never break monitoring),
 * clientFactory-injectable for tests. Called by the production ladder-watch cron about
 * once a day (isDailyPruneWindow), and by the local watch daemon when it runs.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { LIQ_ALERT_ARMED_SOURCE } from '@/lib/auto-exit/liq-alert-business-logic';
import { getServiceRoleClient } from './supabase-server';

/** pnl snapshots: the Performance equity curve reads 30d — keep double. */
export const PNL_RETENTION_DAYS = 60;
/** health_snapshots: panels read latest-per-coin; keep a month of history. */
export const HEALTH_RETENTION_DAYS = 30;
/** rubric_scores: the scout reads ~2h, the board reads the latest scan. */
export const RUBRIC_RETENTION_DAYS = 30;

/** market_snapshots: the live readers look back 14 days at most (scout percentiles).
 *  Research needs more: export the table to a local file before the rows age out (first
 *  export 2026-12-05, /home/tony/hl-archive). Was 180 days until the database quota. */
export const MARKET_SNAPSHOT_RETENTION_DAYS = 60;
/** analysis_log: the readers are alert dedup checks of a few hours. */
export const ANALYSIS_LOG_RETENTION_DAYS = 60;
/** position_reviews: written by the rubric scan; no code reads the table. */
export const POSITION_REVIEW_RETENTION_DAYS = 60;

/** analysis_log sources that are one-time markers, read with no time window. The sweep
 *  keeps them: without its marker, the liq alert would send its "armed" ping again. */
export const ANALYSIS_LOG_KEPT_SOURCES: readonly string[] = [LIQ_ALERT_ARMED_SOURCE];

const SWEEPS: ReadonlyArray<{ table: string; column: string; days: number; keepSources?: readonly string[] }> = [
  { table: 'pnl', column: 'created_at', days: PNL_RETENTION_DAYS },
  { table: 'health_snapshots', column: 'created_at', days: HEALTH_RETENTION_DAYS },
  { table: 'rubric_scores', column: 'computed_at', days: RUBRIC_RETENTION_DAYS },
  { table: 'market_snapshots', column: 'captured_at', days: MARKET_SNAPSHOT_RETENTION_DAYS },
  { table: 'analysis_log', column: 'created_at', days: ANALYSIS_LOG_RETENTION_DAYS, keepSources: ANALYSIS_LOG_KEPT_SOURCES },
  { table: 'position_reviews', column: 'computed_at', days: POSITION_REVIEW_RETENTION_DAYS },
];

/** Delete history rows older than each table's retention window. It tries every table,
 * then throws once with every failure (callers treat the whole sweep as best-effort): one
 * failed table must not stop the others from freeing space. A delete does not lower the
 * database size that Supabase reports: only `VACUUM FULL <table>` in the SQL editor does. */
export async function pruneCockpitHistory(
  client: SupabaseClient = getServiceRoleClient(),
  now: number = Date.now(),
): Promise<void> {
  const failures: string[] = [];
  for (const sweep of SWEEPS) {
    const cutoff = new Date(now - sweep.days * 24 * 60 * 60 * 1000).toISOString();
    let query = client.from(sweep.table).delete().lt(sweep.column, cutoff);
    for (const source of sweep.keepSources ?? []) query = query.neq('source', source);
    const { error } = await query;
    if (error) failures.push(`${sweep.table}: ${error.message}`);
  }
  if (failures.length > 0) throw new Error(`pruneCockpitHistory failed: ${failures.join('; ')}`);
}

/**
 * Is this the daily prune window (the hour from 03:00 UTC)? The ladder-watch cron runs
 * about one full tick in each 10 minutes, and a slow fire pass can push a tick out of its
 * full-tick slot. A whole hour gives about six tries, so one late tick cannot lose the
 * day. A repeated sweep is harmless: the delete is idempotent, and a repeat deletes only
 * the few rows that aged out since the last sweep. The local watch daemon ran it until
 * it stopped on 2026-11-22, and the tables then grew past the Supabase size quota (seen
 * 2026-12-05): the production cron owns the sweep now.
 */
export function isDailyPruneWindow(now: Date): boolean {
  return now.getUTCHours() === 3;
}
