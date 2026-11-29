/**
 * review-ladder — PURE "pro-desk" critical scorecard for a ladder (fixture-tested).
 *
 * Encodes the adversarial review panel as deterministic 0/10 pillars across two axes —
 * RISK (is it safe / well-managed?) and UPSIDE (is the payoff worth it?) — each pillar
 * mapped to the desk reviewer "lens" it represents. No I/O: the caller resolves the
 * ladder + supplies live context (mids, funding, equity). ADVISORY ONLY — scoring never
 * arms or trades; it informs the operator who reviews, builds, and arms.
 *
 * The deterministic pillars are computed here from the engine's own consent math
 * (computeLadderRisk + validateLadderForArm — slip-aware, no-netting). The two inherently
 * JUDGMENT pillars (thesis/signal quality, entry timing) accept optional 0-10 inputs the
 * caller (Claude, after analyze-market / analyze-traders) supplies; absent, they score a
 * neutral 5 and flag that a human/Claude read is owed.
 */

import type { LadderSide, LadderWithRungs } from '@/lib/ladder/ladder-types';
import { STOP_SLIPPAGE_TOL, worstStopFill, rungWorstCaseLoss, type LadderRiskRead } from '@/lib/ladder/ladder-risk-business-logic';
import { resolveArmRung, stopOnLossSide, validateLadderForArm, type ArmRung } from '@/lib/ladder/ladder-arm-business-logic';
import { stopHygiene } from '@/lib/ladder/ladder-stop-hygiene-business-logic';
import { resolveCoinMaxLeverage, MMR } from '@/lib/trading/leverage-business-logic';
import type { StopCover } from '@/lib/trading/stop-order-service';

/** A single scored category. `score` is 0-10 (higher = better: safer for risk pillars,
 *  more attractive for upside pillars). `lens` names the desk reviewer it represents. */
export interface PillarScore {
  key: string;
  label: string;
  lens: string;
  score: number;
  note: string;
}

export interface LadderReviewScorecard {
  ladderId: string;
  title: string;
  status: string;
  mode: string;
  riskPillars: PillarScore[];
  upsidePillars: PillarScore[];
  /** Mean of the risk pillars (0-10). */
  riskScore: number;
  /** Mean of the upside pillars (0-10). */
  upsideScore: number;
  /** Hard blockers (an armed/arming ladder can't safely proceed until cleared). */
  blockers: string[];
  verdict: string;
  /** Echoed engine numbers for the caller to print alongside the pillars. */
  worstCaseLossUsd: number;
  worstCaseLossWithFundingUsd: number;
  totalNotionalUsd: number;
  pctOfEquity: number | null;
  /** Mark-to-live worst case for a FIRED ladder: the LIVE position against its LIVE
   *  resting stop (slipped) + the remaining PENDING open/add rungs' projected risk +
   *  funding cost. null when nothing fired or live data is unreadable. The consent-
   *  surface number (worstCaseLossWithFundingUsd) stays the planned projection. */
  liveWorstCaseUsd: number | null;
}

export interface LadderReviewContext {
  /** Current mark per coin (uppercased keys). */
  midByCoin: Record<string, number | null>;
  /** Current hourly funding per coin (decimal; + = longs pay). */
  fundingByCoin?: Record<string, number | null>;
  /** Account equity (USD) for %-of-account sizing. Null ⇒ that pillar scores neutral. */
  accountEquityUsd?: number | null;
  /** Sum of worst-case loss across ALL other live/armed ladders (book heat). */
  otherLaddersWorstCaseUsd?: number | null;
  /** Optional judgment inputs (0-10) the caller supplies after a market/trader read. */
  signalScore?: number | null;
  timingScore?: number | null;
  /** Where signalScore came from ('operator', 'rubric (ADR-0006)', …) — shown in the note. */
  signalSource?: string | null;
  /** Salient recent wick extremes per coin on the STOP side (lows for a long) — feeds the
   *  stop-hygiene check. Optional; absent ⇒ only the round-number magnet check runs. */
  recentWicksByCoin?: Record<string, number[] | null>;
  /** LIVE resting stop triggerPx per coin, for ladders whose entry rung has FIRED — the
   *  real exchange order, not the arm-time projection (the fire path derives the actual
   *  stop off the FILL, and the operator may have tightened it since). Semantics:
   *  key present with a number = the live stop; key present with null = the stops read
   *  SUCCEEDED and there is NO resting stop (a naked live position — blocker!); key
   *  absent = unreadable → fall back to the projection, labeled as such. */
  liveStopByCoin?: Record<string, number | null>;
  /** The live stop order behind each number in liveStopByCoin: its order side and size,
   *  to check that it closes the live position. Absent = those checks are skipped. */
  liveStopOrderByCoin?: Record<string, LiveStopOrder>;
  /** LIVE position (reconciled ledger) per coin, for fired ladders — feeds the
   *  mark-to-live worst case. Absent/null = unknown → live read omitted. */
  livePositionByCoin?: Record<string, { sz: number; entryPx: number; side: LadderSide } | null>;
  now: number;
}

