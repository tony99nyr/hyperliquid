import { describe, it, expect } from 'vitest';
import {
  LISTING_HOLD_MS, LISTING_MAX_CONCURRENT, LISTING_MIN_LEAD_MS, buildListingShortLadderPlan, decideListing, isStaleListingDraft,
  listingEntryMs, listingPlanNumbers, listingShortAlertMessage, listingShortSkipMessage, listingShortTitle, newListings,
  openListingLadders, parseKnownCoins, parseListingShortTitle, serialiseKnownCoins, LISTING_SPENT_GRACE_MS, listingClosedArmedOpener,
  listingSpentReason, listingSpentDisarmMessage, probeBatch,
} from '@/lib/ladder/listing-short-alert-business-logic';
import { validateLadderForArm, resolveArmRung } from '@/lib/ladder/ladder-arm-business-logic';
import { deriveSetupType } from '@/lib/skills/ladder-expectancy-business-logic';
import type { LadderRung, LadderWithRungs } from '@/lib/ladder/ladder-types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 20); // 00:00 UTC, a 4h boundary
const sig = { coin: 'NEWCOIN', firstFundingMs: T0 + 5 * HOUR, maxLeverage: 3 };
const ENTRY = T0 + 8 * HOUR + DAY;

const asLadder = (status: LadderWithRungs['status'], firstFundingMs = sig.firstFundingMs, title?: string): LadderWithRungs => {
  const plan = buildListingShortLadderPlan({ ...sig, firstFundingMs });
  const rungs = plan.rungs.map((p, i) => ({ id: `r${i}`, ladderId: 'l', seq: p.seq, coin: p.coin, side: p.side, action: p.action, triggerKind: p.triggerKind, triggerPx: p.triggerPx ?? null, triggerMeta: p.triggerMeta ?? null, sizeCoins: null, reduceFrac: null, riskUsd: p.riskUsd ?? null, stopFrac: p.stopFrac ?? null, leverage: p.leverage ?? null, stopPx: null, targetPx: null, status: 'pending', cloid: null }) as LadderRung);
  return { id: 'ladder-id-1234', title: title ?? plan.title, thesis: null, author: 'operator', mode: 'live', status, preconditionHash: null, ocoGroupId: null, leaderAddress: null, maxTotalNotionalUsd: 325, maxTotalLossUsd: 80, anchorPx: null, expiresAt: new Date(plan.expiresAtMs!).toISOString(), activeFrom: new Date(plan.activeFromMs!).toISOString(), armedAt: null, disarmedAt: null, disarmReason: null, archivedAt: null, expiryAlertAt: null, createdAt: '', updatedAt: '', rungs };
};

describe('listing-short timing and titles', () => {
  it('anchors at the next strictly later 4h boundary plus 24 h', () => {
    expect(listingEntryMs(T0 + 5 * HOUR)).toBe(ENTRY);
    expect(listingEntryMs(T0 + 4 * HOUR)).toBe(ENTRY); // on a boundary: the NEXT one
    expect(listingEntryMs(T0 + 4 * HOUR - 1)).toBe(T0 + 4 * HOUR + DAY);
  });
  it('round-trips its own title and refuses every other one', () => {
    const title = listingShortTitle('NEWCOIN', ENTRY);
    expect(title).toBe('NEWCOIN listing-short 2026-12-21 08:00 UTC (auto-draft, review and arm)');
    expect(parseListingShortTitle(title)).toEqual({ coin: 'NEWCOIN', entry: '2026-12-21 08:00' });
    expect(parseListingShortTitle(`${title} edited`)).toBeNull();
    expect(parseListingShortTitle('BTC htf-trend short 2026-11-13 (auto-draft, review and arm)')).toBeNull();
    expect(parseListingShortTitle('BTC tail-campaign short')).toBeNull();
  });
  it('gives its ladders their own expectancy family', () => {
    expect(deriveSetupType(asLadder('armed'))).toBe('listing-short');
  });
});

