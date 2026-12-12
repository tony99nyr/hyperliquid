import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LadderWithRungs } from '@/lib/ladder/ladder-types';

const mocks = vi.hoisted(() => ({
  listLaddersWithRungs: vi.fn(), archiveLadder: vi.fn(), createLadder: vi.fn(), disarmLadder: vi.fn(), fetchClearinghouseState: vi.fn(), getHlAccountAddress: vi.fn(), fetchPerpMeta: vi.fn(), fetchFirstFundingTime: vi.fn(),
  sendDiscord: vi.fn(), isDiscordConfigured: vi.fn(), validateEnv: vi.fn(), from: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: () => ({ from: mocks.from }) }));
vi.mock('@/lib/hyperliquid/hyperliquid-info-service', () => ({ fetchPerpMeta: (...a: unknown[]) => mocks.fetchPerpMeta(...a), fetchClearinghouseState: (...a: unknown[]) => mocks.fetchClearinghouseState(...a) }));
vi.mock('@/lib/auto-exit/auto-exit-config', () => ({ getHlAccountAddress: (...a: unknown[]) => mocks.getHlAccountAddress(...a) }));
vi.mock('@/lib/hyperliquid/candle-service', () => ({ fetchFirstFundingTime: (...a: unknown[]) => mocks.fetchFirstFundingTime(...a) }));
vi.mock('@/lib/infrastructure/notify/discord-notify', () => ({ sendDiscord: (...a: unknown[]) => mocks.sendDiscord(...a), isDiscordConfigured: (...a: unknown[]) => mocks.isDiscordConfigured(...a) }));
vi.mock('@/lib/env/env', () => ({ validateEnv: (...a: unknown[]) => mocks.validateEnv(...a) }));
vi.mock('@/lib/ladder/ladder-service', () => ({ archiveLadder: (...a: unknown[]) => mocks.archiveLadder(...a), createLadder: (...a: unknown[]) => mocks.createLadder(...a), disarmLadder: (...a: unknown[]) => mocks.disarmLadder(...a), listLaddersWithRungs: (...a: unknown[]) => mocks.listLaddersWithRungs(...a) }));

import { runListingShortAlertCycle } from '@/lib/ladder/listing-short-alert-service';
import { buildListingShortLadderPlan, listingEntryMs, listingShortTitle, serialiseKnownCoins } from '@/lib/ladder/listing-short-alert-business-logic';

const HOUR = 3_600_000;
const FIRST = Date.UTC(2026, 11, 20, 5);
const NOW = FIRST + HOUR;
const ENTRY = listingEntryMs(FIRST);
const TITLE = listingShortTitle('NEWCOIN', ENTRY);

const asLadder = (id: string, status: LadderWithRungs['status'], coin = 'NEWCOIN', firstFundingMs = FIRST): LadderWithRungs => {
  const plan = buildListingShortLadderPlan({ coin, firstFundingMs });
  return { id, title: plan.title, status, rungs: plan.rungs.map((p, i) => ({ ...p, id: `${id}-${i}`, ladderId: id, status: 'pending' })) } as unknown as LadderWithRungs;
};

let stateDetail: string | null | undefined; // undefined = no row
let stateReadError: { message: string } | null;
let stateWriteError: { message: string } | null;
let stateWrites: string[];
let titleIds: string[][]; // one answer per dedupe read, earliest created first
let stateWriteOpts: Array<{ ignoreDuplicates?: boolean }>;
let fireRows: Array<{ rung_id: string }>;
let fireError: { message: string } | null;
let positionReads: Array<{ positionsListed?: boolean; stale: boolean; error: string | null; positions: Array<{ coin: string; side: 'long' | 'short' }> }>;
let byStatus: Record<string, LadderWithRungs[]>;