/** Freshness window inside which a rubric row may stand in for the signal score. */
export const RUBRIC_SIGNAL_MAX_AGE_MS = 24 * 3_600_000;

/** The order side and size of the live resting stops of a coin (HL frontendOpenOrders). */
export interface LiveStopOrder {
  /** 'A' = sells (closes a long), 'B' = buys (closes a short). */
  side: string;
  /** The summed size of the coin's stops on that side. */
  sz: number;
  /** A position-attached stop: HL reports size 0 and it closes the whole position. */
  isPositionTpsl: boolean;
}

export interface LivePosition {
  sz: number;
  entryPx: number;
  side: 'long' | 'short';
}

/**
 * Nets the LIVE-session ledger rows into one position per coin, as HL nets them into
 * one account position: signed size summed, entry price size-weighted. A coin whose
 * rows net to 0 or sit on both sides is left out (no single position to compare).
 */
export function netLivePositions(
  rows: ReadonlyArray<{ coin: string; side: 'long' | 'short'; sz: number; entryPx: number }>,
): Record<string, LivePosition> {
  const byCoin = new Map<string, Array<{ side: 'long' | 'short'; sz: number; entryPx: number }>>();
  for (const r of rows) {
    if (!(r.sz > 0)) continue;
    const c = r.coin.toUpperCase();
    byCoin.set(c, [...(byCoin.get(c) ?? []), r]);
  }
  const out: Record<string, LivePosition> = {};
  for (const [coin, list] of byCoin) {
    const side = list[0].side;
    if (list.some((r) => r.side !== side)) continue;
    const sz = list.reduce((t, r) => t + r.sz, 0);
    out[coin] = { sz, side, entryPx: list.reduce((t, r) => t + r.sz * r.entryPx, 0) / sz };
  }
  return out;
}

/**
 * Which fired coins may take a stop read from the LOCAL HL account. review-ladder
 * reads HL with the local HL_ACCOUNT_ADDRESS, which can differ from production, so a
 * coin is readable only when its HL position has the side and size (relative
 * tolerance 1e-6) of the production ledger. Only then may a missing stop count as
 * NAKED; every other coin falls back to the arm-time projection.
 */
export function readableStopCoins(
  firedCoins: Iterable<string>,
  ledger: Readonly<Record<string, LivePosition>>,
  hl: ReadonlyArray<{ coin: string; side: 'long' | 'short'; size: number }>,
): { readable: string[]; fallback: string[] } {
  const readable: string[] = [];
  const fallback: string[] = [];
  for (const coin of firedCoins) {
    const want = ledger[coin];
    const got = hl.find((p) => p.coin.toUpperCase() === coin);
    const match = want && got && got.side === want.side && Math.abs(got.size - want.sz) <= want.sz * 1e-6;
    (match ? readable : fallback).push(coin);
  }
  return { readable, fallback };
}

type HlPositionRead = ReadonlyArray<{ coin: string; side: 'long' | 'short'; size: number }>;

/**
 * First pass of the live stop read for the fired coins. A coin takes its HL stop only
 * when readableStopCoins proves the account and the stop read of the coin is complete.
 * The live stop price is the widest trigger of the cover, so a pyramid with several
 * stops is priced at its loosest.
 * A readable coin with no stop goes to `noStop`: it is NAKED only after
 * settleMissingStops sees the position again, because a stop that fired between the
 * reads leaves no order and no position. Every other coin goes to `fallback`.
 */
