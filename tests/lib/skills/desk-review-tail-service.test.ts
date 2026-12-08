import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchCandles: vi.fn(), outcomeFires: vi.fn(), computeLiveEquity: vi.fn(), findAllStops: vi.fn(), listLedgerRows: vi.fn(),
}));
vi.mock('@/lib/hyperliquid/candle-service', () => ({ fetchCandles: mocks.fetchCandles }));
vi.mock('@/lib/ladder/ladder-outcome-service', () => ({ outcomeFires: mocks.outcomeFires }));
vi.mock('@/lib/risk/circuit-breaker-service', () => ({ computeLiveEquity: mocks.computeLiveEquity }));
vi.mock('@/lib/trading/stop-order-service', () => ({ findAllStops: mocks.findAllStops }));
vi.mock('@/lib/skills/decision-ledger-service', () => ({ listLedgerRows: mocks.listLedgerRows }));
vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: vi.fn() }));
vi.mock('@/lib/skills/economic-events', () => ({
  ECONOMIC_EVENTS: [
    { name: 'FOMC (Dec)', atIso: '2026-12-09T19:00:00Z', straddleCoin: 'BTC' },
    { name: 'CPI (Nov data)', atIso: '2026-12-10T13:30:00Z', straddleCoin: 'BTC' },
  ],
}));

import { tailLaneSection, type TailLadderInput } from '@/lib/skills/desk-review-tail-service';
import type { HlPosition } from '@/lib/hyperliquid/hyperliquid-info-service';

const print = Date.parse('2026-12-09T19:00:00Z');
const QUARTER = 15 * 60_000;
const now = print + 2 * 3_600_000;
const mids = { BTC: 49_000, ETH: 1500, SOL: 60 };
const ladder: TailLadderInput = { id: 'abcdef1234', title: 'BTC tail-campaign short: FOMC', status: 'armed', mode: 'live', rungs: [{ id: 'r1', action: 'open', status: 'pending' }] };
const position = { coin: 'BTC', side: 'short', size: 0.02, entryPx: 49_500, unrealizedPnl: 10, unrealizedPnlValid: true } as unknown as HlPosition;
const run = (over: Partial<Parameters<typeof tailLaneSection>[0]> = {}) => tailLaneSection({ ladders: [], positions: [], positionsUnavailable: false, mids, now, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listLedgerRows.mockResolvedValue([]);
  mocks.computeLiveEquity.mockResolvedValue(1000);
  mocks.outcomeFires.mockResolvedValue([]);
  mocks.findAllStops.mockResolvedValue({ stops: {}, unreadableCoins: [] });
  mocks.fetchCandles.mockImplementation(async (coin: string) => ({ candles: [{ timestamp: print - QUARTER, close: coin === 'BTC' ? 50_000 : coin === 'ETH' ? 1500 : 60 }] }));
});

describe('tailLaneSection', () => {
  it('reports the ledger, the caps, no ladders, and the move since the print', async () => {
    const out = (await run()).join('\n');
    expect(out).toContain('0 of 30 attempts');
    expect(out).toContain('loss $50.00');
    expect(out).toContain('none armed or drafted');
    // BTC fell 2% from the 15m close at the print; CPI is 16.5h away, so it is blocked.
    expect(out).toContain('BTC since FOMC (Dec) (2h ago): -2.00% from 50000');
    expect(out).toContain('BLOCKED');
    expect(out).toContain('ETH since FOMC (Dec) (2h ago): +0.00% from 1500, under 1%');
    expect(mocks.fetchCandles).toHaveBeenCalledWith('BTC', '15m', print - QUARTER, print);
  });
  it('prints UNAVAILABLE for each read that fails, never an empty lane', async () => {
    mocks.listLedgerRows.mockRejectedValue(new Error('db'));
    mocks.computeLiveEquity.mockRejectedValue(new Error('hl'));
    mocks.fetchCandles.mockResolvedValue({ candles: [], stale: true });
    const out = (await run({ ladders: null })).join('\n');
    expect(out).toContain('Ledger: UNAVAILABLE');
    expect(out).toContain('live equity UNAVAILABLE');
    expect(out).toContain('Tail ladders: UNAVAILABLE');
    expect(out).toContain('BTC since FOMC (Dec) (2h ago): UNAVAILABLE');
    expect(out).not.toContain('none armed');
  });
  it('does not take a candle at another time for the reference', async () => {
    mocks.fetchCandles.mockResolvedValue({ candles: [{ timestamp: print - 2 * QUARTER, close: 50_000 }] });
    expect((await run()).join('\n')).toContain('BTC since FOMC (Dec) (2h ago): UNAVAILABLE');
  });
  it('prints UNAVAILABLE when the fires do not read', async () => {
    mocks.outcomeFires.mockRejectedValue(new Error('db'));
    expect((await run({ ladders: [ladder] })).join('\n')).toContain('Tail ladders: UNAVAILABLE');
  });
  it('says so when positions are unavailable', async () => {
    expect((await run({ ladders: [ladder], positionsUnavailable: true })).join('\n')).toContain('1 armed or drafted, but positions are UNAVAILABLE');
  });
  it('shows an open campaign from a filled fire, with the cap of its start equity', async () => {
    mocks.outcomeFires.mockResolvedValue([{ ladderId: ladder.id, rungId: 'r1', status: 'filled', detail: JSON.stringify({ campaignStartEquityUsd: 900, stopPx: 50_500 }), firedAt: print }]);
    mocks.findAllStops.mockResolvedValue({ stops: {}, unreadableCoins: ['BTC'] });
    const out = (await run({ ladders: [ladder], positions: [position] })).join('\n');
    expect(out).toContain('campaign OPEN');
    expect(out).toContain('result at the stop UNAVAILABLE');
    expect(out).toContain('campaign loss cap $45.00');
  });
  it('lists a tail-coin position with no tail ladder', async () => {
    expect((await run({ positions: [position] })).join('\n')).toContain('BTC short position is live and no listed tail ladder opened it');
  });
});
