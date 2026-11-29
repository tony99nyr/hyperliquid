/**
 * PURE state machine for the flip guard's stance outage alert. The state lives on one
 * scout_heartbeat row (status + last_tick_at = when the current state began).
 *
 * - ok: the stance is readable, or no trend ladder is armed.
 * - failing: the stance is unreadable for less than STANCE_OUTAGE_ALERT_AFTER_MS. No
 *   alert yet, so one timeout or one 5xx between two cron ticks stays quiet.
 * - unreadable: the outage alert went out. One recovery alert goes out when the stance
 *   is readable again.
 *
 * With no armed trend ladder the state resets to ok, so a later outage always alerts
 * again. A reset after an outage alert sends a closing alert.
 */

export type StanceOutageStatus = 'ok' | 'failing' | 'unreadable';

/**
 * Debounce before the outage alert (the cron ticks about every 2 min, so about five
 * failed reads in a row). Accepted trade: an armed trend ladder can go unguarded for up
 * to 10 min with no alert, so one timeout or one 5xx does not page the operator.
 */
export const STANCE_OUTAGE_ALERT_AFTER_MS = 10 * 60_000;

export interface StanceOutageStep {
  next: StanceOutageStatus;
  /** Keep the start time of the current state (failing → unreadable). */
  keepSince: boolean;
  /** down: outage alert; up: readable again; closed: the outage ended with no trend ladder armed. */
  alert: 'down' | 'up' | 'closed' | null;
}

export function parseStanceOutageStatus(raw: unknown): StanceOutageStatus {
  return raw === 'failing' || raw === 'unreadable' ? raw : 'ok';
}

/**
 * The next state, or null when it does not change.
 * @param unguarded armed trend ladders exist and at least one has no readable stance.
 * @param armed armed trend ladders exist.
 */
export function stanceOutageStep(
  status: StanceOutageStatus,
  sinceMs: number | null,
  unguarded: boolean,
  armed: boolean,
  now: number,
): StanceOutageStep | null {
  if (!armed || !unguarded) {
    if (status === 'ok') return null;
    if (status === 'failing') return { next: 'ok', keepSince: false, alert: null };
    return { next: 'ok', keepSince: false, alert: armed ? 'up' : 'closed' };
  }
  if (status === 'ok') return { next: 'failing', keepSince: false, alert: null };
  if (status === 'failing') {
    // An unparseable start time counts as old: fail toward alerting.
    const age = sinceMs === null ? Infinity : now - sinceMs;
    return age >= STANCE_OUTAGE_ALERT_AFTER_MS ? { next: 'unreadable', keepSince: true, alert: 'down' } : null;
  }
  return null;
}