export function firstLiveStopRead(
  firedCoins: Iterable<string>,
  ledger: Readonly<Record<string, LivePosition>>,
  positions: HlPositionRead,
  stops: Readonly<Record<string, { covers: Partial<Record<'A' | 'B', StopCover>> }>>,
  unreadableStopCoins: readonly string[],
): { liveStopByCoin: Record<string, number>; liveStopOrderByCoin: Record<string, LiveStopOrder>; noStop: string[]; fallback: string[] } {
  const { readable, fallback } = readableStopCoins(firedCoins, ledger, positions);
  const liveStopByCoin: Record<string, number> = {};
  const liveStopOrderByCoin: Record<string, LiveStopOrder> = {};
  const noStop: string[] = [];
  for (const coin of readable) {
    // The cover on the closing side of the ledger position; a cover on the other side
    // only (it cannot close the position) goes on, and liveStopProblem flags it.
    const close = ledger[coin].side === 'long' ? 'A' : 'B';
    const covers = stops[coin]?.covers ?? {};
    const side = covers[close] ? close : close === 'A' ? 'B' : 'A';
    const cover = covers[side];
    if (unreadableStopCoins.includes(coin)) fallback.push(coin);
    else if (!cover) noStop.push(coin);
    else {
      liveStopByCoin[coin] = cover.widestTriggerPx;
      liveStopOrderByCoin[coin] = { side, sz: cover.coveredSz, isPositionTpsl: cover.isPositionTpsl };
    }
  }
  return { liveStopByCoin, liveStopOrderByCoin, noStop, fallback };
}

/**
 * Second pass for the coins with no stop on the first read. `recheck` is a second HL
 * position read (null when it failed). A coin is NAKED only when that read still shows
 * the ledger position; otherwise it falls back to the arm-time projection.
 */
export function settleMissingStops(
  noStop: readonly string[],
  ledger: Readonly<Record<string, LivePosition>>,
  recheck: HlPositionRead | null,
): { naked: string[]; fallback: string[] } {
  const { readable, fallback } = readableStopCoins(noStop, ledger, recheck ?? []);
  return { naked: readable, fallback };
}

/**
 * Map a rubric `opportunity` (0-100, ADR-0006) onto the 0-10 signal score — the
 * deterministic stand-in for the judgment pillar when the operator hasn't hand-scored.
 * Returns null (⇒ pillar falls back to neutral+owed) when the row is missing or stale.
 * Only 'both-gated' zeroes the score (the boolean KILL-GATES fired — the rubric says NO
 * TRADE); the other no-trade reasons (below-bar / margin-too-thin / …) are advisory and
 * already expressed in the low opportunity number itself. PURE.
 */
export function rubricSignalScore(
  opportunity: number | null,
  computedAtMs: number | null,
  now: number,
  noTradeReason?: string | null,
): number | null {
  if (computedAtMs == null || !(now - computedAtMs <= RUBRIC_SIGNAL_MAX_AGE_MS) || !(now >= computedAtMs)) return null;
  if (noTradeReason === 'both-gated') return 0;
  if (opportunity == null || !Number.isFinite(opportunity)) return null;
  return clamp(Math.round((opportunity / 10) * 10) / 10);
}

const clamp = (n: number, lo = 0, hi = 10): number => Math.max(lo, Math.min(hi, n));
const round1 = (n: number): number => Math.round(n * 10) / 10;
const mean = (xs: number[]): number => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
/** Map a value linearly from [good, bad] → [10, 0], clamped. */
const lerp10 = (value: number, good: number, bad: number): number => clamp(((bad - value) / (bad - good)) * 10);

const isOpenAdd = (a: string): boolean => a === 'open' || a === 'add';

function stopFracOf(r: ArmRung): number | null {
  if (r.entryPx == null || !(r.entryPx > 0) || r.stopPx == null || !(r.stopPx > 0)) return null;
  return Math.abs(r.entryPx - r.stopPx) / r.entryPx;
}

/* ----------------------------- RISK pillars ----------------------------- */

/** Liquidation safety (Derivatives-execution lens): the SLIPPED stop fill must clear the
 *  isolated liq line with margin. clearance = (1/L − MMR) / ((1+slip)·stopFrac). */
