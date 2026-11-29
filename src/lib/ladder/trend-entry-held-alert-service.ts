/**
 * Sends the trend-entry-held Discord note (pure rules: trend-entry-held-business-logic.ts).
 * ADVISORY ONLY: it changes no ladder and no rung.
 *
 * The alerted keys live as a JSON list in the `detail` of one scout_heartbeat row (source
 * 'trend-entry-held'), so the cron's separate instances share them. Delivery is at least
 * once: the send goes out BEFORE the write, and the write is a compare-and-set on the
 * last_tick_at this tick read. Two overlapping ticks can both send the same line; a duplicate
 * beats a lost one. Fail-soft: the caller .catch'es it, and it never delays a fire.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { parseHeldKeys, planHeldAlert, type HeldEntry } from './trend-entry-held-business-logic';

/** Messages per tick: a bound on the Discord sends, far above the held entries of a real book. */
const HELD_MESSAGES_MAX = 5;

const TREND_ENTRY_HELD_SOURCE = 'trend-entry-held';

export async function alertHeldTrendEntries(held: HeldEntry[], now: number): Promise<void> {
  if (held.length === 0) return;
  const rows = () => getServiceRoleClient().from('scout_heartbeat');
  const { data, error } = await rows().select('detail, last_tick_at').eq('source', TREND_ENTRY_HELD_SOURCE).maybeSingle();
  if (error) throw new Error(`trend-entry-held: key read failed: ${error.message}`);
  const row = data as { detail: string | null; last_tick_at: string } | null;
  const stored = row?.detail ?? null;
  // One message per HELD_LINES_MAX rungs. A failed send stops the loop: the keys of the
  // messages sent so far are stored, and the next tick sends the rest.
  const before = parseHeldKeys(stored);
  let keys = before;
  for (let n = 0; n < HELD_MESSAGES_MAX; n++) {
    const plan = planHeldAlert(held, keys);
    if (!plan.message || !(await sendDiscord(plan.message, 'HL Ladder Guard'))) break;
    keys = plan.keys;
  }
  if (keys === before) return;

  const change = { detail: JSON.stringify(keys), status: 'ok', last_tick_at: new Date(now).toISOString() };
  // Compare-and-set on last_tick_at (every write sets a new one), not on detail: the key
  // list would put kilobytes into the request URL.
  const write = row
    ? await rows().update(change).eq('source', TREND_ENTRY_HELD_SOURCE).eq('last_tick_at', row.last_tick_at)
    : await rows().upsert({ source: TREND_ENTRY_HELD_SOURCE, ...change }, { onConflict: 'source', ignoreDuplicates: true });
  if (write.error) throw new Error(`trend-entry-held: key write failed: ${write.error.message}`);
}
