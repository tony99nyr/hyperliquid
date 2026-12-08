/**
 * Trend flip guard — DISARM-ONLY enforcement of the 8h-regime dead-zone rule for
 * trend-follow ladders (mirrors the retired leverage lane's `checkLeverageUnwind`
 * regime trigger, and the leader guard's disarm-only pattern).
 *
 * For every ARMED trend-follow ladder: read the iamrossi stance; when the system
 * has LEFT bullish (regime flip) or gone to cash on the coin, the entry thesis is
 * dead → disarmLadder + alert (analysis_log + Discord). The native resting stop
 * keeps protecting any open position; CLOSING stays human. An unreadable stance is
 * "cannot verify" — the guard disarms nothing (never treats an outage as a flip), but
 * the fire path pauses the ladder's open/add rungs until the stance reads again
 * (guard 3c, trend-entry-gate-business-logic.ts), and the guard sends one alert per
 * outage, so the operator knows the armed trend ladders with an entry that can still fire are unguarded. The outage state
 * lives on a scout_heartbeat row (source 'trend-stance'), so the cron's separate
 * instances share it. Runs from the ladder-watch cron, .catch'd.
 * **This service can never fire, open, or close anything.**
 */

import 'server-only';
import { listLaddersWithRungs, disarmLadder } from './ladder-service';
import { fetchTrendStance, stanceFor, TREND_BULLISH_CONF_MIN, type TrendStanceSnapshot } from './trend-stance-service';
import { entryGateClosed, type LadderWithRungs } from './ladder-types';
import { isTrendLadderTitle, plain } from './trend-alert-business-logic';
import { isRegimeFlipped } from './trend-entry-gate-business-logic';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { getActiveSession } from '@/lib/cockpit/session-service';
import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { parseStanceOutageStatus, stanceOutageStep } from './trend-stance-outage-business-logic';

export interface TrendFlipGuardSummary {
  checked: number;
  disarmed: { ladderId: string; reason: string }[];
  /** True when armed trend ladders exist but the stance could not be read this tick. */
  stanceUnreadable: boolean;
  /** Flipped ladders whose disarm threw: they stay armed. */
  disarmFailed: { ladderId: string; error: string }[];
}

/** One failed-disarm alert per ladder per this window, on one instance. */
const DISARM_FAILED_ALERT_MS = 30 * 60_000;
const disarmFailedAlertAt = new Map<string, number>();

/** Test hook: forgets the failed-disarm alerts this instance sent. */
export function clearDisarmFailedAlerts(): void {
  disarmFailedAlertAt.clear();
}

/** The scout_heartbeat row that holds the stance outage state across cron instances. */
export const STANCE_OUTAGE_SOURCE = 'trend-stance';

/**
 * Advance the outage state (pure rules: trend-stance-outage-business-logic.ts) and send
 * its Discord alert. Delivery is at least once: the alert goes out BEFORE the state
 * write, so a failed send, or an instance that stops between the two, leaves the old
 * state and the next tick sends again. The write is a compare-and-set on the status and
 * start time that this tick read, so a slow tick never overwrites a newer state; when a
 * newer state contradicts the alert this tick sent, a correction follows. Two
 * overlapping instances can both send the same alert; a duplicate beats a lost one.
 * Discord only: an analysis_log line would repeat with each retry. Fail-soft: an error
 * here never stops the guard.
 */