function liqSafety(open: ArmRung[]): PillarScore {
  const clearances: number[] = [];
  for (const r of open) {
    const sf = stopFracOf(r);
    const L = r.leverage ?? null;
    if (sf == null || L == null || !(L > 0)) continue;
    const liqDist = 1 / L - MMR;
    const slipped = (1 + STOP_SLIPPAGE_TOL) * sf;
    if (slipped > 0) clearances.push(liqDist / slipped);
  }
  if (clearances.length === 0) return { key: 'liq', label: 'Liquidation safety', lens: 'Derivatives execution', score: 10, note: 'No new exposure rungs — no liq risk to add.' };
  const worst = Math.min(...clearances);
  // ≥2× clearance → 10; ≤1× (stop at/through liq) → 0.
  const score = lerp10(worst, 2, 1);
  return { key: 'liq', label: 'Liquidation safety', lens: 'Derivatives execution', score, note: `Tightest slipped-stop clears liq by ${worst.toFixed(2)}× (want ≥2×; <1× = liquidated before the stop fills).` };
}

/** Loss cap & sizing (Risk-CRO lens): the slip-aware no-netting worst case as a % of
 *  equity, and whether it clears the declared cap. */
function lossSizing(risk: LadderRiskRead, equity: number | null, capUsd: number | null): { pillar: PillarScore; blocker: string | null } {
  const wc = risk.worstCaseLossWithFundingUsd;
  let blocker: string | null = null;
  if (capUsd != null && wc > capUsd + 1e-9) blocker = `Worst case $${wc.toFixed(0)} exceeds the loss cap $${capUsd.toFixed(0)} (won't arm).`;
  if (equity == null || !(equity > 0)) {
    return { pillar: { key: 'loss', label: 'Loss cap & sizing', lens: 'Risk (CRO)', score: 5, note: 'No account equity supplied — supply it for a %-of-account read.' }, blocker };
  }
  const pct = (wc / equity) * 100;
  // ≤1% → 10; ≥5% → 0.
  let score = lerp10(pct, 1, 5);
  if (blocker) score = Math.min(score, 2);
  return { pillar: { key: 'loss', label: 'Loss cap & sizing', lens: 'Risk (CRO)', score, note: `Slip-aware worst case $${wc.toFixed(0)} = ${pct.toFixed(1)}% of equity${blocker ? ' — EXCEEDS the cap' : ''}.` }, blocker };
}

/**
 * Why a fired coin's live stop does not protect its live position, or null when it does
 * (or when a check lacks its input). The stop must sit on the loss side of the mark for
 * the live position's side, be the opposite order side, and cover the whole position.
 */
function liveStopProblem(
  coin: string,
  stopPx: number,
  ctx: Pick<LadderReviewContext, 'midByCoin' | 'livePositionByCoin' | 'liveStopOrderByCoin'>,
  rungSide: LadderSide,
): string | null {
  const pos = ctx.livePositionByCoin?.[coin] ?? null;
  const side = pos?.side ?? rungSide;
  const mark = ctx.midByCoin[coin];
  if (mark != null && mark > 0 && !stopOnLossSide(side, mark, stopPx)) {
    return `${coin}: the live stop ${stopPx} is not on the loss side of the ${side} position at mark ${mark}.`;
  }
  const order = ctx.liveStopOrderByCoin?.[coin];
  if (!order) return null;
  if (order.side !== (side === 'long' ? 'A' : 'B')) {
    return `${coin}: the live stop is a ${order.side === 'A' ? 'sell' : 'buy'} order, so it cannot close the ${side} position.`;
  }
  if (pos && !order.isPositionTpsl && order.sz < pos.sz * (1 - 1e-6)) {
    return `${coin}: the live stop covers ${order.sz} of the ${pos.sz} position; the rest has no stop.`;
  }
  return null;
}

/** Stop integrity (Tail-risk lens): every exposure rung stopped on the loss side, not
 *  pathologically tight (wick-bait), and not sitting ON liquidity (round numbers / recent
 *  wick pools — the stop-hygiene check). For a FIRED rung, the LIVE resting stop (when
 *  readable) replaces the arm-time projection — the fire path derives the real stop off
 *  the FILL, and the operator may have tightened it since; scoring the projection produced
 *  false magnet flags. A rung on a live stop gets no projected-stop check: its live stop
 *  must protect the live position instead (liveStopProblem). A fired coin whose stops read
 *  succeeded with NO resting stop is a NAKED live position → hard blocker. */
