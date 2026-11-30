/**
 * The guard on a MODEL close of a scout paper position (I/O). The daemon and the
 * operator CLI do not pass through here: only a headless model decision does. The rule
 * is in modelCloseRefusal (pure); this module reads its inputs.
 *
 * Fail-closed for the model only: a failed position read throws, and a missing mark or
 * daily scan cannot prove an exit. The daemon still runs the stop and the channel exit.
 */

import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { fetchAllMids } from '@/lib/hyperliquid/hyperliquid-info-service';
import { upcomingEvents } from '@/lib/skills/event-calendar-business-logic';
import { scanHtfTrend } from './htf-trend-scan-service';
import { modelCloseRefusal, type EnforceablePosition } from './scout-exit-enforcement-business-logic';

export class ScoutModelCloseRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScoutModelCloseRefusedError';
  }
}

interface GuardRow {
  side: string;
  avg_entry_px: unknown;
  stop_px: unknown;
  lane: string | null;
  opened_at: string | null;
}

/** Throw ScoutModelCloseRefusedError when the model may not close (session, coin) now. */
export async function assertModelCloseAllowed(sessionId: string, coin: string, now: number): Promise<void> {
  const upper = coin.toUpperCase();
  const { data, error } = await getServiceRoleClient()
    .from('positions')
    .select('side, avg_entry_px, stop_px, lane, opened_at')
    .eq('session_id', sessionId)
    .eq('coin', upper)
    .maybeSingle();
  if (error) throw new Error(`model close guard: position read failed: ${error.message}`);
  const row = data as GuardRow | null;
  const lane = row?.lane ? row.lane.toLowerCase() : null;
  if (!row || lane !== 'htf-trend') return;

  const pos: EnforceablePosition = {
    sessionId,
    coin: upper,
    side: row.side === 'short' ? 'short' : 'long',
    lane,
    entryPx: Number(row.avg_entry_px) || 0,
    stopPx: row.stop_px != null && Number(row.stop_px) > 0 ? Number(row.stop_px) : null,
    openedAtMs: row.opened_at ? Date.parse(row.opened_at) : null,
  };
  const mids = await fetchAllMids().catch(() => null);
  const mark = mids ? Number(mids[upper]) || null : null;
  const scan = await scanHtfTrend([upper], now).catch(() => null);
  const htf = scan?.reads.find((r) => r.coin === upper) ?? null;
  const next = upcomingEvents(now, 2)[0] ?? null;
  const refusal = modelCloseRefusal(pos, mark, htf, next?.msOut ?? null, now);
  if (refusal) throw new ScoutModelCloseRefusedError(refusal);
}
