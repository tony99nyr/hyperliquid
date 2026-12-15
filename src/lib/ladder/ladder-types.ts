/**
 * Armed Ladder — shared TypeScript types (mirror of migration 0023).
 *
 * A ladder is an operator-authored, multi-rung execution plan; each rung is a
 * {deterministic trigger → pre-authorized order}. These types are the contract
 * shared by the persistence layer, the PURE trigger evaluator, the arm/fire routes,
 * the NAS watcher, and the preview modal — ONE shape so nothing drifts.
 *
 * Authority lives in the fire route, NEVER in these types or the evaluator.
 */

export type LadderAuthor = 'operator' | 'scout';
export type LadderMode = 'paper' | 'live';
export type LadderStatus = 'draft' | 'armed' | 'disarmed' | 'done' | 'expired';
export type LadderSide = 'long' | 'short';

/** What a rung DOES when it fires. open/add INCREASE exposure (gated by the
 *  pyramiding guardrails); reduce/close DECREASE it (reduce-only). */
export type RungAction = 'open' | 'add' | 'reduce' | 'close' | 'stop_move';

/** The deterministic trigger kind. price_above/price_below are natively
 *  HL-expressible; volume/funding/indicator need the watcher (HL triggers are
 *  price-on-mark only). All evaluated on COMPLETED candles (never the in-progress bar). */
export type RungTriggerKind = 'price_above' | 'price_below' | 'volume' | 'funding' | 'indicator';

// --- Momentum indicator names: the SINGLE source of truth (pure — importable by the
// evaluator, arm validation, AND the server-only publisher without a purity violation).
// Rename here and every producer/consumer moves together; a stray literal elsewhere
// would fail closed (indicator absent → no fire), so keep them ALL on these exports. ---
export const MOMENTUM_STALL_LONG = 'momentum-stall-long';
export const MOMENTUM_STALL_SHORT = 'momentum-stall-short';
// --- HTF channel exit names: the htf-trend live expression's mechanical exit. Value 1 when
// the latest COMPLETED DAILY close is through the opposite 10-day channel for a position of
// that side, else 0 (publisher: ladder-htf-exit-service). Same SSOT rule as above. ---
export const HTF_CHANNEL_EXIT_LONG = 'htf-channel-exit-long';
export const HTF_CHANNEL_EXIT_SHORT = 'htf-channel-exit-short';
export const HTF_CHANNEL_EXIT_NAMES: readonly string[] = [HTF_CHANNEL_EXIT_LONG, HTF_CHANNEL_EXIT_SHORT];
export const SUPPORTED_INDICATOR_NAMES: readonly string[] = [
  MOMENTUM_STALL_LONG,
  MOMENTUM_STALL_SHORT,
  HTF_CHANNEL_EXIT_LONG,
  HTF_CHANNEL_EXIT_SHORT,
];
/** The stall indicator measuring signals AGAINST a position of `side`. */
export const momentumStallIndicatorName = (side: LadderSide): string =>
  side === 'long' ? MOMENTUM_STALL_LONG : MOMENTUM_STALL_SHORT;
/** The daily channel exit indicator for a position of `side`. */
export const htfChannelExitIndicatorName = (side: LadderSide): string =>
  side === 'long' ? HTF_CHANNEL_EXIT_LONG : HTF_CHANNEL_EXIT_SHORT;
/** Is this indicator name one of the daily channel exits (not a 15m momentum read)? */
export const isHtfChannelExitName = (name: string | undefined | null): boolean =>
  !!name && HTF_CHANNEL_EXIT_NAMES.includes(name);

/** The PREVIOUS-candle variant of an indicator key (sustained confirms). ONE helper —
 *  producer (momentum service) and consumer (evaluator) must never hardcode '@prev'. */
export const prevIndicatorName = (name: string): string => `${name}@prev`;

/** The candle-bar duration the watcher evaluates on. Trail-rung claim buckets MUST
 *  equal this (one claim per completed candle) — if the watch interval ever changes,
 *  this constant moves every dependent site together. */
export const WATCH_CANDLE_MS = 15 * 60 * 1000;

/** Does this action read/mutate an EXISTING live position at fire time? (add sizes off
 *  profit; reduce/close trim it; stop_move relocates its resting stop.) ONE predicate —
 *  the arm route's precondition snapshot and the fire path's live-read gate MUST agree,
 *  or a ladder arms against one world and fires against another (the Jul-15 ratchet
 *  drift-disarm bug: a duplicated copy of this list missed stop_move). */
