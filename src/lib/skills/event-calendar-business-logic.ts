/**
 * Event-calendar — PURE (fixture-tested). Turns the ECONOMIC_EVENTS list into the
 * upcoming-events view the desk-review leads with + the prep-window check the cron
 * reminder fires on. No Date.now() — the caller injects `now`, so it's deterministic.
 */

import { ECONOMIC_EVENTS, type EconEvent } from './economic-events';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export interface UpcomingEvent extends EconEvent {
  atMs: number;
  msOut: number;
  daysOut: number; // whole days
  hoursOut: number; // whole hours after the days
  prepLeadMs: number;
  /** now is inside [print − prepLead, print] — the window to prep + arm the straddle. */
  prepDue: boolean;
}

/** Future events within `horizonDays`, soonest first, with time-out + prep-window fields. PURE. */
export function upcomingEvents(now: number, horizonDays = 10, events: EconEvent[] = ECONOMIC_EVENTS): UpcomingEvent[] {
  return events
    .map((e) => ({ e, atMs: Date.parse(e.atIso) }))
    .filter((x) => Number.isFinite(x.atMs) && x.atMs > now && x.atMs - now <= horizonDays * DAY)
    .sort((a, b) => a.atMs - b.atMs)
    .map(({ e, atMs }) => {
      const msOut = atMs - now;
      const prepLeadMs = Math.max(0, (e.prepLeadMinutes ?? 30)) * MIN;
      return {
        ...e,
        atMs,
        msOut,
        daysOut: Math.floor(msOut / DAY),
        hoursOut: Math.floor((msOut % DAY) / HOUR),
        prepLeadMs,
        prepDue: msOut > 0 && msOut <= prepLeadMs,
      };
    });
}

/** The event relevant to a PRE/POST-print blackout: the soonest event whose print is
 *  either still ahead OR printed within the last `pastBufferMs` (a blackout that lifts
 *  at the print INSTANT re-legalizes entries mid-keynote — review 08-20). Returns the
 *  event + signed msOut (negative = printed that long ago), or null. PURE. */
export function nearestBlackoutEvent(
  now: number,
  pastBufferMs: number,
  events: EconEvent[] = ECONOMIC_EVENTS,
): { name: string; msOut: number } | null {
  const nearest = events
    .map((e) => ({ name: e.name, msOut: Date.parse(e.atIso) - now }))
    .filter((x) => Number.isFinite(x.msOut) && x.msOut > -pastBufferMs)
    .sort((a, b) => a.msOut - b.msOut)[0];
  return nearest ?? null;
}

/** The calendar entry that prints at `printMs`, or null. The match is on the instant,
 *  not on the text: `2026-12-09T19:00:00Z` and `2026-12-09T19:00:00.000Z` are one print. PURE. */
export function eventAtPrint(printMs: number, events: EconEvent[] = ECONOMIC_EVENTS): EconEvent | null {
  if (!Number.isFinite(printMs)) return null;
  return events.find((e) => Date.parse(e.atIso) === printMs) ?? null;
}

/** The manual prep command for an event, safe to paste into a shell. An event name has
 *  spaces and parentheses ("CPI (Nov data)"), so the name is single-quoted. PURE. */
export function straddlePrepCommand(coin: string, name: string, atMs: number): string {
  const quoted = `'${name.replace(/'/g, `'\\''`)}'`;
  return `pnpm straddle:prep --coin ${coin} --event ${quoted} --print ${new Date(atMs).toISOString()}`;
}

/** TRUE when the hand-curated calendar has NO future entries at all — the event
 *  blackout is then structurally inert (fail-open) and the operator must curate
 *  economic-events.ts. Distinct from a genuinely quiet 10-day window. PURE. */
export function calendarExhausted(now: number, events: EconEvent[] = ECONOMIC_EVENTS): boolean {
  return !events.some((e) => {
    const at = Date.parse(e.atIso);
    return Number.isFinite(at) && at > now;
  });
}

/** Auto-drafter expiry discipline (08-23): a draft whose window crosses a scheduled
 *  binary print invites a fire into the event (the ETH trend draft expired THROUGH the
 *  Warsh keynote — twice). Clamp a draft's natural expiry to `eventAt − preEventBufferMs`
 *  (default 72h — the event skeptic's no-fresh-fire window); if the clamped life is
 *  under `minLifeMs`, drafting isn't worth it — SKIP. Null = skip drafting. PURE. */
export function clampDraftExpiryForEvents(
  now: number,
  naturalExpiryMs: number,
  preEventBufferMs: number = 72 * HOUR,
  minLifeMs: number = 6 * HOUR,
  events: EconEvent[] = ECONOMIC_EVENTS,
): number | null {
  let expiry = naturalExpiryMs;
  for (const e of events) {
    const at = Date.parse(e.atIso);
    if (!Number.isFinite(at) || at <= now) continue;
    if (at - preEventBufferMs < expiry) expiry = at - preEventBufferMs;
  }
  return expiry - now >= minLifeMs ? expiry : null;
}

/** The single event whose prep window is active right now (soonest), or null. PURE. */
export function prepDueEvent(now: number, events: EconEvent[] = ECONOMIC_EVENTS): UpcomingEvent | null {
  return upcomingEvents(now, 1, events).find((e) => e.prepDue) ?? null;
}

/** One-line desk descriptor. PURE. */
export function eventDeskLine(e: UpcomingEvent): string {
  const when =
    e.daysOut > 0
      ? `${e.daysOut}d ${e.hoursOut}h`
      : e.hoursOut > 0
        ? `${e.hoursOut}h ${Math.floor((e.msOut % HOUR) / MIN)}m`
        : `${Math.floor(e.msOut / MIN)}m`;
  const iso = new Date(e.atMs).toISOString().slice(0, 16).replace('T', ' ');
  return `⏰ ${e.name} in ${when} (${iso} UTC)${e.straddleCoin ? ` — straddle ${e.straddleCoin}` : ''}${e.prepDue ? '  🚨 PREP + ARM NOW' : ''}`;
}
