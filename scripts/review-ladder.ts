/**
 * skill:review-ladder entrypoint (thin I/O). ADVISORY ONLY — never arms or trades.
 *
 * Runs the PURE "pro-desk" critical scorecard (reviewLadder) over one ladder (--ladder
 * <id>) or every ARMED + DRAFT ladder (default). Fetches live mids + funding (read-only),
 * scores RISK and UPSIDE pillars 0/10, and prints a verdict + any hard blockers. The two
 * judgment pillars (thesis/signal, timing) can be supplied with --signal / --timing (0-10)
 * after an analyze-market / analyze-traders read; otherwise they score neutral + flag the
 * owed read.
 *
 * Usage:
 *   pnpm skill:review-ladder [--ladder <id>] [--equity 980] [--signal 6] [--timing 7] [--session <id>]
 */

import { parseArgs, optionalNumber, header, line, run } from './_skill-runtime';
import { listLaddersWithRungs, getLadderWithRungs } from '@/lib/ladder/ladder-service';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { firstLiveStopRead, netLivePositions, reviewLadder, settleMissingStops, rubricSignalScore, type LadderReviewScorecard, type LivePosition, type LiveStopOrder } from '@/lib/skills/review-ladder-business-logic';
import { fetchAllMids, fetchClearinghouseState, fetchMetaAndAssetCtxs } from '@/lib/hyperliquid/hyperliquid-info-service';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import { validateEnv } from '@/lib/env/env';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { extractErrorMessage } from '@/lib/infrastructure/logging/logger';
import { findAllStops } from '@/lib/trading/stop-order-service';
import type { LadderWithRungs } from '@/lib/ladder/ladder-types';

const bar = (score: number): string => '█'.repeat(Math.round(score)) + '░'.repeat(10 - Math.round(score));

function printScorecard(sc: LadderReviewScorecard): void {
  header(`${sc.title}  [${sc.mode}/${sc.status}]  ${sc.ladderId.slice(0, 8)}`);
  line(`VERDICT: ${sc.verdict}`);
  line(`RISK ${sc.riskScore}/10   UPSIDE ${sc.upsideScore}/10`);
  line(`worst case (slip+funding): $${sc.worstCaseLossWithFundingUsd}  ·  notional $${sc.totalNotionalUsd}${sc.pctOfEquity != null ? `  ·  ${sc.pctOfEquity}% of equity` : ''}`);
  if (sc.liveWorstCaseUsd != null) line(`LIVE worst case (position @ live stop + pending rungs): $${sc.liveWorstCaseUsd}`);
  if (sc.blockers.length) { line('\n  ⛔ BLOCKERS:'); for (const b of sc.blockers) line(`     - ${b}`); }
  line('\n  RISK pillars (0/10, higher = safer):');
  for (const p of sc.riskPillars) line(`     ${bar(p.score)} ${p.score}/10  ${p.label} · ${p.lens}\n        ${p.note}`);
  line('\n  UPSIDE pillars (0/10, higher = better):');
  for (const p of sc.upsidePillars) line(`     ${bar(p.score)} ${p.score}/10  ${p.label} · ${p.lens}\n        ${p.note}`);
}