export const ACTS_ON_LIVE_POSITION = (a: RungAction): boolean =>
  a === 'add' || a === 'reduce' || a === 'close' || a === 'stop_move';

/** Where `now` sits relative to an armed ladder's evaluation window. ONE predicate for
 *  the watcher + the fire path (their ACTIONS differ; the time semantics must not). */
export type LadderWindowState = 'expired' | 'before-window' | 'active';
export function ladderWindowState(l: { expiresAt: string | null; activeFrom: string | null }, now: number): LadderWindowState {
  if (l.expiresAt && now >= Date.parse(l.expiresAt)) return 'expired';
  if (l.activeFrom && now < Date.parse(l.activeFrom)) return 'before-window';
  return 'active';
}

export type RungStatus = 'pending' | 'fired' | 'skipped' | 'failed' | 'cancelled';

/** A single pre-authorized order within a ladder. */
export interface LadderRung {
  id: string;
  ladderId: string;
  /** Order within the ladder (1-based). */
  seq: number;
  coin: string;
  side: LadderSide;
  action: RungAction;
  triggerKind: RungTriggerKind;
  /** Price level for price_above / price_below. */
  triggerPx: number | null;
  /** Params for volume / funding / indicator triggers (see the evaluator). */
  triggerMeta: RungTriggerMeta | null;
  /** Explicit size, OR null when risk-based (riskUsd + stopFrac, server-sized). */
  sizeCoins: number | null;
  /** reduce/close ONLY: trim this FRACTION (0,1] of the CURRENT live position at fire,
   *  instead of the absolute sizeCoins (path-independent — robust to which rungs filled).
   *  Preferred over sizeCoins by the fire path; null = use sizeCoins (or full close). */
  reduceFrac: number | null;
  riskUsd: number | null;
  stopFrac: number | null;
  leverage: number | null;
  /** The protective bracket this rung rests atomically with its fill. */
  stopPx: number | null;
  targetPx: number | null;
  status: RungStatus;
  /** Deterministic per-rung client order id (= `${ladderId}:${id}`) — exchange-level
   *  double-fire rejection. Set at arm time. */
  cloid: string | null;
}

/** Trigger parameters for the non-price (watcher-only) kinds. A discriminated bag —
 *  the evaluator reads only the fields its `triggerKind` needs. */
export interface RungTriggerMeta {
  /** volume: completed-candle volume must be >= this. */
  minVolume?: number;
  /** funding/indicator: comparison direction. */
  op?: 'above' | 'below';
  /** funding: the funding-rate threshold (same units as the snapshot's fundingRate). */
  fundingRate?: number;
  /** indicator: the named indicator + threshold (snapshot.indicators[name]). */
  indicatorName?: string;
  indicatorValue?: number;
  /** price_above/price_below OPEN/ADD rungs (optional): require momentum SUPPORT at the
   *  price trigger — fires only when `momentum-stall-<side>` shows ≤ momentumMaxFlips
   *  signals against the direction (default 0: clean tape/book/volume). RESTRICTIVE
   *  ONLY: it can delay/prevent an entry, never cause one; missing momentum data
   *  fails closed (no entry on blind data). */
  momentumConfirm?: boolean;
  /** Max stall signals against the direction the confirm tolerates (default 0, max 2). */
  momentumMaxFlips?: number;
  /** Consecutive completed candles the confirm must hold (1 = current only, 2 = also
   *  the previous candle's read — filters one-candle head-fakes; default 1). */
  momentumSustain?: number;
  /** stop_move rungs: where the resting stop ratchets to when the trigger fires —
   *  a price, 'breakeven' (live avg entry at fire), 'swing4h' (the stop follows each
   *  confirmed 4h swing after the entry, the frozen rule `swing4h-v1`; only ever
   *  tightens; the rung stays pending), or 'trail' (stop follows the
   *  mark by trailDistancePx each completed candle; only ever tightens; the rung
   *  stays PENDING and re-fires per candle until expiry/flat). The move must be
   *  RISK-REDUCING (tighter than the current stop, right side of the mark). */
  moveTo?: number | 'breakeven' | 'trail' | 'swing4h';
  /** trail: the fixed distance (px) the stop follows behind the mark. */
  trailDistancePx?: number;
  /** indicator (optional): a price FLOOR the completed close must also clear before the
   *  indicator can fire — long reduce: close ≥ floorPx; short reduce: close ≤ floorPx.
   *  This is how a momentum exit is prevented from firing before the move has paid
   *  ("exit on stall, but only above X"). Absent = indicator alone decides. */
  floorPx?: number;
  /** OPEN/ADD rungs (optional): epoch ms after which this rung may no longer ENTER
   *  (see entryGateClosed). RESTRICTIVE ONLY: it can prevent an entry, never cause one,
   *  and it never gates an exit. The ladder's expiry is separate, so the management
   *  rungs of an already-fired entry keep working until expires_at. */
  entryDeadlineMs?: number;
  /** REDUCE/CLOSE rungs (optional): epoch ms before which this rung may not fire (see
   *  rungBeforeNotBefore). It makes a scheduled exit: "close at this time". RESTRICTIVE
   *  ONLY: it can delay an exit, never cause one, and the exchange stop protects the
   *  position while the rung waits. Arm validation refuses it on any other action. */
  notBeforeMs?: number;
}

