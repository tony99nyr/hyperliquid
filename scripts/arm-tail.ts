/**
 * skill:arm-tail entrypoint (thin I/O). ACTION script (ADR-0010).
 *
 * Arms one DRAFT tail-lane ladder under the operator's standing authorisation. The
 * script runs the same arm validation as the cockpit arm route
 * (src/app/api/cockpit/ladder/arm/route.ts: keep the two in step), then the agent-arm
 * gate (arm-tail-business-logic.ts). It arms nothing when a check fails or does not read.
 *
 * Arming moves no money. The production watcher fires the rungs later, inside the
 * tail-lane limits of the fire path and the production kill switches.
 *
 * Usage:
 *   pnpm skill:arm-tail --ladder <id>          # dry run: print the checks
 *   pnpm skill:arm-tail --ladder <id> --arm    # arm when every check passes
 */

import { parseArgs, requireString, header, line, run } from './_skill-runtime';
import { getLadderWithRungs, listLaddersWithRungs, armLadder } from '@/lib/ladder/ladder-service';
import { validateLadderForArm, resolveArmRung } from '@/lib/ladder/ladder-arm-business-logic';
import { buildPreconditionSnapshot, hashPreconditionSnapshot, type LivePositionState } from '@/lib/ladder/ladder-risk-business-logic';
import { ACTS_ON_LIVE_POSITION } from '@/lib/ladder/ladder-types';
import { tailLaneOf } from '@/lib/ladder/tail-lane-business-logic';
import { resolveCoinMaxLeverage } from '@/lib/trading/leverage-business-logic';
import { fetchAllMids, fetchClearinghouseState, fetchMetaAndAssetCtxs } from '@/lib/hyperliquid/hyperliquid-info-service';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { validateEnv } from '@/lib/env/env';
import { computeLiveEquity } from '@/lib/risk/circuit-breaker-service';
import { listLedgerRows } from '@/lib/skills/decision-ledger-service';
import { reviewLadder } from '@/lib/skills/review-ladder-business-logic';
import { agentArmProblems } from '@/lib/skills/arm-tail-business-logic';
import { getActiveSession } from '@/lib/cockpit/session-service';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';

run(async () => {
  const args = parseArgs(process.argv.slice(2));
  const ladderId = requireString(args, 'ladder');
  const ladder = await getLadderWithRungs(ladderId);
  if (!ladder) throw new Error(`ladder ${ladderId} not found`);
  header(`arm-tail: ${ladder.id.slice(0, 8)} "${ladder.title}"`);

  const now = Date.now();
  const armRungs = ladder.rungs.map(resolveArmRung);
  const coins = [...new Set(armRungs.map((rung) => rung.coin.toUpperCase()))];
  const expiresAtMs = ladder.expiresAt ? Date.parse(ladder.expiresAt) : null;

  const [ctxs, mids, equity, ledger, armed] = await Promise.all([
    fetchMetaAndAssetCtxs(validateEnv().HL_NETWORK).catch(() => null),
    fetchAllMids().catch(() => null),
    computeLiveEquity().catch(() => null),
    listLedgerRows().catch(() => null),
    listLaddersWithRungs('armed').catch(() => null),
  ]);
  const fundingByCoin = Object.fromEntries(coins.map((coin) => [coin, ctxs?.[coin]?.fundingHourly ?? null]));
  const markOf = (coin: string): number | null => {
    const mark = Number(mids?.[coin.toUpperCase()]);
    return Number.isFinite(mark) && mark > 0 ? mark : null;
  };
  const marksRead = mids != null && coins.every((coin) => markOf(coin) != null);

  const validation = validateLadderForArm({
    title: ladder.title, thesis: ladder.thesis,
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : null,
    activeFromMs: ladder.activeFrom ? Date.parse(ladder.activeFrom) : null,
    caps: { maxTotalNotionalUsd: ladder.maxTotalNotionalUsd, maxTotalLossUsd: ladder.maxTotalLossUsd },
    rungs: armRungs, now,
    coinMaxLeverage: (coin) => resolveCoinMaxLeverage(coin, null),
    fundingRateByCoin: fundingByCoin,
  });

  const instantFire = !marksRead ? null : armRungs.filter((rung) => {
    if (rung.action !== 'open' && rung.action !== 'add') return false;
    if (rung.triggerPx == null || !(rung.triggerPx > 0)) return false;
    const mark = markOf(rung.coin)!;
    return rung.triggerKind === 'price_above' ? mark >= rung.triggerPx : rung.triggerKind === 'price_below' ? mark <= rung.triggerPx : false;
  }).map((rung) => `rung ${rung.seq} ${rung.action} ${rung.coin} ${rung.triggerKind} ${rung.triggerPx} is met at mark ${markOf(rung.coin)}`);

  const scorecard = !marksRead ? null : reviewLadder(ladder, {
    midByCoin: Object.fromEntries(coins.map((coin) => [coin, markOf(coin)])),
    fundingByCoin, accountEquityUsd: equity, otherLaddersWorstCaseUsd: null, now,
  });

  const problems = agentArmProblems({
    ladder,
    ledgerRows: ledger == null ? null : ledger.filter((row) => row.ladderId === ladder.id),
    armWarnings: validation.warnings,
    reviewBlockers: scorecard == null ? null : scorecard.blockers,
    instantFire,
    otherArmedTail: armed == null ? null : armed.filter((other) => other.id !== ladder.id && tailLaneOf(other.title)).map((other) => other.title),
  });

  if (scorecard) line(`review-ladder: ${scorecard.verdict} (RISK ${scorecard.riskScore}, UPSIDE ${scorecard.upsideScore})`);
  if (problems.length > 0) {
    line('NOT ARMED. Problems:');
    for (const problem of problems) line(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }
  line('Every check passed.');
  if (args['arm'] !== true) { line('Dry run. Add --arm to arm the ladder.'); return; }

  let live: LivePositionState[] = [];
  if (armRungs.some((rung) => ACTS_ON_LIVE_POSITION(rung.action))) {
    const address = getHlAccountAddress();
    if (!address) throw new Error('HL_ACCOUNT_ADDRESS is not set: the precondition snapshot cannot read the live positions');
    const state = await fetchClearinghouseState(address, { uncached: true });
    if (state.stale || state.error || state.positionsListed !== true) throw new Error('the live positions did not read: no precondition snapshot, not armed');
    live = state.positions.map((position) => ({ coin: position.coin, side: position.side, leverage: position.leverage }));
  }
  const snapshot = buildPreconditionSnapshot(ladder.rungs, live);
  const preconditionHash = hashPreconditionSnapshot(snapshot);
  const cloidByRungId = Object.fromEntries(ladder.rungs.map((rung) => [rung.id, `${ladder.id}:${rung.id}`]));

  const ok = await armLadder(ladder.id, { preconditionHash, expiresAtMs: expiresAtMs as number, cloidByRungId, expectedUpdatedAt: ladder.updatedAt });
  if (!ok) throw new Error('the ladder changed since the checks read it: not armed. Run the checks again.');
  line(`ARMED by the desk agent (ADR-0010). Precondition ${preconditionHash}. Tell the operator now: entry, stop and loss at the stop.`);

  const session = await getActiveSession().catch(() => null);
  if (session) {
    await writeAnalysisLog({
      sessionId: session.id, source: 'ladder-arm', severity: 'warn',
      message: `AGENT-ARMED tail ladder ${ladder.id.slice(0, 8)} "${ladder.title}" under ADR-0010 (${ladder.rungs.length} rungs) · precondition ${preconditionHash}.`,
    }).catch(() => {});
  }
});
