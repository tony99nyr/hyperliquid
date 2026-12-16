/**
 * htf-trend auto-arm (I/O, ADR-0011): arms the draft that the htf-trend drafter created
 * in this same cycle, when `HTF_TREND_AUTO_ARM_ENABLED` is on and every check of
 * `htfAutoArmProblems` passes. The operator pre-authorised these arms on 2026-12-16.
 *
 * It repeats the validation and the precondition snapshot of the cockpit arm route
 * (src/app/api/cockpit/ladder/arm/route.ts: keep the two in step). The instant-fire
 * confirmation of that route does not apply: this lane enters with the breakout, so the
 * gate is normally met at the arm. Arming moves no money. An input that does not read is
 * a refusal, and the draft stays for the operator to arm by hand.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { fetchClearinghouseState, fetchMetaAndAssetCtxs } from '@/lib/hyperliquid/hyperliquid-info-service';
import { getHlAccountAddress } from '@/lib/auto-exit/auto-exit-config';
import { validateEnv } from '@/lib/env/env';
import { resolveCoinMaxLeverage } from '@/lib/trading/leverage-business-logic';
import { getActiveSession } from '@/lib/cockpit/session-service';
import { writeAnalysisLog } from '@/lib/cockpit/analysis-log-service';
import { armLadder, getLadderWithRungs } from './ladder-service';
import { resolveArmRung, validateLadderForArm } from './ladder-arm-business-logic';
import { buildPreconditionSnapshot, hashPreconditionSnapshot } from './ladder-risk-business-logic';
import { isLadderLiveEnabled } from './ladder-flags';
import type { CreateLadderInput } from './ladder-crud-service';
import { htfAutoArmProblems } from './htf-trend-auto-arm-business-logic';

export interface HtfAutoArmResult { armed: boolean; problems: string[] }

/** Ladders with this exact title that are not archived, or null when the read failed. */
async function sameTitleCount(title: string): Promise<number | null> {
  const { data, error } = await getServiceRoleClient().from('ladders').select('id').eq('title', title).is('archived_at', null);
  return error || !data ? null : data.length;
}

/** Arm one fresh htf-trend draft, or say why not. Never throws. */
export async function autoArmHtfDraft(ladderId: string, plan: CreateLadderInput, now: number = Date.now()): Promise<HtfAutoArmResult> {
  try {
    const coin = plan.rungs[0].coin.toUpperCase();
    const address = getHlAccountAddress();
    // The draft is already stored, so of two runs that drafted one signal each sees the other.
    const [ladder, titleCount, ctxs, state] = await Promise.all([
      getLadderWithRungs(ladderId).catch(() => null),
      sameTitleCount(plan.title).catch(() => null),
      fetchMetaAndAssetCtxs(validateEnv().HL_NETWORK).catch(() => null),
      address ? fetchClearinghouseState(address, { uncached: true }).catch(() => null) : null,
    ]);
    const funding = ctxs?.[coin]?.fundingHourly;
    const fundingRead = typeof funding === 'number' && Number.isFinite(funding);
    const positions = state && !state.stale && !state.error && state.positionsListed === true ? state.positions : null;
    const armRungs = (ladder?.rungs ?? []).map(resolveArmRung);
    const expiresAtMs = ladder?.expiresAt ? Date.parse(ladder.expiresAt) : null;
    const armWarnings = !ladder ? [] : validateLadderForArm({
      title: ladder.title, thesis: ladder.thesis,
      expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : null,
      activeFromMs: ladder.activeFrom ? Date.parse(ladder.activeFrom) : null,
      caps: { maxTotalNotionalUsd: ladder.maxTotalNotionalUsd, maxTotalLossUsd: ladder.maxTotalLossUsd },
      rungs: armRungs, now,
      coinMaxLeverage: (name) => resolveCoinMaxLeverage(name, null),
      fundingRateByCoin: { [coin]: fundingRead ? (funding as number) : null },
    }).warnings;

    const problems = htfAutoArmProblems({
      ladder, plan, now, liveEnabled: isLadderLiveEnabled(), armWarnings, fundingRead,
      positionCoins: positions ? positions.map((position) => position.coin.toUpperCase()) : null,
      sameTitleCount: titleCount,
    });
    if (problems.length > 0 || !ladder || !positions) return { armed: false, problems };

    const live = positions.map((position) => ({ coin: position.coin, side: position.side, leverage: position.leverage }));
    const preconditionHash = hashPreconditionSnapshot(buildPreconditionSnapshot(ladder.rungs, live));
    const cloidByRungId = Object.fromEntries(ladder.rungs.map((rung) => [rung.id, `${ladder.id}:${rung.id}`]));
    const ok = await armLadder(ladder.id, { preconditionHash, expiresAtMs: expiresAtMs as number, cloidByRungId, expectedUpdatedAt: ladder.updatedAt });
    if (!ok) return { armed: false, problems: ['The ladder changed since the checks read it.'] };

    const session = await getActiveSession().catch(() => null);
    if (session) {
      await writeAnalysisLog({
        sessionId: session.id, source: 'ladder-arm', severity: 'warn',
        message: `AUTO-ARMED htf-trend ladder ${ladder.id.slice(0, 8)} "${ladder.title}" under ADR-0011 · precondition ${preconditionHash}.`,
      }).catch(() => {});
    }
    return { armed: true, problems: [] };
  } catch (e) {
    // armLadder sets the status before the order ids, so a throw can leave the ladder armed.
    const after = await getLadderWithRungs(ladderId).catch(() => null);
    const text = `The auto-arm failed (${e instanceof Error ? e.message : String(e)}).`;
    if (after?.status === 'armed') return { armed: true, problems: [`${text} The ladder IS armed; its order ids can be incomplete.`] };
    return { armed: false, problems: [`${text} Its status is UNKNOWN: it can be armed. Read the ladder's status.`] };
  }
}