function stopIntegrity(
  open: ArmRung[],
  recentWicksByCoin: Record<string, number[] | null> | undefined,
  firedSeqs: Set<number>,
  ctx: LadderReviewContext,
): { pillar: PillarScore; blocker: string | null } {
  const pillar = (score: number, note: string): PillarScore => ({ key: 'stop', label: 'Stop integrity', lens: 'Crypto tail-risk', score, note });
  // Naked check — a FIRED rung's projection is superseded by the live stop when readable.
  // A pending rung keeps its projection, also on a coin whose earlier rung fired.
  const effectiveStop = (r: ArmRung): { px: number | null; source: 'live' | 'projected' | 'naked-live' } => {
    const coin = r.coin.toUpperCase();
    if (firedSeqs.has(r.seq) && ctx.liveStopByCoin && coin in ctx.liveStopByCoin) {
      const px = ctx.liveStopByCoin[coin];
      return px != null && px > 0 ? { px, source: 'live' } : { px: null, source: 'naked-live' };
    }
    return { px: r.stopPx ?? null, source: 'projected' };
  };

  const nakedLive = open.find((r) => effectiveStop(r).source === 'naked-live');
  if (nakedLive) {
    return { pillar: pillar(0, `${nakedLive.coin.toUpperCase()} FIRED but the exchange shows NO resting stop — the live position is NAKED.`), blocker: `${nakedLive.coin.toUpperCase()}: fired position has no resting stop on the exchange (naked).` };
  }
  for (const r of open) {
    const e = effectiveStop(r);
    const problem = e.source === 'live' && e.px != null ? liveStopProblem(r.coin.toUpperCase(), e.px, ctx, r.side) : null;
    if (problem) return { pillar: pillar(0, problem), blocker: problem };
  }
  const misSided = open.some((r) => {
    const e = effectiveStop(r);
    if (e.px == null || !(e.px > 0)) return true;
    return e.source === 'projected' && r.entryPx != null && r.entryPx > 0 && !stopOnLossSide(r.side, r.entryPx, e.px);
  });
  if (misSided) {
    return { pillar: pillar(0, 'An open/add rung is unstopped or mis-sided — worst case is unbounded.'), blocker: 'A protective stop is missing or on the wrong side.' };
  }

  // Width: for a live stop, distance vs the CURRENT mark (the relevant survival question
  // now); for a projection, vs the planned entry as before.
  const fracOf = (r: ArmRung): number | null => {
    const e = effectiveStop(r);
    if (e.px == null) return null;
    if (e.source === 'live') {
      const mid = ctx.midByCoin[r.coin.toUpperCase()];
      const ref = mid != null && mid > 0 ? mid : r.entryPx;
      return ref != null && ref > 0 ? Math.abs(ref - e.px) / ref : null;
    }
    return stopFracOf(r);
  };
  const fracs = open.map(fracOf).filter((x): x is number => x != null);
  if (fracs.length === 0) return { pillar: pillar(8, 'No new-exposure stops to assess.'), blocker: null };
  const tightest = Math.min(...fracs);
  const anyLive = open.some((r) => effectiveStop(r).source === 'live');
  // Very tight stops sit inside crypto noise → wick-bait. Heuristic (no ATR here).
  let score = tightest < 0.02 ? 3 : tightest < 0.04 ? 6 : tightest < 0.07 ? 8 : 10;
  let note = `Tightest stop ${(tightest * 100).toFixed(1)}% from ${anyLive ? 'the mark (live resting stop)' : 'entry'}${tightest < 0.04 ? ' — tight for a high-vol alt (wick-out risk)' : ''}.`;
  // Placement hygiene: a stop ON a liquidity magnet caps the pillar regardless of width.
  let worstHygiene = 10;
  for (const r of open) {
    const e = effectiveStop(r);
    if (e.px == null || !(e.px > 0)) continue;
    const read = stopHygiene({ stopPx: e.px, side: r.side, recentWicks: recentWicksByCoin?.[r.coin.toUpperCase()] ?? null });
    if (read.score < worstHygiene) {
      worstHygiene = read.score;
      if (read.issues[0]) note += ` ${read.issues[0].note}${e.source === 'live' ? ' (live stop)' : ''}`;
    }
  }
  score = Math.min(score, worstHygiene === 10 ? score : worstHygiene);
  return { pillar: pillar(score, note), blocker: null };
}

/** Pyramiding discipline (Process lens): decreasing add size + aggregate-stop tightening,
 *  no martingale. Read off the arm warnings. */
