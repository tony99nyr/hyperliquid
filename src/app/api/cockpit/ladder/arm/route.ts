/**
 * POST /api/cockpit/ladder/arm — ARM a draft ladder (the authorization gate).
 *
 *   POST { ladderId, confirmPhrase? }  → validate → snapshot live state → status='armed'.
 *
 * Arming is the AUTHORIZATION moment (architecture §3): it moves NO money — it flips the
 * ladder to 'armed' so the watcher + fire route (P1d) may later execute its pre-agreed
 * rungs. The full open gate applies (admin + same-origin + rate-limit). For a LIVE-mode
 * ladder the operator must type the exact `arm <id8>` phrase, AND LADDER_LIVE_ENABLED
 * must be on (paper-first kill-switch — a live ladder can't even be armed while it's off).
 *
 * Safety gates here:
 *   - author MUST be 'operator' (defense-in-depth with the §3.6 DB CHECK — a scout
 *     ladder can never be armed);
 *   - the full §2/§3.5 static validation (validateLadderForArm) must pass — no warnings;
 *   - a precondition snapshot (§3.7) of live position state is hashed + stored so the
 *     fire route can refuse a drifted fire;
 *   - the draft→armed transition is conditional (armLadder guards on status='draft') so
 *     a double-arm is a no-op.
 *
 * src/lib/agent-actions/agent-arm-service.ts (ADR-0010) repeats the validation, the
 * instant-fire guard and the precondition snapshot for an agent arm of a tail-lane
 * ladder. Add a new guard there too.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAuth, getClientIdentifier } from '@/lib/infrastructure/auth/auth';
import { isSameOrigin } from '@/lib/infrastructure/auth/same-origin';
import { checkRateLimit } from '@/lib/infrastructure/rate-limiting/in-memory-rate-limit';
import { isLadderLiveEnabled } from '@/lib/ladder/ladder-flags';
import { getActiveSession } from '@/lib/cockpit/session-service';
import { getLadderWithRungs, armLadder } from '@/lib/ladder/ladder-service';
import {
  validateLadderForArm,
  resolveArmRung,
  ladderArmConfirmPhrase,
  type ArmRung,
} from '@/lib/ladder/ladder-arm-business-logic';
import { buildPreconditionSnapshot, hashPreconditionSnapshot, type LivePositionState } from '@/lib/ladder/ladder-risk-business-logic';
import { ACTS_ON_LIVE_POSITION } from '@/lib/ladder/ladder-types';
import { resolveCoinMaxLeverage } from '@/lib/trading/leverage-business-logic';
import { fetchAllMids, fetchClearinghouseState, fetchMetaAndAssetCtxs } from '@/lib/hyperliquid/hyperliquid-info-service';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { validateEnv } from '@/lib/env/env';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { extractErrorMessage } from '@/lib/infrastructure/logging/logger';

export const dynamic = 'force-dynamic';

const ARM_MAX_PER_MIN = 10;

/** Live position state for the coins a rung DEPENDS on (add/reduce/close). For a LIVE
 *  ladder we read the real HL account; a PAPER ladder gets an empty set here (paper
 *  preconditions are re-derived from paper positions at fire — P1d). */