async function trackStanceOutage(unguardedCount: number, armedCount: number, now: number, stanceRead: boolean): Promise<void> {
  try {
    const client = getServiceRoleClient();
    const rows = () => client.from('scout_heartbeat');
    const { data, error } = await rows().select('status, last_tick_at').eq('source', STANCE_OUTAGE_SOURCE).maybeSingle();
    if (error) return void console.warn(`trend-flip-guard: outage state read failed: ${error.message}`);
    const row = data as { status: string | null; last_tick_at: string } | null;
    const since = row ? Date.parse(row.last_tick_at) : NaN;
    const step = stanceOutageStep(parseStanceOutageStatus(row?.status), Number.isFinite(since) ? since : null, unguardedCount > 0, armedCount > 0, now);
    if (!step) return;

    if (step.alert) {
      const msg =
        step.alert === 'down'
          ? `⚠️ Trend flip guard ${stanceRead ? 'has NO STANCE' : 'CANNOT READ the iamrossi 8h stance'} for ${unguardedCount} of ${armedCount} armed trend ladder(s): ` +
            `a regime flip will not disarm them, and their new entries (open/add rungs) are paused, until the stance is readable again. ` +
            `Exits and stop moves still fire. ` +
            (stanceRead
              ? `The stance reads, but has no entry for their coin: check the iamrossi stance route.`
              : `Check IAMROSSI_STANCE_URL, IAMROSSI_STANCE_ACCESS_CLIENT_ID / _SECRET and the iamrossi stance route.`)
          : step.alert === 'up' && stanceRead
            ? `✅ Trend flip guard: no trend entry that can still fire lacks the iamrossi 8h stance now, so the outage pauses no entry; any remaining entry may fire where the stance is still bullish.`
            : step.alert === 'up'
              ? `✅ Trend flip guard: no armed trend ladder has an entry that can still fire now, so the outage pauses no entry. The stance is still unreadable, so a flip will not disarm the armed ones.`
              : `✅ Trend flip guard: no armed trend ladder has an entry rung now, so the stance outage no longer leaves one unguarded (the stance was not checked again).`;
      if (!(await sendDiscord(msg, 'HL Ladder Guard'))) return; // the next tick sends again
    }

    const change = { status: step.next, detail: step.next === 'ok' ? null : `${unguardedCount} armed trend ladder(s) without a readable stance`, ...(step.keepSince ? {} : { last_tick_at: new Date(now).toISOString() }) };
    let write;
    if (row) {
      const update = rows().update(change).eq('source', STANCE_OUTAGE_SOURCE).eq('last_tick_at', row.last_tick_at);
      write = await (row.status === null ? update.is('status', null) : update.eq('status', row.status)).select('status');
    } else {
      write = await rows().upsert({ source: STANCE_OUTAGE_SOURCE, last_tick_at: new Date(now).toISOString(), ...change }, { onConflict: 'source', ignoreDuplicates: true }).select('status');
    }
    if (write.error) return void console.warn(`trend-flip-guard: outage state write failed: ${write.error.message}`);
    if (!step.alert || (write.data ?? []).length > 0) return;
    // A newer tick changed the state between this tick's read and its write. When that
    // state contradicts the alert just sent, say so, so the operator is not left with it.
    const latest = await rows().select('status').eq('source', STANCE_OUTAGE_SOURCE).maybeSingle();
    const latestStatus = parseStanceOutageStatus((latest.data as { status?: string | null } | null)?.status);
    if (!latest.error && (latestStatus === 'unreadable') !== (step.next === 'unreadable')) {
      await sendDiscord(
        `↩️ Trend flip guard: a concurrent check overtook the last stance alert. Stance outage state now: ${latestStatus}; the next checks confirm it.`,
        'HL Ladder Guard',
      );
    }
  } catch (e) {
    console.warn(`trend-flip-guard: outage tracking failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function runTrendFlipGuard(now = Date.now()): Promise<TrendFlipGuardSummary> {
  const summary: TrendFlipGuardSummary = { checked: 0, disarmed: [], stanceUnreadable: false, disarmFailed: [] };

  // ANCHORED title match (title starts `<COIN> trend-follow `), the same test as the fire
  // path's guard 3c — the guard holds disarm authority, so a loose substring must never
  // rope in an operator ladder. Each ladder is then checked on its entry rungs' own coins;
  // a ladder with no entry rung has nothing to guard, so it is out of the guard and its counts.
  const armed = (await listLaddersWithRungs('armed')).filter((l) => isTrendLadderTitle(l.title) && guardedCoins(l.rungs).length > 0);
  summary.checked = armed.length;
  if (armed.length === 0) {
    await trackStanceOutage(0, 0, now, false); // resets a stale outage state, sends nothing
    return summary;
  }

  // Null also covers a missing or malformed URL or Access pair: an armed trend ladder with no
  // readable stance is unguarded, whatever the cause.
  // The outage counts only the ladders with an entry that can still fire: a fired,
  // cancelled or past-deadline entry has nothing left for the stance to hold back.
  const snapshot = await fetchTrendStance(now);
  if (!snapshot) {
    summary.stanceUnreadable = true;
    await trackStanceOutage(armed.filter((l) => guardedCoins(l.rungs.filter((r) => canStillEnter(r, now))).length > 0).length, armed.length, now, false);
    return summary;
  }
  // A readable snapshot without a ladder's coin leaves that ladder unguarded too.
  const unguarded = armed.filter((l) => guardedCoins(l.rungs.filter((r) => canStillEnter(r, now))).some((coin) => !stanceFor(snapshot, coin))).length;

  await disarmFlipped(armed, snapshot, summary, now);
  // After the disarms, so an outage alert never delays one.
  await trackStanceOutage(unguarded, armed.length, now, true);
  return summary;
}

/** A pending rung whose entry deadline has not passed: only such an entry can still fire. */
const canStillEnter = (r: LadderWithRungs['rungs'][number], now: number): boolean => r.status === 'pending' && !entryGateClosed(r, now);

/**
 * The coins whose stance a trend ladder's entry thesis rests on: those of its open and
 * add rungs, the rungs that guard 3c checks, each on its own coin. A ladder with no
 * entry rung gets none: it has no entry thesis for a flip to end, only an exit to manage.
 * The disarm decision passes the rungs of every status (a fired entry's position still
 * rests on the thesis). The outage count passes only the entries that can still fire.
 */
function guardedCoins(rungs: LadderWithRungs['rungs']): string[] {
  const coins = rungs.filter((r) => r.action === 'open' || r.action === 'add').map((r) => (r.coin ?? '').toUpperCase());
  return [...new Set(coins.filter(Boolean))];
}

/**
 * Disarm each flipped ladder. A throw on one ladder does not skip the others: the
 * summary records it in disarmFailed, so the cron log keeps the disarms that worked
 * and the cron route keeps the ladder out of this tick's fire pass. A ladder whose
 * disarm failed stays armed, so the operator gets one Discord alert to disarm it by
 * hand, sent after every disarm (an alert never delays one).
 */
async function disarmFlipped(
  armed: LadderWithRungs[],
  snapshot: TrendStanceSnapshot,
  summary: TrendFlipGuardSummary,
  now: number,
): Promise<void> {
  const failed: { ladder: LadderWithRungs; error: string }[] = [];
  // Forget a ladder that left the armed list (disarmed by hand, expired): a re-arm alerts again.
  const armedIds = new Set(armed.map((l) => l.id));
  for (const id of disarmFailedAlertAt.keys()) if (!armedIds.has(id)) disarmFailedAlertAt.delete(id);
  for (const ladder of armed) {
    try {
      await disarmIfFlipped(ladder, snapshot, summary);
      // Disarmed: a failure after a re-arm alerts again.
      if (summary.disarmed.some((d) => d.ladderId === ladder.id)) disarmFailedAlertAt.delete(ladder.id);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.warn(`trend-flip-guard: disarm of ${ladder.id} failed: ${error}`);
      summary.disarmFailed.push({ ladderId: ladder.id, error });
      failed.push({ ladder, error });
    }
  }
  await alertDisarmFailed(failed, now).catch(() => {}); // the fire-pass skip never depends on it
}

/**
 * One Discord message for this tick's failed disarms, so a database outage costs one
 * send, not one per ladder. Each ladder is in it at most once per 30 min on an
 * instance (the guard retries every tick). A ladder's slot is taken before the send
 * and given back if the send fails, so the next tick tries again.
 */
async function alertDisarmFailed(failed: { ladder: LadderWithRungs; error: string }[], now: number): Promise<void> {
  const due = failed.filter(({ ladder }) => {
    const last = disarmFailedAlertAt.get(ladder.id);
    return last === undefined || now - last >= DISARM_FAILED_ALERT_MS;
  });
  if (due.length === 0) return;
  // Only the ladders with a full line take a slot: the rest get one on a later tick.
  const named = due.slice(0, 5);
  const lines = named.map(({ ladder, error }) => `• ${ladder.id.slice(0, 8)} "${plain(ladder.title, 60)}": ${plain(error, 120)}`);
  const rest = failed.filter((f) => !named.includes(f)).map(({ ladder }) => ladder.id.slice(0, 8));
  const more = rest.length > 0 ? `\n• and ${rest.length} more: ${rest.slice(0, 40).join(', ')}${rest.length > 40 ? ', …' : ''}` : '';
  const msg =
    `🛑 DISARM BY HAND: the 8h stance flipped, but the auto-disarm FAILED for ${failed.length} trend ladder(s). ` +
    `They are STILL ARMED. The watcher skips them only on ticks that see the flip.\n${lines.join('\n')}${more}`;
  for (const { ladder } of named) disarmFailedAlertAt.set(ladder.id, now);
  if (!(await sendDiscord(msg, 'HL Ladder Guard').catch(() => false))) {
    for (const { ladder } of named) disarmFailedAlertAt.delete(ladder.id);
  }
}

async function disarmIfFlipped(ladder: LadderWithRungs, snapshot: TrendStanceSnapshot, summary: TrendFlipGuardSummary): Promise<void> {
  // The first entry coin whose stance flipped. A multi-coin ladder is disarmed whole:
  // its entry thesis is dead for that coin, and disarm only reduces risk.
  const coin = guardedCoins(ladder.rungs).find((c) => isRegimeFlipped(stanceFor(snapshot, c)));
  const stance = coin ? stanceFor(snapshot, coin) : null;
  if (!stance) return; // isRegimeFlipped is false for an absent stance

  const why = `${coin} 8h stance left bullish (now ${stance.regime}/${Math.round(stance.regimeConfidence * 100)}%, ${stance.position}${stance.enabled ? '' : ', system disabled'})`;
  const reason = `trend-flip: ${why}`;
  if (!(await disarmLadder(ladder.id, reason))) return; // done or expired meanwhile
  summary.disarmed.push({ ladderId: ladder.id, reason });
  const msg =
    `🛑 Ladder ${ladder.id.slice(0, 8)} "${ladder.title}" AUTO-DISARMED — ${reason}. ` +
    `Pending rungs will not fire; any open position keeps its resting stop — REVIEW THE EXIT yourself ` +
    `(the guard never closes). Entry bar was bullish ≥ ${Math.round(TREND_BULLISH_CONF_MIN * 100)}% + holding.`;
  const session = await getActiveSession().catch(() => null);
  if (session) await writeAnalysisLog({ sessionId: session.id, source: 'trend-flip-guard', severity: 'warn', message: msg }).catch(() => {});
  await sendDiscord(msg, 'HL Ladder Guard');
}
