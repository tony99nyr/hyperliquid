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
export async function assertModelCloseAllowed(sessionId: string, coin: string): Promise<void> {
  const now = Date.now();
  const { data, error } = await getServiceRoleClient()
    .from('positions')
    .select('side, avg_entry_px, stop_px, lane, opened_at')
    .eq('session_id', sessionId)
    .eq('coin', coin)
    .maybeSingle();
  if (error) throw new Error(`model close guard: position read failed: ${error.message}`);
  const row = data as GuardRow | null;
  // No open position: there is nothing to guard, and the caller closes nothing.
  if (!row || (row.side !== 'long' && row.side !== 'short')) return;
  if (row.lane?.toLowerCase() !== 'htf-trend') return;

  const pos: EnforceablePosition = {
    sessionId,
    coin,
    side: row.side === 'short' ? 'short' : 'long',
    lane: 'htf-trend',
    entryPx: Number(row.avg_entry_px) || 0,
    stopPx: row.stop_px != null && Number(row.stop_px) > 0 ? Number(row.stop_px) : null,
    openedAtMs: row.opened_at ? Date.parse(row.opened_at) : null,
  };
  const mids = await fetchAllMids().catch(() => null);
  const mark = mids ? Number(mids[coin]) || null : null;
  const scan = await scanHtfTrend([coin], now).catch(() => null);
  const htf = scan?.reads.find((r) => r.coin === coin) ?? null;
  const next = upcomingEvents(now, 2)[0] ?? null;
  const refusal = modelCloseRefusal(pos, mark, htf, next?.msOut ?? null, now);
  if (refusal) throw new ScoutModelCloseRefusedError(refusal);
}

/** The prefix of scout_decisions.reasoning for a close that the executor refused. */
export const REFUSED_CLOSE_PREFIX = 'REFUSED by the executor: ';

export interface RefusedClose {
  coin: string | null;
  at: string;
  reason: string;
}

/** The newest close per coin that the executor refused in the last 24h. Fail-soft: []. */
export async function recentRefusedCloses(now: number): Promise<RefusedClose[]> {
  try {
    const { data, error } = await getServiceRoleClient()
      .from('scout_decisions')
      .select('coin, created_at, reasoning')
      .eq('kind', 'close')
      .eq('executed', false)
      .like('reasoning', `${REFUSED_CLOSE_PREFIX}%`)
      .gte('created_at', new Date(now - 24 * 3_600_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return [];
    // One row per coin: a coin refused every cycle must not push another coin out.
    const seen = new Set<string | null>();
    const rows = ((data ?? []) as Array<{ coin: string | null; created_at: string; reasoning: string }>).filter((r) => !seen.has(r.coin) && seen.add(r.coin));
    return rows.map((r) => ({
      coin: r.coin,
      at: r.created_at,
      reason: r.reasoning.slice(REFUSED_CLOSE_PREFIX.length).split(' | model note: ')[0],
    }));
  } catch {
    return [];
  }
}
