/**
 * runLadderWatchTick — the autonomous watcher (one tick). Loads ARMED ladders, builds a
 * completed-candle snapshot per touched coin, runs the PURE evaluator, and fires every
 * met PENDING rung through performLadderRungFire (which RE-VALIDATES the full guard
 * stack + the autofire kill-switch). Runs on Vercel cron, server-side — so it calls the
 * fire path directly (no cross-service POST) while the fire path stays the single
 * enforcement point. A no-op when autofire is off.
 *
 * §3.4: triggers are evaluated on COMPLETED candles only (snapshotFromCandleResult drops
 * the in-progress bar) and fail closed on a stale feed.
 */

import 'server-only';
import { isLadderAutofireEnabled, isLadderLiveEnabled } from './ladder-flags';
import { listLadders, getLadderWithRungs, markLadderExpired, disarmLadder } from './ladder-service';
import { evaluateLadderRungs, type RungMarketSnapshot } from './ladder-trigger-evaluator';
import { snapshotFromCandleResult } from './ladder-watch-business-logic';
import { ladderWindowState, entryGateClosed, rungBeforeNotBefore, isHtfChannelExitName, WATCH_CANDLE_MS } from './ladder-types';
import { computeMomentumIndicators } from './ladder-momentum-service';
import { computeHtfExitIndicators } from './ladder-htf-exit-service';
import { checkCircuitBreaker } from '@/lib/risk/circuit-breaker-service';
import { performLadderRungFire, type LadderFireResult } from './ladder-fire-service';
import type { LadderWithRungs } from './ladder-types';
import { isTrendEntryOverrun, isTrendEntryRung } from './trend-entry-gate-business-logic';
import { isNotedHoldReason, type HeldEntry } from './trend-entry-held-business-logic';
import { alertHeldTrendEntries } from './trend-entry-held-alert-service';
import { alertThrownFires, type ThrownFire } from './ladder-fire-threw-alert-service';
import { isLiveMode } from '@/lib/env/mode';
import { fetchCandles } from '@/lib/hyperliquid/candle-service';
import type { CandleInterval } from '@/lib/hyperliquid/candle-service-business-logic';

/** Timeframe whose CLOSED candle a price trigger evaluates against. A breakout is a
 *  completed-bar close across the level — 15m balances responsiveness vs whipsaw. */
const WATCH_INTERVAL: CandleInterval = '15m';
const WATCH_INTERVAL_MS = 15 * 60 * 1000;
const LOOKBACK_MS = 6 * WATCH_CANDLE_MS; // 6×15m bars — the evaluator needs [len-2] + freshness, not history (CPU trim)
/** Deeper window for coins with pending INDICATOR rungs: the momentum composite needs
 *  CANDLES_REQUIRED (12) completed bars + the in-progress bar + margin. */
const INDICATOR_LOOKBACK_MS = 4 * 60 * 60 * 1000; // 16×15m bars
// Feed-freshness bound: the newest bar must be within 2 intervals of now, else fail closed.
const MAX_CANDLE_AGE_MS = 2 * WATCH_INTERVAL_MS;

export interface LadderWatchSummary {
  autofireOff: boolean;
  laddersEvaluated: number;
  rungsMet: number;
  rungsFired: number;
  /** Fires that threw (recorded in `fires` as a `fire-threw:` skip). The cron route pings the healthcheck `fail` when it is above 0. */
  fireErrors: number;
  fires: Array<{ ladderId: string; rungId: string; result: LadderFireResult }>;
}

/**
 * One watcher tick. `skipLadderIds` holds ladders that a guard tried and failed to
 * disarm in this tick (the trend flip guard's `disarmFailed`): their thesis is dead
 * but they are still armed, so this tick never evaluates them. The expiry and archive
 * sweep still apply to them (both only reduce risk). The next tick retries the disarm.
 */