function pyramiding(rungs: LadderWithRungs['rungs'], warnings: string[]): { pillar: PillarScore; blocker: string | null } {
  const pyramidWarn = warnings.find((w) => /must DECREASE|only TIGHTEN|averaging/i.test(w));
  const hasAdd = rungs.some((r) => r.action === 'add');
  if (pyramidWarn) {
    return { pillar: { key: 'pyr', label: 'Pyramiding discipline', lens: 'Process & psychology', score: 2, note: pyramidWarn }, blocker: pyramidWarn };
  }
  return { pillar: { key: 'pyr', label: 'Pyramiding discipline', lens: 'Process & psychology', score: hasAdd ? 10 : 8, note: hasAdd ? 'Adds decrease in size and the stop only tightens (engine-checked).' : 'Single-entry (no pyramid) — fine, just not scaling into strength.' }, blocker: null };
}

/** Funding / carry (Derivatives lens): estimated funding cost as a share of the stop risk. */
function fundingCarry(risk: LadderRiskRead): PillarScore {
  const cost = Math.max(0, risk.expectedFundingUsd);
  const base = risk.aggregateWorstCaseLossUsd;
  if (!(base > 0)) return { key: 'fund', label: 'Funding / carry', lens: 'Derivatives execution', score: 10, note: 'No stop-bearing exposure to carry.' };
  const pct = (cost / base) * 100;
  // ≤5% of stop risk → 10; ≥50% → 0.
  const score = lerp10(pct, 5, 50);
  return { key: 'fund', label: 'Funding / carry', lens: 'Derivatives execution', score, note: cost > 0 ? `Est. funding $${cost.toFixed(2)} = ${pct.toFixed(0)}% of stop risk over the window.` : 'Negligible / favorable funding.' };
}

/** Operational guards (Ops lens): expiry present + sane, leverage in band, caps set,
 *  book heat within budget. */
function operational(ladder: LadderWithRungs, risk: LadderRiskRead, warnings: string[], ctx: LadderReviewContext): { pillar: PillarScore; blocker: string | null } {
  let score = 10;
  const notes: string[] = [];
  let blocker: string | null = null;
  const expMs = ladder.expiresAt ? Date.parse(ladder.expiresAt) : NaN;
  if (!Number.isFinite(expMs)) { score -= 4; notes.push('no expiry'); }
  else {
    const days = (expMs - ctx.now) / 86_400_000;
    if (days <= 0) { score -= 5; notes.push('expired'); blocker = 'Ladder is expired.'; }
    else if (days > 10) { score -= 2; notes.push(`long expiry (${days.toFixed(0)}d)`); }
  }
  if (warnings.some((w) => /exceeds .* max|leverage/i.test(w))) { score -= 4; notes.push('leverage out of band'); }
  if (ladder.maxTotalNotionalUsd == null || ladder.maxTotalLossUsd == null) { score -= 3; notes.push('caps missing'); }
  // Book heat: this ladder + others vs equity.
  if (ctx.accountEquityUsd && ctx.accountEquityUsd > 0 && ctx.otherLaddersWorstCaseUsd != null) {
    const heatPct = ((risk.worstCaseLossWithFundingUsd + ctx.otherLaddersWorstCaseUsd) / ctx.accountEquityUsd) * 100;
    if (heatPct > 6) { score -= 3; notes.push(`book heat ${heatPct.toFixed(1)}% > 6%`); }
  }
  return { pillar: { key: 'ops', label: 'Operational guards', lens: 'Ops / execution', score: clamp(score), note: notes.length ? notes.join('; ') : 'Expiry, caps, leverage band all sane.' }, blocker };
}

/* ----------------------------- UPSIDE pillars ----------------------------- */

/** Reward:risk (Quant lens): blended R-multiple from the core entry/stop to the first
 *  scale-out target. */