beforeEach(() => {
  vi.clearAllMocks();
  stateDetail = serialiseKnownCoins(['BTC', 'ETH']); stateReadError = null; stateWriteError = null; stateWrites = []; stateWriteOpts = []; titleIds = []; fireRows = []; fireError = null; positionReads = []; byStatus = { draft: [], armed: [] };
  mocks.listLaddersWithRungs.mockImplementation(async (status: string) => byStatus[status] ?? []);
  mocks.fetchPerpMeta.mockResolvedValue([{ name: 'BTC', szDecimals: 5 }, { name: 'ETH', szDecimals: 4 }, { name: 'NEWCOIN', szDecimals: 0, maxLeverage: 3 }]);
  mocks.fetchFirstFundingTime.mockResolvedValue(FIRST);
  mocks.sendDiscord.mockResolvedValue(true); mocks.isDiscordConfigured.mockReturnValue(true);
  mocks.validateEnv.mockReturnValue({ COCKPIT_BASE_URL: 'https://example.test' });
  mocks.createLadder.mockResolvedValue('created-ladder-123'); mocks.archiveLadder.mockResolvedValue(true); mocks.disarmLadder.mockResolvedValue(true);
  mocks.getHlAccountAddress.mockReturnValue('0xabc');
  mocks.fetchClearinghouseState.mockImplementation(async () => positionReads.shift() ?? { positionsListed: true, stale: false, error: null, positions: [] });
  mocks.from.mockImplementation((table: string) => {
    if (table === 'scout_heartbeat') {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stateDetail === undefined ? null : { detail: stateDetail }, error: stateReadError }) }) }),
        upsert: async (row: { detail: string }, opts: { ignoreDuplicates?: boolean }) => { if (!stateWriteError) { stateWrites.push(row.detail); stateWriteOpts.push(opts); } return { error: stateWriteError }; },
      };
    }
    if (table === 'ladder_fires') return { select: () => ({ in: async () => ({ data: fireRows, error: fireError }) }) };
    return { select: () => ({ eq: async () => ({ data: (titleIds.shift() ?? []).map((id, i) => ({ id, created_at: new Date(NOW + i * 1000).toISOString() })), error: null }) }) };
  });
});

