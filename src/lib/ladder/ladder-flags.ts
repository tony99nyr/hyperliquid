/**
 * Armed Ladder runtime kill-switches (server-only). TWO independent gates so "go live
 * for MANUAL execution" never implies "let the watcher fire autonomously":
 *
 *   - isLadderLiveEnabled()    → a LIVE-mode ladder may be ARMED (operator authorization).
 *   - isLadderAutofireEnabled()→ the watcher / fire-rung route may AUTONOMOUSLY execute a
 *                                pre-armed rung (the "automatic execute" switch).
 *
 * Both default OFF and are orthogonal to TRADING_MODE (paper↔live). The fire route (P1d)
 * checks isLadderAutofireEnabled() as its SINGLE enforcement point before any AFK fill —
 * so the operator can run fully live for manual trading with auto-fire still hard-off.
 */

import 'server-only';
import { validateEnv } from '@/lib/env/env';

export function isLadderLiveEnabled(): boolean {
  return validateEnv().LADDER_LIVE_ENABLED;
}

export function isLadderAutofireEnabled(): boolean {
  return validateEnv().LADDER_AUTOFIRE_ENABLED;
}

/** When ON, the ladder-watch cron auto-DRAFTS a low-qty LIVE reversion-fade ladder +
 *  pings Discord on a fresh reversion candidate. DRAFT only — never arms. Default OFF. */
export function isReversionAlertEnabled(): boolean {
  return validateEnv().REVERSION_ALERT_ENABLED;
}

/** When ON, the ladder-watch cron auto-DRAFTS a low-qty LIVE trend-follow ladder +
 *  pings Discord when the iamrossi 8h system turns bullish+confident on a coin it is
 *  holding (the retired-leverage-lane replacement). DRAFT only — never arms. Default OFF. */
export function isTrendAlertEnabled(): boolean {
  return validateEnv().TREND_ALERT_ENABLED;
}

/** When ON, the ladder-watch cron auto-DRAFTS a low-qty LIVE continuation ladder +
 *  pings Discord on an outsized 24h move ("strong movements ARE a catalyst" — the
 *  runaway doctrine, 08-19). DRAFT only — never arms. Default OFF. */
export function isRunawayAlertEnabled(): boolean {
  return validateEnv().RUNAWAY_ALERT_ENABLED;
}

/** When ON, the ladder-watch cron auto-DRAFTS a low-size LIVE ladder + pings Discord on
 *  each new daily 20-day channel breakout (the scout htf-trend lane's live expression).
 *  The flag gates drafting only: the spent-ladder disarm runs with the flag on or off.
 *  DRAFT only, never arms. Default OFF. */
export function isHtfTrendAlertEnabled(): boolean {
  return validateEnv().HTF_TREND_ALERT_ENABLED;
}

/** When ON, the htf-trend drafter ARMS the draft it just created, when every check of
 *  `htfAutoArmProblems` passes (ADR-0011, operator pre-authorisation of 2026-12-16).
 *  It needs the drafter flag too. Default OFF. */
export function isHtfTrendAutoArmEnabled(): boolean {
  return validateEnv().HTF_TREND_AUTO_ARM_ENABLED;
}

/** When ON, the ladder-watch cron auto-DRAFTS a low-size LIVE short ladder + pings Discord
 *  for each new native perp (the listing-short lane). DRAFT only, never arms. Default OFF. */
export function isListingShortAlertEnabled(): boolean {
  return validateEnv().LISTING_SHORT_ALERT_ENABLED;
}

export function isEventPrepCronEnabled(): boolean {
  return validateEnv().EVENT_PREP_CRON_ENABLED;
}

/** The bearer the NAS watcher uses to call /ladder/fire-rung. Dedicated token (the
 *  watcher never holds ADMIN_SECRET); falls back to Vercel's native CRON_SECRET. */
export function getLadderCronSecret(): string | undefined {
  const env = validateEnv();
  return env.LADDER_CRON_SECRET ?? env.CRON_SECRET;
}
