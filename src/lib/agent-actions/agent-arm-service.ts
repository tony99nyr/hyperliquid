/**
 * Agent arm of a tail-lane ladder (ADR-0010): the I/O behind POST /api/agent/arm-tail.
 *
 * Runs in production, so the live-arm switch, the marks and the ledger are the ones the
 * watcher sees. It repeats the validation, the instant-fire guard and the precondition
 * snapshot of the cockpit arm route (src/app/api/cockpit/ladder/arm/route.ts: keep the
 * two in step), then the agent gate (arm-tail-business-logic.ts). A check that fails, or
 * an input that does not read, is a refusal. Arming moves no money.
 */

import { getLadderWithRungs, listLaddersWithRungs, armLadder } from '@/lib/ladder/ladder-service';
import { validateLadderForArm, resolveArmRung, type ArmRung } from '@/lib/ladder/ladder-arm-business-logic';
import { buildPreconditionSnapshot, hashPreconditionSnapshot, type LivePositionState } from '@/lib/ladder/ladder-risk-business-logic';
import { ACTS_ON_LIVE_POSITION } from '@/lib/ladder/ladder-types';
import { isLadderLiveEnabled } from '@/lib/ladder/ladder-flags';
import { tailLaneOf } from '@/lib/ladder/tail-lane-business-logic';
import { resolveCoinMaxLeverage } from '@/lib/trading/leverage-business-logic';
import { fetchAllMids, fetchClearinghouseState, fetchMetaAndAssetCtxs } from '@/lib/hyperliquid/hyperliquid-info-service';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { validateEnv } from '@/lib/env/env';
import { computeLiveEquity } from '@/lib/risk/circuit-breaker-service';
import { listLedgerRowsForLadder } from '@/lib/skills/decision-ledger-service';
import { reviewLadder } from '@/lib/skills/review-ladder-business-logic';
import { agentArmProblems } from '@/lib/skills/arm-tail-business-logic';
import { getActiveSession } from '@/lib/cockpit/session-service';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';

const QUARTER_MS = 15 * 60_000;

export interface AgentArmResult {
  /** True only when this call moved the ladder from draft to armed. */
  armed: boolean;
  /** Why the ladder was not armed. Empty when every check passed. */
  problems: string[];
  title: string | null;
  review: string | null;
  preconditionHash: string | null;
}

/** The last COMPLETED 15m close of a coin (the price the watcher fires on), or null when it did not read. */
async function completedClose(coin: string, now: number): Promise<number | null> {
  const result = await fetchCandles(coin, '15m', now - 8 * QUARTER_MS, now).catch(() => null);
  if (!result || result.stale || result.error) return null;
  const done = result.candles.filter((candle) => candle.timestamp + QUARTER_MS <= now).at(-1);
  // Only the candle of the interval that ended last counts: an older close can hide a new trigger.
  if (!done || now - (done.timestamp + QUARTER_MS) >= QUARTER_MS) return null;
  return Number.isFinite(done.close) && done.close > 0 ? done.close : null;
}

/**
 * Entry rungs that the agent must not arm: a gate that is not a price gate, or a price
 * gate that the mark or the last completed 15m close already meets. Null when a mark
 * or a candle did not read.
 */
async function entryGateHits(rungs: ArmRung[], coins: string[]): Promise<string[] | null> {
  const now = Date.now();
  const [mids, closes] = await Promise.all([
    fetchAllMids(validateEnv().HL_NETWORK, { uncached: true }).catch(() => null),
    Promise.all(coins.map((coin) => completedClose(coin, now))),
  ]);
  const closeOf = new Map(coins.map((coin, index) => [coin, closes[index]]));
  const hits: string[] = [];
  for (const rung of rungs) {
    if (rung.action !== 'open' && rung.action !== 'add') continue;
    const name = `rung ${rung.seq} ${rung.action} ${rung.coin} ${rung.triggerKind} ${rung.triggerPx}`;
    const px = rung.triggerPx;
    if ((rung.triggerKind !== 'price_above' && rung.triggerKind !== 'price_below') || px == null || !(px > 0)) {
      hits.push(`${name} is not a price gate`);
      continue;
    }
    const mark = Number(mids?.[rung.coin.toUpperCase()]);
    const close = closeOf.get(rung.coin.toUpperCase());
    if (!Number.isFinite(mark) || !(mark > 0) || close == null) return null;
    if ([mark, close].some((price) => (rung.triggerKind === 'price_above' ? price >= px : price <= px))) {
      hits.push(`${name} is met (mark ${mark}, last 15m close ${close})`);
    }
  }
  return hits;
}