describe('listing-short plan', () => {
  const plan = buildListingShortLadderPlan(sig);
  it('is a LIVE operator draft with a timed open and a timed close', () => {
    expect(plan.mode).toBe('live'); expect(plan.author).toBe('operator');
    expect(plan.activeFromMs).toBe(ENTRY);
    expect(plan.expiresAtMs).toBeGreaterThan(ENTRY + LISTING_HOLD_MS);
    const [open, close] = plan.rungs;
    expect(open).toMatchObject({ action: 'open', side: 'short', riskUsd: 30, stopFrac: 0.12, leverage: 2 });
    expect(open.triggerMeta?.entryDeadlineMs).toBe(ENTRY + HOUR);
    expect(close).toMatchObject({ action: 'close', side: 'short' });
    expect(close.triggerMeta?.notBeforeMs).toBe(ENTRY + LISTING_HOLD_MS);
    expect(plan.thesis).not.toContain('—');
  });
  it('never asks for more leverage than the coin allows', () => {
    expect(buildListingShortLadderPlan({ ...sig, maxLeverage: 1 }).rungs[0].leverage).toBe(1);
    expect(buildListingShortLadderPlan({ ...sig, maxLeverage: undefined }).rungs[0].leverage).toBe(2);
  });
  it('holds the slipped stop inside the loss cap', () => {
    const n = listingPlanNumbers();
    expect(n.slippedLossUsd).toBeCloseTo(58, 5);
    expect(n.maxTotalLossUsd).toBeGreaterThan(n.slippedLossUsd);
    expect(n.maxTotalNotionalUsd).toBeGreaterThanOrEqual(250);
  });
  it('passes arm validation when drafted, and refuses on very high funding against the short', () => {
    const rungs = asLadder('draft').rungs.map((r) => resolveArmRung(r));
    const base = { title: plan.title, thesis: plan.thesis, expiresAtMs: plan.expiresAtMs ?? null, activeFromMs: plan.activeFromMs ?? null, caps: { maxTotalNotionalUsd: plan.maxTotalNotionalUsd ?? null, maxTotalLossUsd: plan.maxTotalLossUsd ?? null }, rungs, now: sig.firstFundingMs + HOUR, coinMaxLeverage: () => 3 };
    expect(validateLadderForArm({ ...base, fundingRateByCoin: { NEWCOIN: 0.0000125 } }).warnings).toEqual([]);
    expect(validateLadderForArm({ ...base, fundingRateByCoin: { NEWCOIN: -0.0002 } }).warnings).toEqual([]); // 175% APR against
    expect(validateLadderForArm({ ...base, fundingRateByCoin: { NEWCOIN: -0.002 } }).warnings.join(' ')).toMatch(/funding/i);
  });
  it('writes messages with the facts and no em dash', () => {
    const message = listingShortAlertMessage(sig, 'abcdefgh123456', 'https://example.test/');
    expect(message).toContain('NEWCOIN'); expect(message).toContain('abcdefgh'); expect(message).toContain('2026-12-21 08:00');
    expect(message).toContain('https://example.test/cockpit?tab=ladders'); expect(message).not.toContain('—');
    for (const reason of ['missed', 'unsupported-name'] as const) expect(listingShortSkipMessage('NEWCOIN', reason)).toContain('NOT drafted');
  });
});

