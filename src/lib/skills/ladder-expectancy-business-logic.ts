/**
 * ladder-expectancy — PURE outcome-resolution + expectancy math (fixture-tested).
 *
 * The operator-lane feedback loop the scout lane already has (ADR-0005): every terminal
 * ladder resolves to ONE outcome row (planned slip-aware risk vs HL-realized PnL → an
 * R-multiple), and the weekly review rolls outcomes up per setup type against a
 * PRE-REGISTERED bar → KILL / HOLD / SIZE-UP / COLLECT. Without this loop you cannot
 * distinguish profitable-by-skill from profitable-by-luck.
 *
 * No I/O. Realised P&L follows the owner of each exchange position lot.
 */

import type { LadderWithRungs } from '@/lib/ladder/ladder-types';
import { parseHtfTrendTitle } from '@/lib/ladder/htf-trend-alert-business-logic';
import { parseListingShortTitle } from '@/lib/ladder/listing-short-alert-business-logic';
import { TAIL_SETUP_TYPE, tailLaneOf } from '@/lib/ladder/tail-lane-business-logic';
import { EARLY_JITTER_MS, ENTRY_MATCH_WINDOW_MS, entryOid, type OwnerFill, type OwnerLedger } from '@/lib/ladder/ladder-outcome-business-logic';
import type { HlFill } from '@/lib/hyperliquid/hyperliquid-info-service';
import { isEventStraddle, type LadderInput } from '@/lib/performance/lane-performance-business-logic';

export interface ReportRung { id: string; ladderId: string; action: string; riskUsd: number | null; stopPx: number | null; stopFrac?: number | null; side: 'long' | 'short'; coin: string }
export interface ReportFire { ladderId: string; rungId: string; status: string; firedAt: number; detail: string | null }
/** `stopSource` says where the planned stop came from: the rung's absolute `stopPx`, the
 *  fire detail (written by open/add fires from the 2026-11-11 deploy), or DERIVED from the entry
 *  fill and the rung's `stopFrac` (older fires; approximate, see reportRiskMetrics). */
export interface GapPastStop { r: number | null; bps: number | null; reason: string | null; stopSource: 'rung' | 'fire' | 'derived' | null }