/** Is this rung's ENTRY gate closed at `now`? ONE predicate for the watcher and the fire
 *  path. Only open/add rungs carry a deadline. Fail-closed: a deadline that is present
 *  but not a positive finite number (null included) counts as closed (no entry on a
 *  malformed limit). Only an absent key means "no deadline". */
export function entryGateClosed(rung: { action: RungAction; triggerMeta: RungTriggerMeta | null }, now: number): boolean {
  if (rung.action !== 'open' && rung.action !== 'add') return false;
  const deadline: unknown = rung.triggerMeta?.entryDeadlineMs;
  if (deadline === undefined) return false;
  return !(typeof deadline === 'number' && Number.isFinite(deadline) && deadline > 0) || now >= deadline;
}

/** Is `now` before this rung's `triggerMeta.notBeforeMs`? ONE predicate for the watcher
 *  and the fire path. Fail-closed: a value that is present but not a positive finite
 *  number (null included) counts as "not yet", so the rung never fires on a malformed
 *  time. Only an absent key means "no time gate". */
export function rungBeforeNotBefore(rung: { triggerMeta: RungTriggerMeta | null }, now: number): boolean {
  const notBefore: unknown = rung.triggerMeta?.notBeforeMs;
  if (notBefore === undefined) return false;
  return !(typeof notBefore === 'number' && Number.isFinite(notBefore) && notBefore > 0) || now < notBefore;
}

/** The armed plan. */
export interface Ladder {
  id: string;
  title: string;
  thesis: string | null;
  author: LadderAuthor;
  mode: LadderMode;
  status: LadderStatus;
  /** Arm-time live-state snapshot hash (precondition re-checked at fire). */
  preconditionHash: string | null;
  /** OCO group (one-cancels-other): ladders sharing this id are mutually exclusive — the
   *  first to FIRE a rung auto-disarms every other armed ladder in the group. Used to make
   *  a long+short straddle (two ladders, since long+short can't share one) self-managing.
   *  null = ungrouped (default; behaves exactly as a standalone ladder). The OCO action
   *  only DISARMS — it can never open/add/move money. */
  ocoGroupId: string | null;
  /** Copy-thesis tag: the wallet this ladder follows. When set, the leader guard
   *  AUTO-DISARMS the armed ladder if the trader-watch feed shows the leader closed or
   *  flipped the coin after arming (disarm-only — the guard can never fire anything).
   *  null = not a copy trade. */
  leaderAddress: string | null;
  maxTotalNotionalUsd: number | null;
  maxTotalLossUsd: number | null;
  /** Drafter detection mark (0043): every rung price is a fixed ratio of it, so a
   *  stale DRAFT can be re-anchored (all levels scaled by live mark / anchor).
   *  null = a manually built draft — its levels are structural, re-anchor refuses. */
  anchorPx: number | null;
  expiresAt: string | null;
  /** Earliest evaluation/fire time (ISO); null = active immediately on arm. The
   *  activation window is PURELY RESTRICTIVE — it can only prevent fires. */
  activeFrom: string | null;
  armedAt: string | null;
  disarmedAt: string | null;
  disarmReason: string | null;
  /** Soft-archive tombstone: when set, the ladder is hidden from the active UI lists but
   *  KEPT in the DB for the audit trail. Only a non-armed ladder can be archived. */
  archivedAt: string | null;
  /** Once-only dedupe stamp: when the expiry-approaching alert has paged the operator. */
  expiryAlertAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A ladder plus its rungs (the shape the preview modal + fire route load). */
export interface LadderWithRungs extends Ladder {
  rungs: LadderRung[];
}
