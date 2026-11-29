/**
 * Trend entry held — PURE. A trend-follow open or add whose trigger is met can be held:
 * guard 3c skips it on a flipped stance, and guard 5a (and its watcher twin)
 * skips it as `trend-entry-overrun`. The ladder stays armed and retries every tick, so
 * without a note the operator learns of it only at expiry. The watcher sends one Discord
 * line the first time each entry rung is held for each reason.
 *
 * An unreadable stance, or one without the coin, gets no line here: the flip guard
 * already sends one debounced outage alert for both, and one bad read between two ticks
 * must not page per rung.
 */

import { plain } from './trend-alert-business-logic';

/** The skip reasons that hold a trend entry, with the operator text for each. */
const HELD_REASONS: Record<string, string> = {
  'trend-stance-flipped': 'the 8h stance left bullish (the flip guard disarms the ladder on its next run)',
  'trend-entry-overrun': 'the price is already past a later rung of the plan, so a fill now would land beyond it',
};

/** How many alerted keys that are no longer held the store keeps (rung ids are UUIDs and
 *  never come back). Keys still held are always kept. */
export const HELD_KEYS_MAX = 50;
/** Lines per message: the header plus this many lines stays under the 1800-character cut
 *  of sendDiscord. The service sends the rest in more messages. */
export const HELD_LINES_MAX = 8;

export interface HeldEntry {
  ladderId: string;
  ladderTitle: string;
  rungId: string;
  coin: string;
  action: string;
  reason: string;
}

const heldKey = (h: Pick<HeldEntry, 'rungId' | 'reason'>): string => `${h.rungId}:${h.reason}`;

/** Is this skip reason one that holds a trend entry and gets a note? */
export function isNotedHoldReason(reason: string | null): reason is string {
  return reason != null && Object.hasOwn(HELD_REASONS, reason);
}

/** Parse the stored key list. A missing or malformed value counts as empty. */
export function parseHeldKeys(stored: string | null | undefined): string[] {
  if (!stored) return [];
  try {
    const value: unknown = JSON.parse(stored);
    return Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The Discord message for the entries not alerted before (null when none), and the key
 * list to store after a send. The message holds at most HELD_LINES_MAX lines, and only
 * their keys are stored, so a second call sends the rest. The cap drops only keys that
 * are no longer held: a key still held is never evicted and paged again.
 */
export function planHeldAlert(held: HeldEntry[], alerted: string[]): { message: string | null; keys: string[] } {
  const seen = new Set(alerted);
  const fresh: HeldEntry[] = [];
  for (const h of held) {
    if (!isNotedHoldReason(h.reason) || seen.has(heldKey(h))) continue;
    seen.add(heldKey(h));
    fresh.push(h);
  }
  if (fresh.length === 0) return { message: null, keys: alerted };
  const sent = fresh.slice(0, HELD_LINES_MAX);
  const lines = sent.map(
    (h) => `• ${h.ladderId.slice(0, 8)} "${plain(h.ladderTitle, 60)}" ${plain(h.coin, 12)} ${h.action}: ${HELD_REASONS[h.reason]}`,
  );
  const message =
    `⏸️ Trend entry HELD (first time for this rung and reason). The ladder stays armed and retries every tick; ` +
    `it fires if the condition clears, else it can expire unfired. Disarm it by hand if the plan is dead.\n${lines.join('\n')}`;
  const stillHeld = new Set(held.map(heldKey));
  const kept = [...alerted.filter((k) => stillHeld.has(k)), ...sent.map(heldKey)];
  const old = alerted.filter((k) => !stillHeld.has(k));
  return { message, keys: [...old.slice(Math.max(0, old.length - (HELD_KEYS_MAX - kept.length))), ...kept] };
}