/** The planned stop an open/add fire recorded in its detail JSON, when present. */
function fireStopPx(detail: string | null): number | null {
  if (!detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    if (typeof parsed !== 'object' || parsed === null || !('stopPx' in parsed)) return null;
    const raw = parsed.stopPx;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Report-time nominal R and stop overshoot. Missing or ambiguous evidence stays explicit.
 *
 * Gap-past-stop = the loss beyond the ORIGINAL planned stop, summed over the ladder's own
 * closing fills (each over its own size), in units of the open rung's nominal risk. It is
 * 0 when every exit was at or better than that stop (a bank, a ratcheted stop, a stall exit).
 * The fills come from the owner attribution (`attributeLadderFills`), never from a time
 * window: an outcome row's `windowEndMs` can be the resolution time, and another ladder
 * can trade the same coin inside any window.
 * When another owner held the same coin while this ladder closed, first-in first-out can
 * give this ladder's stop fill to the other owner. The gap is then AMBIGUOUS and stays
 * unmeasured (an understated gap could pass a bar that reads "below 0.10R").
 * Risk-sized rungs store `stopFrac`, not `stopPx`, so the stop comes from the fire detail,
 * or is derived from the open fire's own entry fill (the fire sized its stop off the
 * execution-time mark, so the derived level is off by the entry slippage: adverse
 * slippage overstates the gap).
 */
export function reportRiskMetrics(row: LadderOutcomeRow, rungs: ReportRung[], fires: ReportFire[],
  ledger: (Pick<OwnerLedger, 'entryFills' | 'closeFills'> & { sharedInventory?: boolean }) | null | undefined): { nominalR: number | null; gap: GapPastStop } {
  const open = rungs.filter((r) => r.ladderId === row.ladderId && r.action === 'open');
  const risk = open.reduce((sum, rung) => sum + (rung.riskUsd != null && Number.isFinite(rung.riskUsd) ? rung.riskUsd : 0), 0);
  const nominalR = risk > 0 && row.realizedPnlUsd != null ? row.realizedPnlUsd / risk : null;
  const none = (reason: string): { nominalR: number | null; gap: GapPastStop } => ({ nominalR, gap: { r: null, bps: null, reason, stopSource: null } });
  if (open.length !== 1) return none(open.length ? 'multiple open rungs' : 'open rung missing');
  const rung = open[0];
  const fire = fires.find((item) => item.ladderId === row.ladderId && item.rungId === rung.id && item.status === 'filled');
  if (!fire) return none('filled fire missing');
  if (!ledger) return none('fill attribution unavailable');
  if (ledger.sharedInventory) return none('inventory shared with another owner (ambiguous exit)');
  const byTime = (a: OwnerFill, b: OwnerFill): number => a.time - b.time;
  const entries = [...ledger.entryFills].sort(byTime);
  const closes = [...ledger.closeFills].sort(byTime);
  // The open rung's entry is the order its fire recorded. An older fire has no order id:
  // take the first order that filled inside the entry match window of the fire. One order
  // can fill in several partials: size is their sum, price their average.
  const oid = entryOid(fire.detail);
  let entryFills = oid != null ? entries.filter((fill) => fill.oid === oid) : [];
  if (!entryFills.length) {
    const near = entries.filter((fill) => fill.time >= fire.firedAt - EARLY_JITTER_MS && fill.time <= fire.firedAt + ENTRY_MATCH_WINDOW_MS);
    const first = near[0];
    entryFills = !first ? [] : first.oid != null ? entries.filter((fill) => fill.oid === first.oid) : near.filter((fill) => fill.oid == null);
  }
  const entrySz = entryFills.reduce((sum, fill) => sum + fill.sz, 0);
  const entryPx = entrySz > 0 ? entryFills.reduce((sum, fill) => sum + fill.px * fill.sz, 0) / entrySz : null;

  let stop: number | null = rung.stopPx != null && rung.stopPx > 0 ? rung.stopPx : null;
  let stopSource: GapPastStop['stopSource'] = stop != null ? 'rung' : null;
  if (stop == null) {
    stop = fireStopPx(fire.detail);
    if (stop != null) stopSource = 'fire';
  }
  const frac = rung.stopFrac;
  if (stop == null && entryPx != null && frac != null && Number.isFinite(frac) && frac > 0 && frac < 1) {
    stop = entryPx * (rung.side === 'long' ? 1 - frac : 1 + frac);
    stopSource = 'derived';
  }
  if (stop == null) return none(frac != null && entryPx == null ? 'entry fill not identified' : 'planned stop missing');
  const closedSz = closes.reduce((sum, fill) => sum + fill.sz, 0);
  if (!(closedSz > 0)) return none('closing fill missing');
  const planned = stop;
  const beyondUsd = closes.reduce((sum, fill) => sum + (rung.side === 'long' ? Math.max(0, planned - fill.px) : Math.max(0, fill.px - planned)) * fill.sz, 0);
  const denominator = rung.riskUsd;
  const gapR = denominator != null && denominator > 0 ? beyondUsd / denominator : null;
  return { nominalR, gap: { r: gapR, bps: beyondUsd / closedSz / planned * 10_000, stopSource,
    reason: gapR == null ? 'nominal rung risk unavailable' : null } };
}

export function classifyReportSetup(row: LadderOutcomeRow, ladders: LadderInput[]): string {
  const groups = new Map<string, number>();
  for (const ladder of ladders) if (ladder.oco_group_id) groups.set(ladder.oco_group_id, (groups.get(ladder.oco_group_id) ?? 0) + 1);
  const ladder = ladders.find((item) => item.id === row.ladderId);
  return ladder && isEventStraddle(ladder, groups) ? 'event-straddle' : row.setupType;
}

export type LadderOutcomeClass = 'never_filled' | 'open' | 'won' | 'lost' | 'scratch';

export interface LadderOutcomeRow {
  ladderId: string;
  title: string;
  coin: string;
  side: 'long' | 'short';
  mode: 'paper' | 'live';
  setupType: string;
  signalScore: number | null;
  timingScore: number | null;
  plannedRiskUsd: number;
  realizedPnlUsd: number | null;
  feesUsd: number | null;
  realizedR: number | null;
  nominalR?: number | null;
  outcome: LadderOutcomeClass;
  windowStartMs: number;
  windowEndMs: number | null;
  notes: string | null;
}

/** |realizedR| at or under this is a scratch (noise), not a win/loss. */
export const SCRATCH_R = 0.05;

/** Derive a stable setup tag from the ladder — the grouping key for expectancy.
 *  The two AUTO-DRAFT lanes are tagged by their stable title prefixes so their
 *  expectancy is sliced per-lane (a trend-follow pyramid must never be pooled with
 *  discretionary breakout-long-pyramid ladders — the whole point of the lane is a
 *  clean KILL/SIZE-UP verdict); everything else falls back to the rung-shape tag. */
export function deriveSetupType(ladder: Pick<LadderWithRungs, 'rungs' | 'title'>): string {
  const opens = ladder.rungs.filter((r) => r.action === 'open');
  const hasAdd = ladder.rungs.some((r) => r.action === 'add');
  const side = opens[0]?.side ?? ladder.rungs[0]?.side ?? 'long';
  // ANCHORED to the auto-draft title shapes ("ETH trend-follow long — …",
  // "BTC reversion-fade short — …") — a substring would mislabel operator ladders
  // that merely mention a lane.
  if (/^[A-Z0-9]+ trend-follow /.test(ladder.title)) return `trend-follow-8h-${side}`;
  if (/^[A-Z0-9]+ reversion-fade /.test(ladder.title)) return `reversion-fade-${side}`;
  // The htf-trend drafter ("BTC htf-trend short 2026-11-13 (auto-draft, ...)"): its own
  // family, so the live pre-registration reads a clean count. The full title must match,
  // the same test the drafter uses to recognise its own ladders.
  if (parseHtfTrendTitle(ladder.title)) return `htf-trend-${side}`;
  // The listing-short drafter ("XYZ listing-short 2026-12-20 08:00 UTC (auto-draft, ...)"):
  // its own family for the live pre-registration count. The full title must match.
  if (parseListingShortTitle(ladder.title)) return 'listing-short';
  // The tail lane ("BTC tail-campaign long ..."): one ledger family, with no side suffix.
  if (tailLaneOf(ladder.title)) return TAIL_SETUP_TYPE;
  const kind = opens[0]?.triggerKind ?? 'price_above';
  const dir = side === 'long'
    ? (kind === 'price_above' ? 'breakout' : 'dip')
    : (kind === 'price_below' ? 'breakdown' : 'fade');
  return `${dir}-${side}-${hasAdd ? 'pyramid' : 'single'}`;
}

export interface ResolveOutcomeInput {
  ladder: LadderWithRungs;
  /** ladder_fires statuses for this ladder (only 'filled' counts as an entry happening). */
  fireStatuses: string[];
  /** HL fills for the OWNER account (any coin — filtered here), or null when unavailable
   *  (no address / paper): realized stays null unless the ladder never filled. */
  hlFills: HlFill[] | null;
  /** Position inventory owned by this ladder. */
  ownerLedger?: OwnerLedger;
  /** Slip-aware no-netting worst case (computeLadderRisk) — the planned R denominator. */
  plannedRiskUsd: number;
  /** Sum of planned rung risk before slip, when available. */
  nominalRiskUsd?: number | null;
  /** True when the ladder's coin still has a live position (outcome stays 'open'). */
  positionStillOpen: boolean;
  signalScore?: number | null;
  timingScore?: number | null;
  now: number;
}

/** Resolve one terminal (or fired-and-still-open) ladder into an outcome row. PURE. */
export function resolveLadderOutcome(input: ResolveOutcomeInput): LadderOutcomeRow {
  const { ladder, now } = input;
  const coin = (ladder.rungs[0]?.coin ?? '').toUpperCase();
  const side = ladder.rungs.find((r) => r.action === 'open')?.side ?? ladder.rungs[0]?.side ?? 'long';
  const windowStartMs = Date.parse(ladder.armedAt ?? ladder.createdAt);
  const anyFilled = input.ownerLedger ? input.ownerLedger.entrySize > 0 : input.fireStatuses.some((s) => s === 'filled');

  const base = {
    ladderId: ladder.id,
    title: ladder.title,
    coin,
    side,
    mode: ladder.mode,
    setupType: deriveSetupType(ladder),
    signalScore: input.signalScore ?? null,
    timingScore: input.timingScore ?? null,
    plannedRiskUsd: input.plannedRiskUsd,
    windowStartMs,
  };

  if (input.fireStatuses.some((s) => s === 'filled') && input.ownerLedger && input.ownerLedger.entrySize <= 0) {
    return { ...base, realizedPnlUsd: null, feesUsd: null, realizedR: null, outcome: 'open', windowEndMs: null, notes: 'Entry fire is FILLED, but no matching entry fill was attributed — recheck attribution.' };
  }

  if (!anyFilled) {
    return { ...base, realizedPnlUsd: 0, feesUsd: 0, realizedR: 0, outcome: 'never_filled', windowEndMs: ladder.disarmedAt ? Date.parse(ladder.disarmedAt) : now, notes: 'No entry rung ever filled — costless pass (selectivity, not a loss).' };
  }
  if (input.ownerLedger ? input.ownerLedger.openSize > 1e-9 : input.positionStillOpen) {
    return { ...base, realizedPnlUsd: null, feesUsd: null, realizedR: null, outcome: 'open', windowEndMs: null, notes: 'Position still live — re-resolve once flat.' };
  }
  if (input.hlFills == null) {
    return { ...base, realizedPnlUsd: null, feesUsd: null, realizedR: null, outcome: 'open', windowEndMs: null, notes: 'HL fills unavailable (no account address) — cannot resolve realized PnL yet.' };
  }

  const gross = input.ownerLedger?.closedPnl ?? 0;
  const fees = input.ownerLedger?.fees ?? 0;
  const net = gross - fees;
  const r = input.plannedRiskUsd > 0 ? net / input.plannedRiskUsd : null;
  const nominalR = input.nominalRiskUsd && input.nominalRiskUsd > 0 ? net / input.nominalRiskUsd : null;
  const outcome: LadderOutcomeClass = r == null ? 'scratch' : r > SCRATCH_R ? 'won' : r < -SCRATCH_R ? 'lost' : 'scratch';
  return {
    ...base,
    realizedPnlUsd: Math.round(net * 100) / 100,
    feesUsd: Math.round(fees * 100) / 100,
    realizedR: r == null ? null : Math.round(r * 100) / 100,
    nominalR: nominalR == null ? null : Math.round(nominalR * 100) / 100,
    outcome,
    windowEndMs: input.ownerLedger?.lastCloseMs ?? now,
    notes: nominalR == null ? null : `Nominal R: ${nominalR.toFixed(2)} (funding excluded).`,
  };
}

/* ------------------------- weekly expectancy report ------------------------- */

/** PRE-REGISTERED bar (decide the rules BEFORE seeing the data — the scout-review
 *  discipline). Changing these after the fact to keep a setup alive is the failure mode. */
export interface ExpectancyBar {
  /** Closed trades needed before any verdict beyond COLLECT. */
  minTrades: number;
  /** Mean realized R at/below this (with n ≥ minTrades) ⇒ KILL the setup. */
  killExpectancyR: number;
  /** Mean realized R at/above this (with n ≥ minTrades) ⇒ earn a size-up. */
  sizeUpExpectancyR: number;
}

export const DEFAULT_EXPECTANCY_BAR: ExpectancyBar = {
  minTrades: 10,
  killExpectancyR: -0.05,
  sizeUpExpectancyR: 0.15,
};

export type SetupVerdict = 'COLLECT' | 'KILL' | 'HOLD' | 'SIZE-UP';

export interface SetupExpectancy {
  setupType: string;
  closedTrades: number;
  wins: number;
  losses: number;
  scratches: number;
  neverFilled: number;
  open: number;
  winRate: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  /** Mean realized R across ALL closed trades — the number that decides the verdict. */
  expectancyR: number | null;
  totalPnlUsd: number;
  verdict: SetupVerdict;
  reason: string;
}

export interface ExpectancyReport {
  perSetup: SetupExpectancy[];
  totals: { closedTrades: number; totalPnlUsd: number; expectancyR: number | null };
}

/** Roll outcomes up per setup type and verdict each against the bar. PURE. */
export function buildExpectancyReport(outcomes: LadderOutcomeRow[], bar: ExpectancyBar = DEFAULT_EXPECTANCY_BAR): ExpectancyReport {
  const bySetup = new Map<string, LadderOutcomeRow[]>();
  for (const o of outcomes) (bySetup.get(o.setupType) ?? bySetup.set(o.setupType, []).get(o.setupType)!).push(o);

  const perSetup: SetupExpectancy[] = [];
  for (const [setupType, rows] of [...bySetup.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const closed = rows.filter((o) => o.outcome === 'won' || o.outcome === 'lost' || o.outcome === 'scratch');
    const wins = closed.filter((o) => o.outcome === 'won');
    const losses = closed.filter((o) => o.outcome === 'lost');
    const rs = closed.map((o) => o.realizedR).filter((r): r is number => r != null);
    const expectancyR = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null;
    const winRs = wins.map((o) => o.realizedR).filter((r): r is number => r != null);
    const lossRs = losses.map((o) => o.realizedR).filter((r): r is number => r != null);
    const totalPnl = closed.reduce((a, o) => a + (o.realizedPnlUsd ?? 0), 0);

    let verdict: SetupVerdict;
    let reason: string;
    if (closed.length < bar.minTrades) {
      verdict = 'COLLECT';
      reason = `${closed.length}/${bar.minTrades} closed trades — not enough sample for a verdict; keep size at the floor.`;
    } else if (expectancyR != null && expectancyR <= bar.killExpectancyR) {
      verdict = 'KILL';
      reason = `Expectancy ${expectancyR.toFixed(2)}R ≤ ${bar.killExpectancyR}R over ${closed.length} trades — the setup does not pay; stop trading it.`;
    } else if (expectancyR != null && expectancyR >= bar.sizeUpExpectancyR) {
      verdict = 'SIZE-UP';
      reason = `Expectancy ${expectancyR.toFixed(2)}R ≥ +${bar.sizeUpExpectancyR}R over ${closed.length} trades — earned one risk-tier step (e.g. 1% → 2%). Never more than one step at a time.`;
    } else {
      verdict = 'HOLD';
      reason = `Expectancy ${expectancyR?.toFixed(2) ?? '—'}R over ${closed.length} trades — between the kill and size-up bars; keep trading at current size.`;
    }

    perSetup.push({
      setupType,
      closedTrades: closed.length,
      wins: wins.length,
      losses: losses.length,
      scratches: closed.length - wins.length - losses.length,
      neverFilled: rows.filter((o) => o.outcome === 'never_filled').length,
      open: rows.filter((o) => o.outcome === 'open').length,
      winRate: closed.length ? wins.length / closed.length : null,
      avgWinR: winRs.length ? winRs.reduce((a, b) => a + b, 0) / winRs.length : null,
      avgLossR: lossRs.length ? lossRs.reduce((a, b) => a + b, 0) / lossRs.length : null,
      expectancyR,
      totalPnlUsd: Math.round(totalPnl * 100) / 100,
      verdict,
      reason,
    });
  }

  const allClosed = outcomes.filter((o) => o.outcome === 'won' || o.outcome === 'lost' || o.outcome === 'scratch');
  const allRs = allClosed.map((o) => o.realizedR).filter((r): r is number => r != null);
  return {
    perSetup,
    totals: {
      closedTrades: allClosed.length,
      totalPnlUsd: Math.round(allClosed.reduce((a, o) => a + (o.realizedPnlUsd ?? 0), 0) * 100) / 100,
      expectancyR: allRs.length ? allRs.reduce((a, b) => a + b, 0) / allRs.length : null,
    },
  };
}