describe('runListingShortAlertCycle', () => {
  it('stores the universe on the first run and drafts nothing', async () => {
    stateDetail = undefined;
    const result = await runListingShortAlertCycle(NOW);
    expect(result.seeded).toBe(true);
    expect(JSON.parse(stateWrites[0]).known).toEqual(['BTC', 'ETH', 'NEWCOIN']); expect(stateWriteOpts[0].ignoreDuplicates).toBe(true);
    expect(mocks.createLadder).not.toHaveBeenCalled(); expect(mocks.fetchFirstFundingTime).not.toHaveBeenCalled();
  });

  it('refuses to re-seed over a state row that does not parse', async () => {
    stateDetail = 'garbage';
    await expect(runListingShortAlertCycle(NOW)).rejects.toThrow(/unreadable/);
    expect(stateWrites).toHaveLength(0); expect(mocks.createLadder).not.toHaveBeenCalled();
  });

  it('does nothing when no coin is new', async () => {
    stateDetail = serialiseKnownCoins(['BTC', 'ETH', 'NEWCOIN']);
    const result = await runListingShortAlertCycle(NOW);
    expect(result.newCoins).toEqual([]); expect(mocks.fetchFirstFundingTime).not.toHaveBeenCalled(); expect(stateWrites).toHaveLength(0);
  });

  it('drafts one LIVE ladder for a new perp, pings, and marks the coin as handled', async () => {
    titleIds = [[], ['created-ladder-123']];
    const result = await runListingShortAlertCycle(NOW);
    expect(result.drafted).toEqual([{ coin: 'NEWCOIN', ladderId: 'created-ladder-123' }]);
    const plan = mocks.createLadder.mock.calls[0][0];
    expect(plan).toMatchObject({ title: TITLE, mode: 'live', author: 'operator', activeFromMs: ENTRY });
    expect(mocks.sendDiscord).toHaveBeenCalledTimes(1); expect(mocks.sendDiscord.mock.calls[0][0]).toContain('NEWCOIN');
    expect(JSON.parse(stateWrites[0]).known).toContain('NEWCOIN');
  });

  it('waits for a perp with no funding row yet, and does not mark it as handled', async () => {
    mocks.fetchFirstFundingTime.mockResolvedValue(null);
    const result = await runListingShortAlertCycle(NOW);
    expect(result.waiting).toEqual(['NEWCOIN']); expect(mocks.createLadder).not.toHaveBeenCalled(); expect(stateWrites).toHaveLength(0);
  });

  it('drafts nothing on a failed funding read, and looks again next cycle', async () => {
    mocks.fetchFirstFundingTime.mockRejectedValue(new Error('429'));
    const result = await runListingShortAlertCycle(NOW);
    expect(result.errors.join(' ')).toContain('429'); expect(mocks.createLadder).not.toHaveBeenCalled(); expect(stateWrites).toHaveLength(0);
  });

  it('does not draft twice when an earlier cycle made the draft: it sends the ping again and marks the coin as handled', async () => {
    titleIds = [['earlier-ladder']];
    const result = await runListingShortAlertCycle(NOW);
    expect(result.notDrafted).toEqual([{ coin: 'NEWCOIN', reason: 'already-drafted' }]);
    expect(mocks.createLadder).not.toHaveBeenCalled();
    expect(mocks.sendDiscord).toHaveBeenCalledTimes(1); expect(mocks.sendDiscord.mock.calls[0][0]).toContain('earlier-');
    expect(JSON.parse(stateWrites[0]).known).toContain('NEWCOIN');
  });

  it('sends no late arm ping for an existing draft past the arm cutoff, and marks the coin as handled', async () => {
    titleIds = [['earlier-ladder']];
    const result = await runListingShortAlertCycle(ENTRY);
    expect(result.notDrafted[0].reason).toBe('already-drafted'); expect(mocks.sendDiscord).not.toHaveBeenCalled();
    expect(JSON.parse(stateWrites[0]).known).toContain('NEWCOIN');
  });

  it('keeps only the EARLIEST draft when an overlapping cycle made one first, whatever the ids sort to', async () => {
    titleIds = [[], ['zz-earlier-ladder', 'created-ladder-123']];
    const result = await runListingShortAlertCycle(NOW);
    expect(mocks.archiveLadder).toHaveBeenCalledWith('created-ladder-123');
    expect(result.drafted).toEqual([]); expect(mocks.sendDiscord).not.toHaveBeenCalled(); expect(stateWrites).toHaveLength(0);
  });

  it('keeps its draft when it is the earliest of two', async () => {
    titleIds = [[], ['created-ladder-123', 'a-later-ladder']];
    const result = await runListingShortAlertCycle(NOW);
    expect(mocks.archiveLadder).not.toHaveBeenCalled(); expect(result.drafted).toHaveLength(1);
  });

  it('leaves the coin unhandled when the draft ping fails, so the next cycle sends it again', async () => {
    titleIds = [[], ['created-ladder-123']]; mocks.sendDiscord.mockResolvedValue(false);
    const result = await runListingShortAlertCycle(NOW);
    expect(result.drafted).toHaveLength(1); expect(result.errors.join(' ')).toContain('Discord ping FAILED'); expect(stateWrites).toHaveLength(0);
  });

  it('records a listing it saw too late, with one ping', async () => {
    const result = await runListingShortAlertCycle(ENTRY);
    expect(result.notDrafted).toEqual([{ coin: 'NEWCOIN', reason: 'missed' }]);
    expect(mocks.createLadder).not.toHaveBeenCalled(); expect(mocks.sendDiscord).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stateWrites[0]).known).toContain('NEWCOIN');
  });

  it('does not ping for an old coin that only now reads as new', async () => {
    const result = await runListingShortAlertCycle(ENTRY + 30 * 24 * HOUR);
    expect(result.notDrafted[0].reason).toBe('missed'); expect(mocks.sendDiscord).not.toHaveBeenCalled();
  });

  it('holds the concurrency cap, and decides the coin again while a slot can still free', async () => {
    byStatus.armed = [asLadder('a1', 'armed', 'AAA'), asLadder('a2', 'armed', 'BBB')];
    const result = await runListingShortAlertCycle(NOW);
    expect(result.waiting).toEqual(['NEWCOIN']); expect(mocks.createLadder).not.toHaveBeenCalled();
    expect(stateWrites).toHaveLength(0); expect(mocks.sendDiscord).not.toHaveBeenCalled();
  });

  it('disarms a spent armed ladder with the flag off, and drafts nothing', async () => {
    byStatus.armed = [asLadder('spent-1', 'armed', 'AAA', FIRST - 3 * 24 * HOUR)];
    const result = await runListingShortAlertCycle(NOW, { draft: false });
    expect(mocks.disarmLadder).toHaveBeenCalledWith('spent-1', 'listing-short-spent'); expect(result.disarmedSpent).toEqual(['spent-1']);
    expect(result.skipped).toBe('drafting-off'); expect(mocks.fetchPerpMeta).not.toHaveBeenCalled(); expect(mocks.createLadder).not.toHaveBeenCalled();
  });

  it('keeps an entered ladder that still holds its short, and disarms it once two reads are flat', async () => {
    byStatus.armed = [asLadder('held-1', 'armed', 'AAA', FIRST - 3 * 24 * HOUR)]; fireRows = [{ rung_id: 'held-1-0' }];
    const held = { positionsListed: true, stale: false, error: null, positions: [{ coin: 'AAA', side: 'short' as const }] };
    const flat = { ...held, positions: [] };
    positionReads = [held];
    expect((await runListingShortAlertCycle(NOW, { draft: false })).disarmedSpent).toEqual([]);
    positionReads = [flat, held];
    const unsure = await runListingShortAlertCycle(NOW, { draft: false });
    expect(unsure.disarmedSpent).toEqual([]); expect(unsure.errors.join(' ')).toContain('did not confirm a flat');
    positionReads = [flat, flat];
    expect((await runListingShortAlertCycle(NOW, { draft: false })).disarmedSpent).toEqual(['held-1']);
  });

  it.each([
    ['the fire read fails', () => { fireError = { message: 'db down' }; }],
    ['the account has no positions array', () => { positionReads = [{ stale: false, error: null, positions: [] }]; }],
    ['the account read is stale', () => { positionReads = [{ positionsListed: true, stale: true, error: null, positions: [] }]; }],
  ])('disarms nothing when %s', async (_name, arrange) => {
    byStatus.armed = [asLadder('spent-1', 'armed', 'AAA', FIRST - 3 * 24 * HOUR)]; arrange();
    const result = await runListingShortAlertCycle(NOW, { draft: false });
    expect(mocks.disarmLadder).not.toHaveBeenCalled(); expect(result.errors.join(' ')).toContain('no armed ladder disarmed');
  });

  it('frees the slot of a ladder it just disarmed', async () => {
    byStatus.armed = [asLadder('spent-1', 'armed', 'AAA', FIRST - 3 * 24 * HOUR), asLadder('a2', 'armed', 'BBB')];
    titleIds = [[], ['created-ladder-123']];
    const result = await runListingShortAlertCycle(NOW);
    expect(result.disarmedSpent).toEqual(['spent-1']); expect(result.drafted).toHaveLength(1);
  });

  it('archives a draft whose entry gate closed, and frees its slot', async () => {
    const old = FIRST - 10 * 24 * HOUR;
    byStatus.draft = [asLadder('stale-draft', 'draft', 'AAA', old)]; byStatus.armed = [asLadder('a1', 'armed', 'BBB')];
    titleIds = [[], ['created-ladder-123']];
    const result = await runListingShortAlertCycle(NOW);
    expect(mocks.archiveLadder).toHaveBeenCalledWith('stale-draft'); expect(result.archivedStale).toEqual(['stale-draft']);
    expect(result.drafted).toHaveLength(1);
  });

  it('reports a failed state write', async () => {
    titleIds = [[], ['created-ladder-123']]; stateWriteError = { message: 'db down' };
    const result = await runListingShortAlertCycle(NOW);
    expect(result.drafted).toHaveLength(1); expect(result.errors.join(' ')).toContain('db down');
  });
});
