/**
 * Liquidation-proximity alerter (NOTIFY-ONLY) — pages Discord when an open position
 * nears liquidation. Runs inside the auto-exit cron tick INDEPENDENT of the gated
 * auto-CLOSE: even with AUTO_EXIT_ENABLED off, the operator still gets warned (so
 * they can Add margin in time). It NEVER trades.
 *
 * Data: one clearinghouse read (real liquidationPx for every coin) + one mids read,
 * matched to the cockpit's open positions (listExitCandidates → sessionId+coin).
 * Dedup: escalation-based against recent `liq-alert` analysis_log rows (no new
 * table) — same-tier re-fires are suppressed for the window; WARN→CRITICAL pings.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { getActiveSession } from '@/lib/cockpit/session-service';
import { listExitCandidates } from './auto-exit-scan';
import { getHlAccountAddress } from './auto-exit-config';
import { fetchAllMids, fetchClearinghouseState } from '@/lib/hyperliquid/hyperliquid-info-service';
import { validateEnv } from '@/lib/env/env';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { LIQ_ALERT_ARMED_SOURCE } from '@/lib/cockpit/history-prune-service';
import { sendDiscord, isDiscordConfigured } from '@/lib/infrastructure/notify/discord-notify';
import {
  liqDistancePct,
  liqTier,
  shouldAlert,
  liqLogLine,
  parseLogTier,
  formatLiqDiscord,
  TIER_RANK,
  DEFAULT_LIQ_ALERT_CONFIG,
  type LiqTier,
  type LiqAlertConfig,
} from './liq-alert-business-logic';

/** Re-ping window: a still-near-liq position re-alerts at most once per this span. */
const DEDUP_WINDOW_MS = 2 * 60 * 60 * 1000; // 2h

export interface LiqAlertScanResult {
  skipped?: string;
  /** True on the tick that sent the one-time "alerts armed" confirmation ping. */
  armed?: boolean;
  scanned: number;
  warned: number;
  critical: number;
  paged: number;
}

/** Source tag for the one-time armed-confirmation marker row. The history sweep keeps it. */
const ARMED_SOURCE = LIQ_ALERT_ARMED_SOURCE;

/**
 * Send the one-time "liq alerts armed ✅" confirmation, once ever, the first time a
 * webhook works. Returns true on the tick it sends. No-op once a marker exists, or
 * when there's no active session to record the marker against (defers a tick).
 */
async function maybeSendArmedPing(): Promise<boolean> {
  const client = getServiceRoleClient();
  const { data: existing } = await client.from('analysis_log').select('id').eq('source', ARMED_SOURCE).limit(1);
  if (existing && existing.length > 0) return false; // already armed

  const session = await getActiveSession();
  if (!session) return false; // need a session to record the marker; try next tick

  const ok = await sendDiscord('🟢 **HL liq alerts armed** — webhook OK. You’ll be paged when an open position nears liquidation (warn ≤8% / crit ≤4% by default).');
  if (!ok) return false; // wrong webhook → don't record, retry next tick
  await writeAnalysisLog({ sessionId: session.id, source: ARMED_SOURCE, severity: 'info', message: 'LIQ-ALERTS ARMED (webhook confirmed)' }).catch(() => {});
  return true;
}

/** Highest tier already alerted per coin (this session) within the dedup window. */
async function priorTiersForSession(sessionId: string, sinceMs: number): Promise<Map<string, LiqTier>> {
  const map = new Map<string, LiqTier>();
  const { data } = await getServiceRoleClient()
    .from('analysis_log')
    .select('message, created_at')
    .eq('session_id', sessionId)
    .eq('source', 'liq-alert')
    .gte('created_at', new Date(sinceMs).toISOString());
  for (const r of (data ?? []) as Array<{ message: string }>) {
    const p = parseLogTier(r.message);
    if (!p) continue;
    const prev = map.get(p.coin);
    if (!prev || TIER_RANK[p.tier] > TIER_RANK[prev]) map.set(p.coin, p.tier);
  }
  return map;
}

