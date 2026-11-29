/**
 * The Discord line for a ladder fire that threw. The watcher records a thrown fire as a
 * `fire-threw:` skip and the cron route pings the healthcheck `fail`, but that ping names
 * no ladder. This line names the ladder and the rung, so the operator knows which book
 * to check: a throw after the claim can follow a real fill.
 *
 * Every due rung is named, five to a message. Each rung is named at most once per 30 min
 * on one instance (the watcher retries every tick). A rung's slot is taken before the
 * send and given back if the send fails, so the next tick tries again. Fail-soft: it
 * never throws.
 */

import 'server-only';
import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { plain } from './trend-alert-business-logic';

export interface ThrownFire {
  ladderId: string;
  ladderTitle: string;
  rungId: string;
  error: string;
}

const FIRE_THREW_ALERT_MS = 30 * 60_000;
const alertedAt = new Map<string, number>();

/** Test hook: forgets the alerts this instance sent. */
export function clearFireThrewAlerts(): void {
  alertedAt.clear();
}

/** Lines per message, so one message stays under the Discord cap. */
const LINES_PER_MESSAGE = 5;

export async function alertThrownFires(thrown: ThrownFire[], now: number): Promise<void> {
  try {
    for (const [rungId, at] of alertedAt) if (now - at >= FIRE_THREW_ALERT_MS) alertedAt.delete(rungId);
    const due = thrown.filter((t) => !alertedAt.has(t.rungId));
    // Every due rung gets its line: a throw after a one-shot claim may never repeat. The
    // messages go out together, so a slow webhook costs the tick one send timeout.
    const parts: ThrownFire[][] = [];
    for (let i = 0; i < due.length; i += LINES_PER_MESSAGE) parts.push(due.slice(i, i + LINES_PER_MESSAGE));
    await Promise.all(
      parts.map(async (part) => {
        const lines = part.map((t) => `• ladder ${t.ladderId.slice(0, 8)} "${plain(t.ladderTitle, 60)}" rung ${t.rungId.slice(0, 8)}: ${plain(t.error, 120)}`);
        const msg =
          `⚠️ Ladder fire THREW for ${due.length} rung(s). The rest of each ladder waits for the next tick. ` +
          `A throw after the claim can follow a real fill: check the position and the rung on the exchange.\n${lines.join('\n')}`;
        for (const t of part) alertedAt.set(t.rungId, now);
        if (!(await sendDiscord(msg, 'HL Ladder Guard').catch(() => false))) for (const t of part) alertedAt.delete(t.rungId);
      }),
    );
  } catch (e) {
    console.warn(`ladder-watch: thrown-fire alert failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