async function liveStateForLadder(mode: string, rungs: ArmRung[]): Promise<LivePositionState[]> {
  const dependsOnLive = rungs.some((r) => ACTS_ON_LIVE_POSITION(r.action));
  if (mode !== 'live' || !dependsOnLive) return [];
  const address = getHlAccountAddress();
  if (!address) return [];
  const state = await fetchClearinghouseState(address, { uncached: true });
  return state.positions.map((p) => ({ coin: p.coin, side: p.side, leverage: p.leverage }));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!(await verifyAdminAuth(request))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ ok: false, error: 'Cross-origin request rejected' }, { status: 403 });
  }
  const limit = checkRateLimit(`ladder-arm:${getClientIdentifier(request)}`, ARM_MAX_PER_MIN, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });

  let body: { ladderId?: unknown; confirmPhrase?: unknown; allowInstantFire?: unknown; expectedUpdatedAt?: unknown };
  try { body = (await request.json()) as typeof body; } catch { return NextResponse.json({ ok: false, error: 'Invalid body' }, { status: 400 }); }
  const ladderId = typeof body.ladderId === 'string' ? body.ladderId.trim() : '';
  if (!ladderId) return NextResponse.json({ ok: false, error: 'ladderId required' }, { status: 400 });

  let ladder;
  try {
    ladder = await getLadderWithRungs(ladderId);
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMessage(err) }, { status: 502 });
  }
  if (!ladder) return NextResponse.json({ ok: false, error: 'ladder not found' }, { status: 404 });

  // CONSENT VERSION PIN (review 2026-10-04 round 2): the modal sends the updated_at of
  // the row the OPERATOR actually reviewed. If the row changed before this request read
  // it (e.g. a re-anchor from another tab), refuse — otherwise the operator would arm
  // prices they never saw. Optional so non-modal callers (builder arms its own fresh
  // create) keep working; the armLadder guard below still pins the route's own read.
  if (body.expectedUpdatedAt !== undefined) {
    if (typeof body.expectedUpdatedAt !== 'string' || body.expectedUpdatedAt !== ladder.updatedAt) {
      return NextResponse.json(
        { ok: false, error: 'ladder changed since you reviewed it (edited/re-anchored elsewhere) — reload, re-review, and arm again' },
        { status: 409 },
      );
    }
  }
  if (ladder.status !== 'draft') return NextResponse.json({ ok: false, error: `ladder is '${ladder.status}', only a draft can be armed` }, { status: 409 });
  if (ladder.archivedAt) return NextResponse.json({ ok: false, error: 'ladder is archived (discarded); it cannot be armed' }, { status: 409 });
  // Defense-in-depth with the DB CHECK: a scout-authored ladder can NEVER be armed.
  if (ladder.author !== 'operator') return NextResponse.json({ ok: false, error: 'only operator-authored ladders can be armed' }, { status: 403 });

  // Capability gate: a LIVE ladder can't be armed while LADDER_LIVE_ENABLED is off.
  // (This is the ARM capability — autonomous firing is the separate LADDER_AUTOFIRE
  // switch the fire route checks; arming does not move money.)
  if (ladder.mode === 'live' && !isLadderLiveEnabled()) {
    return NextResponse.json({ ok: false, error: 'LIVE ladders are disabled (LADDER_LIVE_ENABLED off).' }, { status: 403 });
  }

  // Resolve rungs + run the full static validation against live state.
  const armRungs = ladder.rungs.map(resolveArmRung);
  const expiresAtMs = ladder.expiresAt ? Date.parse(ladder.expiresAt) : null;
  // Current per-coin funding (advisory honesty — folded into the loss cap so a multi-day
  // hold's carry can't silently bust maxTotalLossUsd). A funding-fetch failure must NOT
  // block arming: degrade to no-funding (the prior behavior).
  let fundingRateByCoin: Record<string, number | null> = {};
  let fundingNotice: string | null = null;
  try {
    const ctxs = await fetchMetaAndAssetCtxs(validateEnv().HL_NETWORK);
    fundingRateByCoin = Object.fromEntries(
      armRungs.map((r) => [r.coin.toUpperCase(), ctxs[r.coin.toUpperCase()]?.fundingHourly ?? null]),
    );
  } catch {
    fundingRateByCoin = {};
    // Degrading is correct (funding must never block an arm) — but say so: the loss cap
    // below was computed WITHOUT the funding carry estimate.
    fundingNotice = 'funding fetch failed — the loss cap was validated without the funding-carry estimate';
  }
  const validation = validateLadderForArm({
    title: ladder.title,
    thesis: ladder.thesis,
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : null,
    // From the PERSISTED row (never the request): the empty-window reject must run
    // against whatever is actually stored — including a direct DB write.
    activeFromMs: ladder.activeFrom ? Date.parse(ladder.activeFrom) : null,
    caps: { maxTotalNotionalUsd: ladder.maxTotalNotionalUsd, maxTotalLossUsd: ladder.maxTotalLossUsd },
    rungs: armRungs,
    now: Date.now(),
    coinMaxLeverage: (coin) => resolveCoinMaxLeverage(coin, null),
    fundingRateByCoin,
  });
  if (validation.warnings.length > 0) {
    return NextResponse.json({ ok: false, error: 'Ladder is not safe to arm', warnings: validation.warnings }, { status: 422 });
  }

  // INSTANT-FIRE GUARD (Jul-17, after the second occurrence): an entry rung whose
  // price gate is ALREADY satisfied by the current mark fires on the next watcher
  // tick — the operator thinks they armed a resting trap and instead placed a
  // near-market order. Refuse unless the request explicitly acknowledges it
  // (body.allowInstantFire: the UI surfaces the warning and re-posts on confirm).
  if (body.allowInstantFire !== true) {
    try {
      const mids = await fetchAllMids();
      const instant = armRungs.filter((r) => {
        if (r.action !== 'open' && r.action !== 'add') return false;
        if (r.triggerPx == null || !(r.triggerPx > 0)) return false;
        const mark = Number(mids[r.coin.toUpperCase()]);
        if (!Number.isFinite(mark) || mark <= 0) return false;
        return r.triggerKind === 'price_above' ? mark >= r.triggerPx : r.triggerKind === 'price_below' ? mark <= r.triggerPx : false;
      });
      if (instant.length > 0) {
        const lines = instant.map((r) => `rung ${r.seq}: ${r.action} ${r.coin} ${r.triggerKind} ${r.triggerPx} is ALREADY met at mark ${Number(mids[r.coin.toUpperCase()])}`);
        return NextResponse.json(
          {
            ok: false,
            error:
              'INSTANT-FIRE: entry gate(s) already satisfied at the current mark — arming now places a near-market order on the next watcher tick, not a resting trap. Re-send with allowInstantFire: true only if that is genuinely intended.',
            warnings: lines,
          },
          { status: 422 },
        );
      }
    } catch {
      // A mids outage must not block arming a genuinely-resting ladder; the guard
      // degrades to the pre-Jul-17 behavior (no instant-fire check).
    }
  }

  // LIVE arm needs the exact typed phrase (the authorization moment).
  if (ladder.mode === 'live') {
    const typed = typeof body.confirmPhrase === 'string' ? body.confirmPhrase.trim().toLowerCase() : '';
    const required = ladderArmConfirmPhrase(ladder);
    if (typed !== required) {
      return NextResponse.json({ ok: false, error: `LIVE arm confirm phrase mismatch — type exactly: ${required}` }, { status: 422 });
    }
  }

  // Precondition snapshot (§3.7) over the coins this ladder depends on. This is a
  // BASELINE captured before the transition — the fire route (P1d) re-derives + compares
  // it at fire, so any drift after this point (the small TOCTOU window to armLadder, or
  // anything later) is caught there. The snapshot is not itself a freshness gate.
  let live: LivePositionState[];
  try {
    live = await liveStateForLadder(ladder.mode, armRungs);
  } catch (err) {
    return NextResponse.json({ ok: false, error: `couldn't read live position state — retry (${extractErrorMessage(err)})` }, { status: 502 });
  }
  const snapshot = buildPreconditionSnapshot(ladder.rungs, live);
  const preconditionHash = hashPreconditionSnapshot(snapshot);

  // Deterministic per-rung cloid (= ladderId:rungId) for exchange-level double-fire rejection.
  const cloidByRungId: Record<string, string> = {};
  for (const r of ladder.rungs) cloidByRungId[r.id] = `${ladder.id}:${r.id}`;

  try {
    // expectedUpdatedAt pins the arm to the EXACT row version this request read and
    // validated — an edit (e.g. a re-anchor) landing after the read makes this a 409
    // instead of arming prices the operator never reviewed (review 2026-10-04).
    const armed = await armLadder(ladder.id, { preconditionHash, expiresAtMs: expiresAtMs as number, cloidByRungId, expectedUpdatedAt: ladder.updatedAt });
    if (!armed) return NextResponse.json({ ok: false, error: 'ladder changed since you reviewed it (armed/disarmed/edited elsewhere) — reload, re-review, and arm again' }, { status: 409 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMessage(err) }, { status: 502 });
  }

  const session = await getActiveSession();
  if (session) {
    await writeAnalysisLog({
      sessionId: session.id,
      source: 'ladder-arm',
      severity: 'info',
      message: `ARMED ladder ${ladder.id.slice(0, 8)} "${ladder.title}" (${ladder.mode}, ${ladder.rungs.length} rungs) · precondition ${preconditionHash} · snapshot [${snapshot || 'none'}].`,
    }).catch(() => {});
  }

  return NextResponse.json({ ok: true, ladderId: ladder.id, preconditionHash, notice: fundingNotice, riskPreview: validation.risk });
}
