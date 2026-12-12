import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LadderWithRungs } from '@/lib/ladder/ladder-types';

const mocks = vi.hoisted(() => ({
  listLaddersWithRungs: vi.fn(), archiveLadder: vi.fn(), createLadder: vi.fn(), fetchPerpMeta: vi.fn(), fetchFirstFundingTime: vi.fn(),
  sendDiscord: vi.fn(), isDiscordConfigured: vi.fn(), validateEnv: vi.fn(), from: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: () => ({ from: mocks.from }) }));
vi.mock('@/lib/hyperliquid/hyperliquid-info-service', () => ({ fetchPerpMeta: (...a: unknown[]) => mocks.fetchPerpMeta(...a) }));
vi.mock('@/lib/hyperliquid/candle-service', () => ({ fetchFirstFundingTime: (...a: unknown[]) => mocks.fetchFirstFundingTime(...a) }));
vi.mock('@/lib/infrastructure/notify/discord-notify', () => ({ sendDiscord: (...a: unknown[]) => mocks.sendDiscord(...a), isDiscordConfigured: (...a: unknown[]) => mocks.isDiscordConfigured(...a) }));
vi.mock('@/lib/env/env', () => ({ validateEnv: (...a: unknown[]) => mocks.validateEnv(...a) }));
vi.mock('@/lib/ladder/ladder-service', () => ({ archiveLadder: (...a: unknown[]) => mocks.archiveLadder(...a), createLadder: (...a: unknown[]) => mocks.createLadder(...a), listLaddersWithRungs: (...a: unknown[]) => mocks.listLaddersWithRungs(...a) }));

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
let titleIds: string[][]; // one answer per dedupe read
let byStatus: Record<string, LadderWithRungs[]>;

beforeEach(() => {
  vi.clearAllMocks();
  stateDetail = serialiseKnownCoins(['BTC', 'ETH']); stateReadError = null; stateWriteError = null; stateWrites = []; titleIds = []; byStatus = { draft: [], armed: [] };
  mocks.listLaddersWithRungs.mockImplementation(async (status: string) => byStatus[status] ?? []);
  mocks.fetchPerpMeta.mockResolvedValue([{ name: 'BTC', szDecimals: 5 }, { name: 'ETH', szDecimals: 4 }, { name: 'NEWCOIN', szDecimals: 0, maxLeverage: 3 }]);
  mocks.fetchFirstFundingTime.mockResolvedValue(FIRST);
  mocks.sendDiscord.mockResolvedValue(true); mocks.isDiscordConfigured.mockReturnValue(true);
  mocks.validateEnv.mockReturnValue({ COCKPIT_BASE_URL: 'https://example.test' });
  mocks.createLadder.mockResolvedValue('created-ladder-123'); mocks.archiveLadder.mockResolvedValue(true);
  mocks.from.mockImplementation((table: string) => {
    if (table === 'scout_heartbeat') {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stateDetail === undefined ? null : { detail: stateDetail }, error: stateReadError }) }) }),
        upsert: async (row: { detail: string }) => { if (!stateWriteError) stateWrites.push(row.detail); return { error: stateWriteError }; },
      };
    }
    return { select: () => ({ eq: async () => ({ data: (titleIds.shift() ?? []).map((id) => ({ id })), error: null }) }) };
  });
});

describe('runListingShortAlertCycle', () => {
  it('stores the universe on the first run and drafts nothing', async () => {
    stateDetail = undefined;
    const result = await runListingShortAlertCycle(NOW);
    expect(result.seeded).toBe(true);
    expect(JSON.parse(stateWrites[0]).known).toEqual(['BTC', 'ETH', 'NEWCOIN']);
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

  it('does not draft twice when the state write failed after an earlier draft', async () => {
    titleIds = [['earlier-ladder']];
    const result = await runListingShortAlertCycle(NOW);
    expect(result.notDrafted).toEqual([{ coin: 'NEWCOIN', reason: 'already-drafted' }]);
    expect(mocks.createLadder).not.toHaveBeenCalled(); expect(mocks.sendDiscord).not.toHaveBeenCalled();
  });

  it('archives its own draft when an overlapping cycle made the same one first', async () => {
    titleIds = [[], ['a-first-ladder', 'created-ladder-123']];
    const result = await runListingShortAlertCycle(NOW);
    expect(mocks.archiveLadder).toHaveBeenCalledWith('created-ladder-123');
    expect(result.drafted).toEqual([]); expect(mocks.sendDiscord).not.toHaveBeenCalled();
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

  it('holds the concurrency cap', async () => {
    byStatus.armed = [asLadder('a1', 'armed', 'AAA'), asLadder('a2', 'armed', 'BBB')];
    const result = await runListingShortAlertCycle(NOW);
    expect(result.notDrafted).toEqual([{ coin: 'NEWCOIN', reason: 'cap' }]); expect(mocks.createLadder).not.toHaveBeenCalled();
  });

  it('archives a draft whose entry gate closed, and frees its slot', async () => {
    const old = FIRST - 10 * 24 * HOUR;
    byStatus.draft = [asLadder('stale-draft', 'draft', 'AAA', old)]; byStatus.armed = [asLadder('a1', 'armed', 'BBB')];
    titleIds = [[], ['created-ladder-123']];
    const result = await runListingShortAlertCycle(NOW);
    expect(mocks.archiveLadder).toHaveBeenCalledWith('stale-draft'); expect(result.archivedStale).toEqual(['stale-draft']);
    expect(result.drafted).toHaveLength(1);
  });

  it('reports a failed Discord ping and a failed state write', async () => {
    titleIds = [[], ['created-ladder-123']]; mocks.sendDiscord.mockResolvedValue(false); stateWriteError = { message: 'db down' };
    const result = await runListingShortAlertCycle(NOW);
    expect(result.drafted).toHaveLength(1);
    expect(result.errors.join(' ')).toContain('Discord ping FAILED'); expect(result.errors.join(' ')).toContain('db down');
  });
});