describe('listing-short decisions', () => {
  const base = { coin: 'NEWCOIN', firstFundingMs: sig.firstFundingMs, now: sig.firstFundingMs + HOUR, openLadders: 0, alreadyDrafted: false };
  it('drafts a fresh listing', () => {
    expect(decideListing(base)).toEqual({ action: 'draft' });
    expect(decideListing({ ...base, now: ENTRY - LISTING_MIN_LEAD_MS })).toEqual({ action: 'draft' });
  });
  it('skips with a reason', () => {
    expect(decideListing({ ...base, alreadyDrafted: true })).toEqual({ action: 'skip', reason: 'already-drafted' });
    expect(decideListing({ ...base, now: ENTRY - LISTING_MIN_LEAD_MS + 1 })).toEqual({ action: 'skip', reason: 'missed' });
    expect(decideListing({ ...base, openLadders: LISTING_MAX_CONCURRENT })).toEqual({ action: 'skip', reason: 'cap' });
    expect(decideListing({ ...base, coin: 'kNEW' })).toEqual({ action: 'skip', reason: 'unsupported-name' });
  });
  it('marks a draft stale once its entry gate closes, and counts open ladders', () => {
    const draft = asLadder('draft');
    expect(isStaleListingDraft(draft, ENTRY + HOUR - 1)).toBe(false);
    expect(isStaleListingDraft(draft, ENTRY + HOUR)).toBe(true);
    expect(isStaleListingDraft({ ...draft, title: 'ordinary ladder' }, ENTRY + 2 * HOUR)).toBe(false);
    expect(isStaleListingDraft(asLadder('armed'), ENTRY + 2 * HOUR)).toBe(false);
    const book = [draft, asLadder('armed'), asLadder('draft', undefined, 'ordinary ladder')];
    expect(openListingLadders(book, ENTRY)).toBe(2);
    expect(openListingLadders(book, ENTRY + 2 * HOUR)).toBe(1); // the stale draft frees its slot
  });
});

describe('listing-short spent ladders', () => {
  const late = ENTRY + HOUR + LISTING_SPENT_GRACE_MS;
  const short = [{ coin: 'NEWCOIN', side: 'short' as const }];
  const armed = asLadder('armed');
  const entered = { ...armed, rungs: armed.rungs.map((r, i) => (i === 0 ? { ...r, status: 'fired' as const } : r)) };
  it('looks only at its own armed ladders, after the entry deadline plus the grace', () => {
    expect(listingClosedArmedOpener(armed, late - 1)).toBeNull();
    expect(listingClosedArmedOpener(armed, late)?.action).toBe('open');
    expect(listingClosedArmedOpener(asLadder('draft'), late)).toBeNull();
    expect(listingClosedArmedOpener({ ...armed, title: 'ordinary ladder' }, late)).toBeNull();
  });
  it('is spent when it never entered, or entered and is flat', () => {
    expect(listingSpentReason(armed, late, short, false)).toBe('never-entered');
    expect(listingSpentReason(armed, late - 1, [], false)).toBeNull();
    expect(listingSpentReason(armed, late, short, true)).toBeNull(); // a fire on record: may have entered, and a short is open
    expect(listingSpentReason(armed, late, [], true)).toBe('flat');
    expect(listingSpentReason(entered, late, short, true)).toBeNull();
    expect(listingSpentReason(entered, late, [{ coin: 'NEWCOIN', side: 'long' }], true)).toBe('flat');
    expect(listingSpentDisarmMessage(armed, 'flat')).toContain('ladder-i');
  });
  it('rotates the probe batch so no coin is starved', () => {
    const coins = ['A', 'B', 'C', 'D', 'E'];
    expect(probeBatch(['A', 'B'], 0)).toEqual(['A', 'B']);
    expect(probeBatch(coins, 0)).toEqual(['A', 'B', 'C']);
    expect(probeBatch(coins, 3 * 600_000)).toEqual(['D', 'E', 'A']);
    const seen = new Set(Array.from({ length: 5 }, (_, i) => probeBatch(coins, i * 600_000)).flat());
    expect(seen.size).toBe(5);
  });
});

describe('listing-short known-universe state', () => {
  it('round-trips and refuses garbage', () => {
    expect(parseKnownCoins(serialiseKnownCoins(['ETH', 'BTC', 'ETH']))).toEqual(['BTC', 'ETH']);
    for (const bad of [null, undefined, '', 'nope', '{}', '{"known":"BTC"}', '{"known":[1]}']) expect(parseKnownCoins(bad)).toBeNull();
  });
  it('lists live coins that are not known, in universe order', () => {
    const universe = [{ name: 'BTC' }, { name: 'ZED' }, { name: 'OLD', isDelisted: true }, { name: 'ABC' }];
    expect(newListings(universe, new Set(['BTC']))).toEqual(['ZED', 'ABC']);
  });
});