run(async () => {
  const args = parseArgs(process.argv.slice(2));
  const network = validateEnv().HL_NETWORK;
  const onlyId = typeof args['ladder'] === 'string' ? args['ladder'] : null;
  const equity = optionalNumber(args, 'equity', NaN);
  const signal = typeof args['signal'] === 'string' ? Number(args['signal']) : null;
  const timing = typeof args['timing'] === 'string' ? Number(args['timing']) : null;
  const sessionId = typeof args['session'] === 'string' && args['session'].trim() ? args['session'] : null;
  const now = Date.now();

  header('review-ladder — pro-desk critical scorecard (advisory)');
  let ladders: LadderWithRungs[];
  if (onlyId) {
    const l = await getLadderWithRungs(onlyId);
    if (!l) { line(`No ladder ${onlyId}.`); return; }
    ladders = [l];
  } else {
    const all = await listLaddersWithRungs();
    ladders = all.filter((l) => l.status === 'armed' || l.status === 'draft');
  }
  if (ladders.length === 0) { line('No armed or draft ladders to review.'); return; }

  const coins = Array.from(new Set(ladders.flatMap((l) => l.rungs.map((r) => r.coin.toUpperCase()))));
  const mids = await fetchAllMids(network, { uncached: true });
  let fundingByCoin: Record<string, number | null> = {};
  const oiUsdByCoin: Record<string, number | null> = {};
  try {
    const ctxs = await fetchMetaAndAssetCtxs(network);
    fundingByCoin = Object.fromEntries(coins.map((c) => [c, ctxs[c]?.fundingHourly ?? null]));
    for (const c of coins) {
      const oi = ctxs[c]?.openInterest;
      const mid = Number.isFinite(mids[c]) ? mids[c] : null;
      oiUsdByCoin[c] = oi != null && mid != null ? oi * mid : null;
    }
  } catch { fundingByCoin = {}; }
  const midByCoin = Object.fromEntries(coins.map((c) => [c, Number.isFinite(mids[c]) ? mids[c] : null]));
  const accountEquityUsd = Number.isFinite(equity) ? equity : null;

  // Salient recent wick extremes per (coin, ladder side) — the 3 deepest stop-side wicks of
  // the last ~48h of 1h candles — for the stop-hygiene check. Fail-soft: no candles → the
  // hygiene check degrades to round-number-only.
  const recentWicksByCoin: Record<string, number[] | null> = {};
  for (const l of ladders) {
    const coin = (l.rungs[0]?.coin ?? '').toUpperCase();
    if (!coin || coin in recentWicksByCoin) continue;
    const side = l.rungs.find((r) => r.action === 'open')?.side ?? 'long';
    try {
      const res = await fetchCandles(coin, '1h', now - 48 * 3_600_000, now);
      const candles = res.candles ?? [];
      recentWicksByCoin[coin] = side === 'long'
        ? candles.map((c) => c.low).sort((a, b) => a - b).slice(0, 3)
        : candles.map((c) => c.high).sort((a, b) => b - a).slice(0, 3);
    } catch { recentWicksByCoin[coin] = null; }
  }

  // LIVE resting stops for coins whose entry rung has FIRED — the real exchange order
  // supersedes the arm-time projection (the fire path derives the stop off the FILL, and
  // the operator may have tightened it since; scoring the projection produced false magnet
  // flags). Read straight from HL (read-only, HL_ACCOUNT_ADDRESS). Semantics for the
  // pure layer: number = live stop; null = read OK but NO stop (naked — blocker); key
  // absent = unreadable → projection fallback. Fail-soft on any error.
  const liveStopByCoin: Record<string, number | null> = {};
  const liveStopOrderByCoin: Record<string, LiveStopOrder> = {};
  const livePositionByCoin: Record<string, LivePosition> = {};
  const firedCoins = new Set(
    ladders.flatMap((l) => l.rungs.filter((r) => (r.action === 'open' || r.action === 'add') && r.status === 'fired').map((r) => r.coin.toUpperCase())),
  );
  if (firedCoins.size > 0) {
    const firedList = [...firedCoins].join(', ');
    // Live positions from the reconciled ledger (kept in lock-step with HL by the
    // reconcile cron): LIVE sessions only (paper is not on HL), netted per coin as HL
    // nets them. The actual size/entry the mark-to-live worst case needs.
    let ledgerError: string | null = null;
    try {
      const db = getServiceRoleClient();
      // One query (an inner join on the live session). A result cut at the PostgREST row
      // limit is partial, and a partial size could match by chance: refuse any read whose
      // row count differs from the exact count.
      const { data, error, count } = await db
        .from('positions')
        .select('coin,side,sz,avg_entry_px,sessions!inner(mode)', { count: 'exact' })
        .eq('sessions.mode', 'live')
        .neq('side', 'flat')
        .gt('sz', 0);
      if (error) throw error;
      if (count == null || count !== (data ?? []).length) throw new Error(`the live position read returned ${(data ?? []).length} of ${count ?? 'an unknown number of'} rows`);
      const rows = (data ?? []).flatMap((p) =>
        p.side === 'long' || p.side === 'short'
          ? [{ coin: p.coin as string, side: p.side as 'long' | 'short', sz: Number(p.sz), entryPx: Number(p.avg_entry_px) }]
          : [],
      );
      for (const [coin, pos] of Object.entries(netLivePositions(rows))) {
        if (firedCoins.has(coin)) livePositionByCoin[coin] = pos;
      }
    } catch (e) {
      ledgerError = extractErrorMessage(e);
      line(`(live ledger read failed for ${firedList}: ${ledgerError} — worst case and stop pillar use the arm-time projection)`);
    }
    // The resting stop, read straight from HL (read-only), as /api/cockpit/position-stop
    // does. The script does not call production: the cockpit API sits behind Cloudflare
    // Access, which a local script cannot pass (P1.9). The local account and network can
    // differ from production, so a stop read counts only for a coin whose HL position
    // matches the production ledger (readableStopCoins); every other coin stays
    // unreadable (projection), never a false NAKED.
    const address = getHlAccountAddress();
    if (ledgerError) {
      // Reported above: with no ledger, no coin can prove its account, so all use the projection.
    } else if (address && network === 'mainnet') {
      try {
        const state = await fetchClearinghouseState(address, { uncached: true });
        if (state.error || state.positionsListed !== true) throw new Error(state.error ?? 'no assetPositions in the HL read');
        const { stops, unreadableCoins } = await findAllStops();
        const first = firstLiveStopRead(firedCoins, livePositionByCoin, state.positions, stops, unreadableCoins);
        Object.assign(liveStopByCoin, first.liveStopByCoin);
        Object.assign(liveStopOrderByCoin, first.liveStopOrderByCoin);
        const again = first.noStop.length > 0 ? await fetchClearinghouseState(address, { uncached: true }).catch(() => null) : null;
        const recheck = again && !again.error && again.positionsListed === true ? again.positions : null;
        const settled = settleMissingStops(first.noStop, livePositionByCoin, recheck);
        for (const coin of settled.naked) liveStopByCoin[coin] = null;
        const fallback = [...first.fallback, ...settled.fallback];
        if (fallback.length > 0) {
          line(`(live stop unreadable for ${fallback.join(', ')}: no matching live position on the local HL account, an incomplete HL order row, or the position closed during the read — stop pillar uses the arm-time projection)`);
        }
      } catch (e) {
        line(`(HL read failed for ${firedList}: ${extractErrorMessage(e)} — stop pillar uses the arm-time projection)`);
      }
    } else {
      line(`(fired rung(s) on ${firedList} but no mainnet HL_ACCOUNT_ADDRESS — stop pillar uses the arm-time projection)`);
    }
  }

  // Auto-signal from the rubric (ADR-0006) when the operator didn't hand-score: the
  // freshest rubric_scores row per (coin, side), ≤24h old, mapped 0-100 → 0-10. A
  // kill-gated rubric is a hard 0 (the rubric says NO TRADE). Fail-soft: no row/stale/
  // fetch error → null → the pillar renders neutral + "owed" exactly as before.
  const rubricSignalByLadder = new Map<string, number | null>();
  const rubricReasonByLadder = new Map<string, string>();
  if (signal == null) {
    try {
      const db = getServiceRoleClient();
      for (const l of ladders) {
        const coin = (l.rungs[0]?.coin ?? '').toUpperCase();
        const side = l.rungs.find((r) => r.action === 'open')?.side ?? l.rungs[0]?.side ?? 'long';
        const { data } = await db
          .from('rubric_scores')
          .select('opportunity,computed_at,no_trade_reason')
          .eq('coin', coin).eq('side', side)
          .order('computed_at', { ascending: false }).limit(1);
        const row = data?.[0];
        const score = row
          ? rubricSignalScore(row.opportunity as number, Date.parse(row.computed_at as string), now, (row.no_trade_reason as string | null) ?? null)
          : null;
        rubricSignalByLadder.set(l.id, score);
        if (score != null && row?.no_trade_reason) rubricReasonByLadder.set(l.id, row.no_trade_reason as string);
      }
    } catch { /* fail-soft — pillar falls back to neutral+owed */ }
  }
  const ctxFor = (l: LadderWithRungs) => {
    const auto = signal == null ? (rubricSignalByLadder.get(l.id) ?? null) : null;
    const reason = rubricReasonByLadder.get(l.id);
    return {
      midByCoin, fundingByCoin, accountEquityUsd, recentWicksByCoin, liveStopByCoin, liveStopOrderByCoin, livePositionByCoin, now,
      signalScore: signal ?? auto,
      timingScore: timing,
      signalSource: signal != null ? 'operator' : auto != null ? `rubric ADR-0006, auto${reason ? ` — ${reason}` : ''}` : null,
    };
  };
  // First pass for book heat. An OCO group is ONE position (one leg fires → the sibling
  // auto-disarms), so a group contributes only its WORST leg — else a straddle double-counts.
  const first = ladders.map((l) => reviewLadder(l, { ...ctxFor(l), otherLaddersWorstCaseUsd: null }));
  const wcById = new Map(first.map((s) => [s.ladderId, s.worstCaseLossWithFundingUsd]));
  const groupWc = new Map<string, number>();
  for (const l of ladders) {
    const key = l.ocoGroupId ?? `solo:${l.id}`;
    groupWc.set(key, Math.max(groupWc.get(key) ?? 0, wcById.get(l.id) ?? 0));
  }
  const bookHeat = [...groupWc.values()].reduce((a, b) => a + b, 0);

  line(`${ladders.length} ladder(s) · book heat $${bookHeat.toFixed(0)} (OCO groups counted once)${accountEquityUsd ? ` = ${((bookHeat / accountEquityUsd) * 100).toFixed(1)}% of equity` : ''}`);

  for (const l of ladders) {
    const others = bookHeat - (wcById.get(l.id) ?? 0);
    const sc = ladders.length > 1 ? reviewLadder(l, { ...ctxFor(l), otherLaddersWorstCaseUsd: others }) : first[0];
    printScorecard(sc);
    const primary = (l.rungs[0]?.coin ?? '').toUpperCase();
    const oi = oiUsdByCoin[primary];
    if (oi != null) line(`  context: ${primary} open interest ≈ $${(oi / 1e6).toFixed(1)}M (crowding gauge — big OI swings mark fragile moves)`);
    // Persist the judgment pillar onto the ladder (latest review wins) so the outcome
    // ledger can later slice expectancy by thesis quality. Skill-layer metadata — the
    // fire path never reads these. Fail-soft: a write error never breaks the review.
    const c = ctxFor(l);
    if (c.signalScore != null || c.timingScore != null) {
      try {
        await getServiceRoleClient().from('ladders').update({
          signal_score: c.signalScore, timing_score: c.timingScore, signal_source: c.signalSource ?? null,
        }).eq('id', l.id);
      } catch { /* advisory metadata — never block the review */ }
    }
    if (sessionId) {
      await writeAnalysisLog({
        sessionId,
        source: 'review-ladder',
        severity: sc.blockers.length ? 'danger' : sc.riskScore < 5 ? 'warn' : 'info',
        message: `Ladder ${sc.ladderId.slice(0, 8)} "${sc.title}": RISK ${sc.riskScore}/10, UPSIDE ${sc.upsideScore}/10 — ${sc.verdict}`,
      }).catch(() => {});
    }
  }
  line('\nAdvisory only. Reviewing a ladder never arms it — the operator arms in the cockpit (typed phrase).');
});
