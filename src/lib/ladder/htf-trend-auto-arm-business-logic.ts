/**
 * htf-trend auto-arm (PURE): the checks that a fresh htf-trend draft must pass before the
 * drafter arms it with no operator tap (ADR-0011). The rule of the lane is mechanical, so
 * the check is an exact match: the persisted ladder must be the plan that the drafter
 * built from the signal, with nothing edited. A check that fails is a refusal.
 */

import type { CreateLadderInput } from './ladder-crud-service';
import type { LadderWithRungs } from './ladder-types';

/** The auto-arm stops this long before the entry deadline: an arm that lands after the
 *  deadline could only add a ladder that housekeeping must disarm. */
export const HTF_AUTO_ARM_DEADLINE_MARGIN_MS = 5 * 60_000;

export interface HtfAutoArmInput {
  /** The persisted ladder, read back after the draft write. Null when it did not read. */
  ladder: LadderWithRungs | null;
  /** The plan that the drafter built from the signal. */
  plan: CreateLadderInput;
  now: number;
  /** `LADDER_LIVE_ENABLED`. */
  liveEnabled: boolean;
  /** Warnings of `validateLadderForArm` for the persisted ladder. */
  armWarnings: string[];
  /** True when the funding of the coin read. */
  fundingRead: boolean;
  /** Coins with an open live position, upper case. Null when the account did not read. */
  positionCoins: string[] | null;
  /** Ladders with the plan's exact title that are not archived, this one included. Null
   *  when the count did not read. Two overlapping cron runs can each draft the signal. */
  sameTitleCount: number | null;
}

const same = (a: unknown, b: unknown): boolean => (a ?? null) === (b ?? null);
/** JSON with sorted keys: the database does not keep the key order of a stored object. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => (
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    : item
));

/** Why the draft must not be auto-armed. Empty when every check passed. */
export function htfAutoArmProblems(input: HtfAutoArmInput): string[] {
  const { ladder, plan, now } = input;
  if (!input.liveEnabled) return ['LADDER_LIVE_ENABLED is off.'];
  if (!ladder) return ['The draft did not read back.'];
  const problems: string[] = [];
  if (ladder.status !== 'draft') problems.push(`The ladder is '${ladder.status}', not a draft.`);
  if (ladder.archivedAt) problems.push('The ladder is archived.');
  if (ladder.author !== 'operator' || ladder.mode !== 'live') problems.push('The ladder is not a live operator ladder.');
  if (ladder.title !== plan.title) problems.push('The title is not the title of the plan.');
  if (!same(ladder.maxTotalLossUsd, plan.maxTotalLossUsd) || !same(ladder.maxTotalNotionalUsd, plan.maxTotalNotionalUsd)) {
    problems.push('The caps are not the caps of the plan.');
  }
  if (!same(ladder.expiresAt ? Date.parse(ladder.expiresAt) : null, plan.expiresAtMs) || ladder.activeFrom) {
    problems.push('The expiry or the activation window is not the one of the plan.');
  }
  if (ladder.ocoGroupId || ladder.leaderAddress || ladder.anchorPx != null) problems.push('The ladder has a field that the plan does not set.');
  if (input.sameTitleCount == null) problems.push('The count of ladders with this title did not read.');
  else if (input.sameTitleCount !== 1) problems.push(`${input.sameTitleCount} ladders have this title: another run drafted the same signal. Arm one at most and archive the other.`);

  const rungs = [...ladder.rungs].sort((a, b) => a.seq - b.seq);
  const rungsMatch = rungs.length === plan.rungs.length && plan.rungs.every((want, index) => {
    const got = rungs[index];
    return got.status === 'pending' && got.seq === want.seq && got.coin === want.coin && got.side === want.side
      && got.action === want.action && got.triggerKind === want.triggerKind
      && same(got.triggerPx, want.triggerPx) && same(got.riskUsd, want.riskUsd) && same(got.stopFrac, want.stopFrac)
      && same(got.leverage, want.leverage) && same(got.targetPx, want.targetPx)
      && got.sizeCoins == null && got.stopPx == null && got.reduceFrac == null
      && canonical(got.triggerMeta ?? {}) === canonical(want.triggerMeta ?? {});
  });
  if (!rungsMatch) problems.push('The rungs are not the rungs of the plan.');

  const deadline = plan.rungs.find((rung) => rung.action === 'open')?.triggerMeta?.entryDeadlineMs;
  if (typeof deadline !== 'number' || !(now < deadline - HTF_AUTO_ARM_DEADLINE_MARGIN_MS)) {
    problems.push('The entry deadline is too near or has passed.');
  }
  for (const warning of input.armWarnings) problems.push(`Arm validation: ${warning}`);
  if (!input.fundingRead) problems.push('The funding did not read.');
  const coin = plan.rungs[0]?.coin.toUpperCase();
  if (input.positionCoins == null) problems.push('The live positions did not read.');
  else if (coin && input.positionCoins.includes(coin)) problems.push(`A ${coin} position is open: the ladder would manage a position it did not open.`);
  return problems;
}