export async function runLadderWatchTick(args: { now: number; skipLadderIds?: ReadonlySet<string> }): Promise<LadderWatchSummary> {
  const empty: LadderWatchSummary = { autofireOff: true, laddersEvaluated: 0, rungsMet: 0, rungsFired: 0, fireErrors: 0, fires: [] };
  // Kill-switch: do NO work (no candle fetches, no fires) when autofire is off. The fire
  // path re-checks this too — this just avoids the cost when it's disabled.
  if (!isLadderAutofireEnabled()) return empty;

  const armedList = await listLadders('armed');
  if (armedList.length === 0) return { ...empty, autofireOff: false };

  // Roll the LIVE circuit-breaker state every tick (best-effort): peak/day-start must
  // track equity CONTINUOUSLY, not only at fire moments — otherwise a peak that
  // reverses between fires is never recorded and drawdown-from-peak understates
  // (review M2). Only when a live ladder is armed (no idle reads).
  if (armedList.some((l) => l.mode === 'live')) {
    await checkCircuitBreaker('live', args.now).catch(() => {});
  }

  // PROACTIVE expiry sweep: an overdue ladder can't fire anyway (the fire path refuses),
  // but left 'armed' it lies in the UI. Flip it to 'expired' now and skip evaluating it.
  const live: typeof armedList = [];
  for (const l of armedList) {
    const window = ladderWindowState(l, args.now);
    if (window === 'expired') {
      await markLadderExpired(l.id).catch(() => {}); // best-effort; the fire path still refuses
    } else if (l.archivedAt) {
      // Archived = discarded by the operator. Never evaluate it; disarm it (the fire path refuses too).
      await disarmLadder(l.id, 'archived').catch(() => {});
    } else if (window === 'before-window' || args.skipLadderIds?.has(l.id)) {
      // before-window: armed authorization stands; triggers don't evaluate yet (the fire
      // path re-checks the same predicate). skipLadderIds: a guard found the thesis dead
      // but could not disarm it. Neither fires this tick. A skip stops the exit and stop
      // move rungs too, as a disarm would; the exchange stop still protects a position.
      continue;
    } else {
      live.push(l);
    }
  }
  if (live.length === 0) return { ...empty, autofireOff: false };

  // Load rungs for each armed ladder (listLadders omits them).
  const ladders = (await Promise.all(live.map((l) => getLadderWithRungs(l.id)))).filter((l): l is LadderWithRungs => !!l);

  // Distinct coins across PENDING rungs → one completed-candle snapshot each. Coins
  // with a pending momentum INDICATOR rung (or a momentumConfirm entry) additionally get
  // the momentum indicators computed (from the same candle fetch + the recorded
  // market_snapshots series). Coins with a pending daily channel exit rung get the htf
  // exit indicators from the completed DAILY bars (a separate read, merged in below).
  const coins = new Set<string>();
  const indicatorCoins = new Set<string>();
  const htfExitCoins = new Set<string>();
  for (const l of ladders)
    for (const r of l.rungs)
      if (r.status === 'pending') {
        const coin = r.coin.toUpperCase();
        coins.add(coin);
        const htfExit = r.triggerKind === 'indicator' && isHtfChannelExitName(r.triggerMeta?.indicatorName);
        if (htfExit) htfExitCoins.add(coin);
        else if (r.triggerKind === 'indicator' || r.triggerMeta?.momentumConfirm) indicatorCoins.add(coin);
      }

  const snapshots: Record<string, RungMarketSnapshot> = {};
  await Promise.all(
    [...coins].map(async (coin) => {
      try {
        // Indicator coins need a DEEPER window: the momentum composite requires 12
        // completed 15m bars (CANDLES_REQUIRED) — the price-trigger lookback (~6 bars)
        // starves it and the exit would silently never reach 2-of-3 (review F1).
        const lookback = indicatorCoins.has(coin) ? INDICATOR_LOOKBACK_MS : LOOKBACK_MS;
        const res = await fetchCandles(coin, WATCH_INTERVAL, args.now - lookback, args.now);
        snapshots[coin] = snapshotFromCandleResult(coin, res.candles, res.stale, { now: args.now, maxAgeMs: MAX_CANDLE_AGE_MS, candleMs: WATCH_CANDLE_MS });
        if (indicatorCoins.has(coin) && !snapshots[coin].stale) {
          // Fail-soft: null leaves snapshot.indicators undefined → indicator rungs
          // fail closed this tick (never a phantom exit on missing data).
          const ind = await computeMomentumIndicators(coin, res.candles, args.now);
          if (ind) snapshots[coin].indicators = ind;
        }
        if (htfExitCoins.has(coin) && !snapshots[coin].stale) {
          // Same fail-soft rule: a null daily read publishes nothing, so the channel
          // exit rung cannot fire this tick. The exchange stop still protects the position.
          const htf = await computeHtfExitIndicators(coin, args.now);
          if (htf) snapshots[coin].indicators = { ...snapshots[coin].indicators, ...htf };
        }
      } catch {
        snapshots[coin] = { coin, completedClose: 0, stale: true }; // fail closed
      }
    }),
  );

  let rungsMet = 0;
  let rungsFired = 0;
  let fireErrors = 0;
  const held: HeldEntry[] = [];
  const thrown: ThrownFire[] = [];
  const fires: LadderWatchSummary['fires'] = [];
  for (const l of ladders) {
    let threw = false;
    // An open/add past its entry deadline is not evaluated (the fire path re-checks).
    // The ladder stays armed: its management rungs still serve an entry that fired in time.
    // A scheduled exit before its notBeforeMs is not evaluated either (same re-check).
    const evals = evaluateLadderRungs(l.rungs.filter((r) => !entryGateClosed(r, args.now) && !rungBeforeNotBefore(r, args.now)), snapshots);
    for (const e of evals) {
      if (!e.conditionMet) continue;
      rungsMet++;
      // A trend open/add whose completed close is already past a pending later trigger
      // must not fire: those rungs are met on this same tick and would run right after the
      // fill. The fire path re-checks against the fresh mark (guard 5a), which can differ.
      const rung = l.rungs.find((r) => r.id === e.rungId);
      const close = rung ? snapshots[rung.coin.toUpperCase()]?.completedClose : undefined;
      const overrun = rung != null && isTrendEntryRung(l.title, rung) && close != null && isTrendEntryOverrun(l.rungs, rung, close, args.now);
      // performLadderRungFire owns ALL the safety (claim, precondition, guards, kill-switch).
      // A throw (env validation, say) is recorded as a skip, so it never stops the other
      // ladders' fires this tick. It still counts in fireErrors, so the cron route pings
      // the healthcheck `fail`: a throw after the claim can follow a real fill. The rest
      // of the same ladder waits for the next tick: its state after a part-done fire is
      // not known here.
      let result: LadderFireResult;
      if (threw) result = { fired: false, skipped: 'ladder-fire-threw-earlier' };
      else if (overrun) result = { fired: false, skipped: 'trend-entry-overrun' };
      else {
        try {
          result = await performLadderRungFire({ ladderId: l.id, rungId: e.rungId, now: args.now });
        } catch (err) {
          threw = true;
          fireErrors++;
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`ladder-watch: fire of ${l.id}/${e.rungId} threw: ${msg}`);
          thrown.push({ ladderId: l.id, ladderTitle: l.title, rungId: e.rungId, error: msg });
          result = { fired: false, skipped: `fire-threw: ${msg.slice(0, 200)}` };
        }
      }
      if (result.fired) rungsFired++;
      fires.push({ ladderId: l.id, rungId: e.rungId, result });
      // The watcher's own overrun skip runs before the fire path's mode check: note it
      // only for a ladder this deployment may fire (2b and 2c), so a paper box never pages
      // a live one, and a live box with LADDER_LIVE_ENABLED off pages none.
      const ownMode = () => (l.mode === 'live' ? isLiveMode() && isLadderLiveEnabled() : !isLiveMode());
      if (rung && isTrendEntryRung(l.title, rung) && isNotedHoldReason(result.skipped) && (!overrun || ownMode())) {
        held.push({ ladderId: l.id, ladderTitle: l.title, rungId: rung.id, coin: rung.coin, action: rung.action, reason: result.skipped });
      }
    }
  }

  // After every fire, so an alert never delays one. Both are fail-soft.
  await alertThrownFires(thrown, args.now);
  await alertHeldTrendEntries(held, args.now).catch((err) => console.warn(`ladder-watch: held-entry note failed: ${err instanceof Error ? err.message : String(err)}`));
  return { autofireOff: false, laddersEvaluated: ladders.length, rungsMet, rungsFired, fireErrors, fires };
}