/** Check one draft tail-lane ladder and, with `arm`, arm it when every check passes. */
export async function agentArmTailLadder(input: { ladderId: string; arm: boolean }): Promise<AgentArmResult> {
  const ladder = await getLadderWithRungs(input.ladderId);
  if (!ladder) return { armed: false, problems: [`ladder ${input.ladderId} not found`], title: null, review: null, preconditionHash: null };

  const now = Date.now();
  const armRungs = ladder.rungs.map(resolveArmRung);
  const coins = [...new Set(armRungs.map((rung) => rung.coin.toUpperCase()))];
  const expiresAtMs = ladder.expiresAt ? Date.parse(ladder.expiresAt) : null;

  const [ctxs, mids, equity, ledgerRows, armedLadders, instantFire] = await Promise.all([
    fetchMetaAndAssetCtxs(validateEnv().HL_NETWORK).catch(() => null),
    fetchAllMids().catch(() => null),
    computeLiveEquity().catch(() => null),
    listLedgerRowsForLadder(ladder.id).catch(() => null),
    listLaddersWithRungs('armed').catch(() => null),
    entryGateHits(armRungs, coins),
  ]);
  const fundingByCoin = Object.fromEntries(coins.map((coin) => [coin, ctxs?.[coin]?.fundingHourly ?? null]));
  const midByCoin = Object.fromEntries(coins.map((coin) => {
    const mark = Number(mids?.[coin]);
    return [coin, Number.isFinite(mark) && mark > 0 ? mark : null];
  }));

  const validation = validateLadderForArm({
    title: ladder.title, thesis: ladder.thesis,
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : null,
    activeFromMs: ladder.activeFrom ? Date.parse(ladder.activeFrom) : null,
    caps: { maxTotalNotionalUsd: ladder.maxTotalNotionalUsd, maxTotalLossUsd: ladder.maxTotalLossUsd },
    rungs: armRungs, now,
    coinMaxLeverage: (coin) => resolveCoinMaxLeverage(coin, null),
    fundingRateByCoin: fundingByCoin,
  });
  const scorecard = coins.some((coin) => midByCoin[coin] == null) ? null
    : reviewLadder(ladder, { midByCoin, fundingByCoin, accountEquityUsd: equity, otherLaddersWorstCaseUsd: null, now });

  const problems = agentArmProblems({
    ladder,
    liveEnabled: isLadderLiveEnabled(),
    ledgerRows,
    armWarnings: validation.warnings,
    reviewBlockers: scorecard == null ? null : scorecard.blockers,
    instantFire,
    fundingRead: coins.every((coin) => typeof fundingByCoin[coin] === 'number' && Number.isFinite(fundingByCoin[coin])),
    equityRead: equity != null,
    otherArmedTail: armedLadders == null ? null
      : armedLadders.filter((other) => other.id !== ladder.id && tailLaneOf(other.title)).map((other) => other.title),
  });
  const base = { title: ladder.title, review: scorecard ? `${scorecard.verdict} (RISK ${scorecard.riskScore}, UPSIDE ${scorecard.upsideScore})` : null };
  if (problems.length > 0 || !input.arm) return { armed: false, problems, ...base, preconditionHash: null };

  let live: LivePositionState[] = [];
  if (armRungs.some((rung) => ACTS_ON_LIVE_POSITION(rung.action))) {
    const address = getHlAccountAddress();
    if (!address) return { armed: false, problems: ['HL_ACCOUNT_ADDRESS is not set: no precondition snapshot.'], ...base, preconditionHash: null };
    const state = await fetchClearinghouseState(address, { uncached: true });
    if (state.stale || state.error || state.positionsListed !== true) {
      return { armed: false, problems: ['The live positions did not read: no precondition snapshot.'], ...base, preconditionHash: null };
    }
    live = state.positions.map((position) => ({ coin: position.coin, side: position.side, leverage: position.leverage }));
  }
  const preconditionHash = hashPreconditionSnapshot(buildPreconditionSnapshot(ladder.rungs, live));
  const cloidByRungId = Object.fromEntries(ladder.rungs.map((rung) => [rung.id, `${ladder.id}:${rung.id}`]));

  // The reads above take seconds. Read a fresh mark again just before the transition
  // (the candle read can come from the 30 s cache).
  const lateHits = await entryGateHits(armRungs, coins);
  if (lateHits == null || lateHits.length > 0) {
    const late = lateHits == null ? ['A mark or a completed 15m candle did not read at the final check.'] : lateHits.map((hit) => `Entry gate: ${hit}.`);
    return { armed: false, problems: late, ...base, preconditionHash: null };
  }

  const ok = await armLadder(ladder.id, { preconditionHash, expiresAtMs: expiresAtMs as number, cloidByRungId, expectedUpdatedAt: ladder.updatedAt });
  if (!ok) return { armed: false, problems: ['The ladder changed since the checks read it. Run the checks again.'], ...base, preconditionHash: null };

  const session = await getActiveSession().catch(() => null);
  if (session) {
    await writeAnalysisLog({
      sessionId: session.id, source: 'ladder-arm', severity: 'warn',
      message: `AGENT-ARMED tail ladder ${ladder.id.slice(0, 8)} "${ladder.title}" under ADR-0010 (${ladder.rungs.length} rungs) · precondition ${preconditionHash}.`,
    }).catch(() => {});
  }
  return { armed: true, problems: [], ...base, preconditionHash };
}
