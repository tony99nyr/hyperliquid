/**
 * Economic-event calendar — the source of truth for scheduled macro events the desk
 * trades (FOMC, CPI, NFP, …). Edit this list to add/remove events. A TS const (not a
 * JSON file read at runtime) so it's compiled into both the desk-review script AND the
 * production cron bundle without fragile fs access.
 *
 * `prepLeadMinutes` is how long before the print the event-prep alert fires (default 30)
 * — enough time to run `straddle:prep` off a fresh reference and arm. Remove past events
 * during curation; a stale-but-future typo just shows up wrong in the desk read.
 */

export interface EconEvent {
  /** Short name shown on the desk + in the ping (e.g. "FOMC"). */
  name: string;
  /** ISO-8601 UTC of the print/decision (e.g. "2026-07-29T18:00:00Z"). */
  atIso: string;
  /** One-liner of context (what it is, presser time, etc.). */
  note?: string;
  /** Suggested straddle asset for the event play (BTC = cleanest macro proxy). */
  straddleCoin?: string;
  /** Minutes before the print the prep-alert fires (default 30). Set 0 for an
   *  AWARENESS-ONLY entry: it still feeds the desk read, the scout blackout and the
   *  drafter expiry clamp, but it never fires the prep ping. */
  prepLeadMinutes?: number;
}

export const ECONOMIC_EVENTS: EconEvent[] = [
  // (Retail sales Nov 17 and NVIDIA Nov 17 printed before the 2026-11-23 retro; pruned at
  // the 2026-11-30 retro. The straddle shadow replay matches legs by the print
  // timestamp in each ladder's thesis, not this list.)
  {
    name: 'CPI (Nov data)',
    atIso: '2026-12-10T13:30:00Z',
    note: 'BLS CPI 08:30 ET / 13:30 UTC (EST; verified BLS schedule 2026-11-23). Binary macro — straddle it.',
    straddleCoin: 'BTC',
    prepLeadMinutes: 30,
  },
  {
    name: 'CPI (Dec data)',
    atIso: '2027-01-13T13:30:00Z',
    note: 'BLS CPI 08:30 ET / 13:30 UTC (EST; verified BLS schedule 2026-11-23). Binary macro — straddle it.',
    straddleCoin: 'BTC',
    prepLeadMinutes: 30,
  },
  {
    name: 'CPI (Jan data)',
    atIso: '2027-02-11T13:30:00Z',
    note: 'BLS CPI 08:30 ET / 13:30 UTC (EST; verified BLS schedule 2026-11-30). Binary macro, straddle it.',
    straddleCoin: 'BTC',
    prepLeadMinutes: 30,
  },
  {
    name: 'FOMC (Dec)',
    atIso: '2026-12-09T19:00:00Z',
    note:
      'Rate decision 14:00 ET / 19:00 UTC (Dec 8-9 meeting, verified Fed calendar 2026-11-23; EST) + presser 19:30. Dot-plot/SEP meeting, ' +
      'Warsh Fed #3 — binary macro, straddle it.',
    straddleCoin: 'BTC',
    prepLeadMinutes: 30,
  },
  {
    name: 'FOMC (Jan)',
    atIso: '2027-01-27T19:00:00Z',
    note:
      'Rate decision 14:00 ET / 19:00 UTC (Jan 26-27 meeting; EST). Date unconfirmed: the Fed calendar (read 2026-11-23 and ' +
      '2026-11-30) lists it as tentative until the Dec 8-9 meeting confirms it. Binary macro, straddle it.',
    straddleCoin: 'BTC',
    prepLeadMinutes: 30,
  },
  // NFP, PCE and PPI are AWARENESS-ONLY: the 2026-10-26 catalyst-class study rejected them
  // as straddle classes (PREREGISTRATION_catalyst-classes.md). Only FOMC and CPI straddle.
  // BLS Employment Situation normally prints on the first Friday at 08:30 ET.
  // Standard Time applies to these dates, so 08:30 ET = 13:30 UTC.
  { name: 'NFP (Nov data)', atIso: '2026-12-04T13:30:00Z', note: 'BLS Employment Situation, 08:30 ET (verified BLS schedule 2026-11-16). Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  // NFP Dec data slips a week (the first Friday is New Year's Day): BLS schedules it Jan 8.
  { name: 'NFP (Dec data)', atIso: '2027-01-08T13:30:00Z', note: 'BLS Employment Situation, 08:30 ET (verified BLS schedule 2026-11-02). Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  // Jan-data date verified against the BLS 2027 schedule 2026-11-02; it carries the annual benchmark revision.
  { name: 'NFP (Jan data)', atIso: '2027-02-05T13:30:00Z', note: 'BLS Employment Situation, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'NFP (Feb data)', atIso: '2027-03-05T13:30:00Z', note: 'BLS Employment Situation, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  // PCE dates from bea.gov/news/schedule (2026 checked 2026-10-24; 2027 checked 2026-11-02 and 2026-11-30).
  { name: 'PCE (Oct data)', atIso: '2026-11-25T13:30:00Z', note: 'BEA Personal Income and Outlays, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'PCE (Nov data)', atIso: '2026-12-23T13:30:00Z', note: 'BEA Personal Income and Outlays, 08:30 ET (verified BEA schedule 2026-11-23). Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'PCE (Dec data)', atIso: '2027-01-28T13:30:00Z', note: 'BEA Personal Income and Outlays, 08:30 ET (verified BEA 2027 schedule 2026-11-30). Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'PCE (Jan 2027 data)', atIso: '2027-02-25T13:30:00Z', note: 'BEA Personal Income and Outlays, 08:30 ET (verified BEA schedule 2026-11-02). Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  // PPI dates from the BLS PPI release schedule (checked 2026-10-24; Oct-data date added 2026-11-02).
  { name: 'PPI (Nov data)', atIso: '2026-12-15T13:30:00Z', note: 'BLS Producer Price Index, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'PPI (Dec data)', atIso: '2027-01-14T13:30:00Z', note: 'BLS Producer Price Index, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'PPI (Jan data)', atIso: '2027-02-12T13:30:00Z', note: 'BLS Producer Price Index, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  { name: 'PPI (Feb data)', atIso: '2027-03-12T13:30:00Z', note: 'BLS Producer Price Index, 08:30 ET. Awareness only (catalyst-class study).', prepLeadMinutes: 0 },
  // Neither agency's dates can be inferred safely from the monthly 08:30 ET time.
];