/**
 * Scan open positions for liquidation proximity and page Discord on escalation.
 * NOTIFY-ONLY; safe to call every cron tick regardless of AUTO_EXIT_ENABLED.
 */
export async function scanAndAlertLiqProximity(now: number = Date.now()): Promise<LiqAlertScanResult> {
  if (!isDiscordConfigured()) return { skipped: 'no-discord-webhook', scanned: 0, warned: 0, critical: 0, paged: 0 };

  // Armed-once confirmation: the FIRST tick after the webhook is set sends a single
  // "alerts armed ✅" so the operator knows the webhook is wired — recorded only on a
  // SUCCESSFUL send, so a wrong/typo'd webhook keeps retrying until it works.
  const armed = await maybeSendArmedPing();

  // Real liq prices come from the clearinghouse (live account). No address → skip
  // (the formula-liq fallback for paper lives in the watch path, not here).
  const address = getHlAccountAddress();
  if (!address) return { skipped: 'no-hl-address', armed, scanned: 0, warned: 0, critical: 0, paged: 0 };

  const candidates = await listExitCandidates();
  if (candidates.length === 0) return { armed, scanned: 0, warned: 0, critical: 0, paged: 0 };

  // Thresholds: env overrides (LIQ_ALERT_WARN_PCT / LIQ_ALERT_CRIT_PCT) else 8% / 4%.
  const cfg: LiqAlertConfig = {
    warnPct: Number(process.env.LIQ_ALERT_WARN_PCT) || DEFAULT_LIQ_ALERT_CONFIG.warnPct,
    critPct: Number(process.env.LIQ_ALERT_CRIT_PCT) || DEFAULT_LIQ_ALERT_CONFIG.critPct,
  };

  const network = validateEnv().HL_NETWORK;
  // Uncached — this runs once per cron tick and must see a FRESH read; memoizing
  // across ticks could mask a position change for a single server-side reader.
  const [ch, mids] = await Promise.all([
    fetchClearinghouseState(address, { uncached: true }),
    fetchAllMids(network, { uncached: true }),
  ]);
  // coin → { liqPx, side } from the real account book.
  const byCoin = new Map<string, { liqPx: number | null; side: 'long' | 'short' }>();
  for (const p of ch.positions) byCoin.set(p.coin.toUpperCase(), { liqPx: p.liquidationPx, side: p.side });

  // Prior-alert state per session (one query per distinct session — usually 1).
  const priorBySession = new Map<string, Map<string, LiqTier>>();
  for (const c of candidates) {
    if (!priorBySession.has(c.sessionId)) priorBySession.set(c.sessionId, await priorTiersForSession(c.sessionId, now - DEDUP_WINDOW_MS));
  }

  let warned = 0, critical = 0, paged = 0;
  for (const c of candidates) {
    const coin = c.coin.toUpperCase();
    const pos = byCoin.get(coin);
    const markPx = mids[coin];
    if (!pos || pos.liqPx == null || !Number.isFinite(markPx) || markPx <= 0) continue;
    const distPct = liqDistancePct(markPx, pos.liqPx);
    const tier = liqTier(distPct, cfg);
    if (tier === 'warn') warned++;
    if (tier === 'critical') critical++;
    if (tier === 'none') continue;

    const prior = priorBySession.get(c.sessionId)?.get(coin) ?? 'none';
    if (!shouldAlert(tier, prior)) continue;

    const ok = await sendDiscord(formatLiqDiscord({ coin, side: pos.side, tier, distPct, liqPx: pos.liqPx, markPx }));
    // Record state for dedup EVEN if the Discord post failed transiently? No — only
    // record on a successful page so a failed send retries next tick.
    if (ok) {
      paged++;
      priorBySession.get(c.sessionId)?.set(coin, tier);
      await writeAnalysisLog({
        sessionId: c.sessionId,
        source: 'liq-alert',
        severity: tier === 'critical' ? 'danger' : 'warn',
        message: liqLogLine(coin, tier, distPct, pos.liqPx, markPx),
      }).catch(() => {});
    }
  }

  return { scanned: candidates.length, warned, critical, paged };
}
