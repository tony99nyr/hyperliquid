import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getLadderWithRungs: vi.fn(), armLadder: vi.fn(), fetchClearinghouseState: vi.fn(), fetchMetaAndAssetCtxs: vi.fn(),
  getHlAccountAddress: vi.fn(), titleRows: vi.fn(), isLadderLiveEnabled: vi.fn(), htfAutoArmProblems: vi.fn(), writeAnalysisLog: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ is: () => mocks.titleRows() }) }) }) }) }));
vi.mock('@/lib/ladder/ladder-service', () => ({ getLadderWithRungs: (...a: unknown[]) => mocks.getLadderWithRungs(...a), armLadder: (...a: unknown[]) => mocks.armLadder(...a) }));
vi.mock('@/lib/hyperliquid/hyperliquid-info-service', () => ({ fetchClearinghouseState: (...a: unknown[]) => mocks.fetchClearinghouseState(...a), fetchMetaAndAssetCtxs: (...a: unknown[]) => mocks.fetchMetaAndAssetCtxs(...a) }));
vi.mock('@/lib/auto-exit/auto-exit-config', () => ({ getHlAccountAddress: () => mocks.getHlAccountAddress() }));
vi.mock('@/lib/env/env', () => ({ validateEnv: () => ({ HL_NETWORK: 'mainnet' }) }));
vi.mock('@/lib/ladder/ladder-flags', () => ({ isLadderLiveEnabled: () => mocks.isLadderLiveEnabled() }));
vi.mock('@/lib/cockpit/session-service', () => ({ getActiveSession: async () => ({ id: 's1' }) }));
vi.mock('@/lib/cockpit/analysis-log-service', () => ({ writeAnalysisLog: (...a: unknown[]) => mocks.writeAnalysisLog(...a) }));
vi.mock('@/lib/ladder/htf-trend-auto-arm-business-logic', () => ({ htfAutoArmProblems: (...a: unknown[]) => mocks.htfAutoArmProblems(...a) }));

import { autoArmHtfDraft } from '@/lib/ladder/htf-trend-auto-arm-service';
import { buildHtfTrendLadderPlan } from '@/lib/ladder/htf-trend-alert-business-logic';

const DAY = Date.UTC(2026, 11, 16);
const NOW = DAY + 10 * 60_000;
const plan = buildHtfTrendLadderPlan({ coin: 'BTC', side: 'short', signalCloseMs: DAY, closePx: 90, channelPx: 100, stopFrac: 0.06, exitPx: 105 });
const ladder = {
  id: 'ladder-1', title: plan.title, thesis: plan.thesis, author: 'operator', mode: 'live', status: 'draft', archivedAt: null, activeFrom: null,
  maxTotalNotionalUsd: plan.maxTotalNotionalUsd, maxTotalLossUsd: plan.maxTotalLossUsd, expiresAt: new Date(plan.expiresAtMs as number).toISOString(),
  updatedAt: 'u1',
  rungs: plan.rungs.map((rung, index) => ({ id: `r${index}`, ladderId: 'ladder-1', sizeCoins: null, reduceFrac: null, stopPx: null, targetPx: null, status: 'pending', cloid: null, triggerPx: null, riskUsd: null, stopFrac: null, leverage: null, ...rung })),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLadderWithRungs.mockResolvedValue(ladder);
  mocks.fetchMetaAndAssetCtxs.mockResolvedValue({ BTC: { fundingHourly: 0.00001 } });
  mocks.getHlAccountAddress.mockReturnValue('0xabc');
  mocks.fetchClearinghouseState.mockResolvedValue({ stale: false, error: null, positionsListed: true, positions: [{ coin: 'ETH', side: 'long', leverage: 2 }] });
  mocks.isLadderLiveEnabled.mockReturnValue(true);
  mocks.htfAutoArmProblems.mockReturnValue([]);
  mocks.writeAnalysisLog.mockResolvedValue(undefined);
  mocks.armLadder.mockResolvedValue(true);
  mocks.titleRows.mockResolvedValue({ data: [{ id: 'ladder-1' }], error: null });
});

describe('autoArmHtfDraft', () => {
  it('arms the ladder it read, pinned to the row version, when no check fails', async () => {
    const out = await autoArmHtfDraft('ladder-1', plan, NOW);
    expect(out).toEqual({ armed: true, problems: [] });
    const [id, args] = mocks.armLadder.mock.calls[0];
    expect(id).toBe('ladder-1');
    expect(args).toMatchObject({ expectedUpdatedAt: 'u1', expiresAtMs: plan.expiresAtMs, cloidByRungId: { r0: 'ladder-1:r0', r1: 'ladder-1:r1' } });
    expect(typeof args.preconditionHash).toBe('string');
    expect(mocks.htfAutoArmProblems.mock.calls[0][0]).toMatchObject({ liveEnabled: true, fundingRead: true, positionCoins: ['ETH'], armWarnings: [], sameTitleCount: 1 });
  });

  it('arms nothing when a check fails', async () => {
    mocks.htfAutoArmProblems.mockReturnValue(['The funding did not read.']);
    expect(await autoArmHtfDraft('ladder-1', plan, NOW)).toEqual({ armed: false, problems: ['The funding did not read.'] });
    expect(mocks.armLadder).not.toHaveBeenCalled();
  });

  it('passes unreadable inputs to the checks as unreadable', async () => {
    mocks.getLadderWithRungs.mockRejectedValue(new Error('db'));
    mocks.fetchMetaAndAssetCtxs.mockRejectedValue(new Error('429'));
    mocks.fetchClearinghouseState.mockResolvedValue({ stale: false, error: null, positions: [] }); // no positionsListed
    mocks.titleRows.mockResolvedValue({ data: null, error: { message: 'db' } });
    mocks.htfAutoArmProblems.mockReturnValue(['x']);
    await autoArmHtfDraft('ladder-1', plan, NOW);
    expect(mocks.htfAutoArmProblems.mock.calls[0][0]).toMatchObject({ ladder: null, fundingRead: false, positionCoins: null, sameTitleCount: null });
    expect(mocks.armLadder).not.toHaveBeenCalled();
  });

  it('never arms with unread positions or ladder, even if the checks returned nothing', async () => {
    mocks.fetchClearinghouseState.mockResolvedValue({ stale: true, error: null, positionsListed: true, positions: [] });
    expect((await autoArmHtfDraft('ladder-1', plan, NOW)).armed).toBe(false);
    expect(mocks.armLadder).not.toHaveBeenCalled();
  });

  it('reports a lost race and a throw without arming twice', async () => {
    mocks.armLadder.mockResolvedValue(false);
    expect(await autoArmHtfDraft('ladder-1', plan, NOW)).toEqual({ armed: false, problems: ['The ladder changed since the checks read it.'] });
    mocks.armLadder.mockRejectedValue(new Error('db down'));
    const out = await autoArmHtfDraft('ladder-1', plan, NOW);
    expect(out.armed).toBe(false);
    expect(out.problems[0]).toMatch(/The auto-arm failed \(db down\)\. Read the ladder's status\./);
    // The status write can succeed before the throw: then the ladder is reported as armed.
    mocks.getLadderWithRungs.mockResolvedValueOnce(ladder).mockResolvedValue({ ...ladder, status: 'armed' });
    const armed = await autoArmHtfDraft('ladder-1', plan, NOW);
    expect(armed.armed).toBe(true);
    expect(armed.problems[0]).toMatch(/The ladder IS armed/);
  });
});