function rewardRisk(rungs: LadderWithRungs['rungs'], armRungs: ArmRung[]): PillarScore {
  const core = armRungs.find((r) => r.action === 'open') ?? armRungs.find((r) => isOpenAdd(r.action));
  const side = core?.side ?? 'long';
  const target = rungs
    .filter((r) => (r.action === 'reduce' || r.action === 'close') && r.triggerPx != null && r.triggerPx > 0)
    .map((r) => r.triggerPx as number)
    // NEAREST target is side-aware: lowest price for a long, HIGHEST for a short
    .sort((a, b) => (side === 'long' ? a - b : b - a))[0];
  if (!core || core.entryPx == null || core.stopPx == null || target == null) {
    return { key: 'rr', label: 'Reward : risk', lens: 'Quant volatility', score: 3, note: 'No defined scale-out target to measure R against.' };
  }
  const reward = core.side === 'long' ? target - core.entryPx : core.entryPx - target;
  const risk = Math.abs(core.entryPx - core.stopPx);
  if (!(risk > 0) || !(reward > 0)) return { key: 'rr', label: 'Reward : risk', lens: 'Quant volatility', score: 2, note: 'Target is not beyond entry on the trade side.' };
  const R = reward / risk;
  // ≥3R → 10; ≤1R → 2.
  const score = clamp(((R - 1) / (3 - 1)) * 8 + 2);
  return { key: 'rr', label: 'Reward : risk', lens: 'Quant volatility', score, note: `~${R.toFixed(1)}R to the first target (${target}).` };
}

/** Scale-out plan (Process lens): banking discipline — reduce/close rungs present, ideally
 *  path-independent (reduceFrac). */
function scaleOutPlan(rungs: LadderWithRungs['rungs']): PillarScore {
  const reducers = rungs.filter((r) => r.action === 'reduce' || r.action === 'close');
  const fracBased = reducers.some((r) => r.reduceFrac != null && r.reduceFrac > 0);
  const score = reducers.length === 0 ? 3 : reducers.length === 1 ? 7 : 10;
  return { key: 'scale', label: 'Scale-out plan', lens: 'Process & psychology', score, note: reducers.length === 0 ? 'No scale-out rungs — all-or-nothing exit.' : `${reducers.length} scale-out rung(s)${fracBased ? ', path-independent (reduceFrac)' : ' (absolute size)'}.` };
}

/** Convexity / pyramiding (Quant lens): does it scale into strength (an add rung)? */
function convexity(rungs: LadderWithRungs['rungs']): PillarScore {
  const hasAdd = rungs.some((r) => r.action === 'add');
  return { key: 'convex', label: 'Convexity (pyramid)', lens: 'Quant volatility', score: hasAdd ? 9 : 5, note: hasAdd ? 'Pyramids into strength (adds on confirmation) — right-tail capture.' : 'Single-shot — bounded upside, no scale-in.' };
}

/** Thesis & timing (judgment lens): supplied by the caller after analyze-market /
 *  analyze-traders; neutral 5 + an owed-read flag when absent. */
function thesisTiming(ctx: LadderReviewContext): PillarScore {
  const parts: number[] = [];
  if (ctx.signalScore != null) parts.push(clamp(ctx.signalScore));
  if (ctx.timingScore != null) parts.push(clamp(ctx.timingScore));
  if (parts.length === 0) return { key: 'thesis', label: 'Thesis & timing', lens: 'Judgment (analyze-market / traders)', score: 5, note: 'NOT scored — run analyze-market / analyze-traders and pass signal/timing (0-10).' };
  const src = ctx.signalSource ?? 'caller-supplied';
  return { key: 'thesis', label: 'Thesis & timing', lens: 'Judgment (analyze-market / traders)', score: mean(parts), note: `Signal ${ctx.signalScore ?? '—'}/10 (${src}), timing ${ctx.timingScore ?? '—'}/10.` };
}

/* ----------------------------- compose ----------------------------- */

export function reviewLadder(ladder: LadderWithRungs, ctx: LadderReviewContext): LadderReviewScorecard {
  const armRungs = ladder.rungs.map(resolveArmRung);
  const validation = validateLadderForArm({
    title: ladder.title,
    thesis: ladder.thesis,
    expiresAtMs: ladder.expiresAt ? Date.parse(ladder.expiresAt) : null,
    caps: { maxTotalNotionalUsd: ladder.maxTotalNotionalUsd, maxTotalLossUsd: ladder.maxTotalLossUsd },
    rungs: armRungs,
    now: ctx.now,
    coinMaxLeverage: (c) => resolveCoinMaxLeverage(c, null),
    fundingRateByCoin: ctx.fundingByCoin,
  });
  const risk = validation.risk;
  const warnings = validation.warnings;
  const open = armRungs.filter((r) => isOpenAdd(r.action));

  const blockers: string[] = [];
  const liq = liqSafety(open);
  const loss = lossSizing(risk, ctx.accountEquityUsd ?? null, ladder.maxTotalLossUsd); if (loss.blocker) blockers.push(loss.blocker);
  const firedRungs = ladder.rungs.filter((r) => (r.action === 'open' || r.action === 'add') && r.status === 'fired');
  const firedCoins = new Set(firedRungs.map((r) => r.coin.toUpperCase()));
  const stop = stopIntegrity(open, ctx.recentWicksByCoin, new Set(firedRungs.map((r) => r.seq)), ctx); if (stop.blocker) blockers.push(stop.blocker);
  const pyr = pyramiding(ladder.rungs, warnings); if (pyr.blocker) blockers.push(pyr.blocker);
  const fund = fundingCarry(risk);
  const ops = operational(ladder, risk, warnings, ctx); if (ops.blocker) blockers.push(ops.blocker);

  const round = (p: PillarScore): PillarScore => ({ ...p, score: round1(p.score) });
  const riskPillars = [liq, loss.pillar, stop.pillar, pyr.pillar, fund, ops.pillar].map(round);
  const upsidePillars = [rewardRisk(ladder.rungs, armRungs), scaleOutPlan(ladder.rungs), convexity(ladder.rungs), thesisTiming(ctx)].map(round);

  const riskScore = mean(riskPillars.map((p) => p.score));
  const upsideScore = mean(upsidePillars.map((p) => p.score));
  const equity = ctx.accountEquityUsd && ctx.accountEquityUsd > 0 ? ctx.accountEquityUsd : null;

  let verdict: string;
  if (blockers.length > 0) verdict = `BLOCKED — ${blockers.length} hard issue(s) to clear before it can arm/hold.`;
  else if (riskScore >= 7 && upsideScore >= 6) verdict = 'STRONG — well-managed risk with a worthwhile payoff.';
  else if (riskScore >= 6) verdict = 'SOUND — risk is well-managed; confirm the upside/thesis is worth it.';
  else if (riskScore >= 4) verdict = 'CAUTION — fixable risk gaps; tighten before sizing up.';
  else verdict = 'RISKY — material risk gaps; reduce size or rework.';

  // Mark-to-live worst case (FIRED ladders): the LIVE position against its LIVE resting
  // stop (slipped) + the remaining PENDING open/add rungs' projected risk. The planned
  // projection stays the consent surface; this is what can ACTUALLY hit the account now
  // (e.g. after an operator stop-tighten the planned number overstates the live risk).
  let liveWorstCaseUsd: number | null = null;
  if (firedCoins.size > 0 && ctx.liveStopByCoin && ctx.livePositionByCoin) {
    let liveSum = 0;
    let complete = true;
    for (const coin of firedCoins) {
      const pos = ctx.livePositionByCoin[coin];
      const stopPx = ctx.liveStopByCoin[coin];
      if (!pos || stopPx == null || !(stopPx > 0) || !(pos.sz > 0) || liveStopProblem(coin, stopPx, ctx, pos.side)) { complete = false; break; }
      const fill = worstStopFill(pos.side, stopPx);
      if (fill == null) { complete = false; break; }
      const adverse = pos.side === 'long' ? pos.entryPx - fill : fill - pos.entryPx;
      liveSum += Math.max(0, adverse) * pos.sz;
    }
    if (complete) {
      // Pending (unfired) open/add rungs still carry their projected risk.
      for (let i = 0; i < armRungs.length; i++) {
        const raw = ladder.rungs[i];
        if (!isOpenAdd(raw.action) || raw.status !== 'pending') continue;
        const a = armRungs[i];
        liveSum += rungWorstCaseLoss({ side: a.side, action: a.action, entryPx: a.entryPx, sizeCoins: a.sizeCoins, stopPx: a.stopPx });
      }
      liveWorstCaseUsd = round1(liveSum + Math.max(0, risk.expectedFundingUsd));
    }
  }

  return {
    ladderId: ladder.id,
    title: ladder.title,
    status: ladder.status,
    mode: ladder.mode,
    riskPillars,
    upsidePillars,
    riskScore,
    upsideScore,
    blockers,
    verdict,
    worstCaseLossUsd: round1(risk.aggregateWorstCaseLossUsd),
    worstCaseLossWithFundingUsd: round1(risk.worstCaseLossWithFundingUsd),
    totalNotionalUsd: round1(risk.totalNotionalUsd),
    pctOfEquity: equity ? round1((risk.worstCaseLossWithFundingUsd / equity) * 100) : null,
    liveWorstCaseUsd,
  };
}
