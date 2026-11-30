/**
 * Pins the insights modal stop section when the resting stops cannot be verified:
 * it offers a cancel beside the retry, and a cancel reads the stop again instead of
 * assuming that no stop rests.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PositionInsightsModal from '@/app/cockpit/components/PositionInsightsModal';
import type { PnlSnapshot, PositionRow } from '@/hooks/realtime-row-mappers';

vi.mock('@/hooks/useCandles', () => ({ useCandles: () => ({ candles: [], loading: false, stale: false, error: null }) }));
vi.mock('@/app/cockpit/components/left-rail/PositionHistoryChart', () => ({ default: () => null }));

const pos: PositionRow = { id: 'ETH', sessionId: 's', coin: 'ETH', side: 'long', sz: 2.5, avgEntryPx: 1742, realizedPnlUsd: 0, feesPaidUsd: 0, leverage: 10, updatedAt: 0 };
const pnl: PnlSnapshot = { id: 'ETH', sessionId: 's', coin: 'ETH', realizedPnlUsd: 0, unrealizedPnlUsd: 20, feesPaidUsd: 0, markPx: 1750, createdAt: 0 };

let stopReads: Array<{ status: number; body: unknown }>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
  if (url.startsWith('/api/cockpit/position-stop') && init?.method === 'POST') return reply(200, { ok: true, action: 'cancel', pushed: true, oid: 90, remaining: 1 });
  if (url.startsWith('/api/cockpit/position-stop')) { const r = stopReads.shift() ?? { status: 502, body: { ok: false } }; return reply(r.status, r.body); }
  if (url.startsWith('/api/cockpit/position-tp')) return reply(200, { ok: true, tp: null });
  return reply(200, { ok: true });
});

beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockClear(); });
afterEach(() => { vi.unstubAllGlobals(); });

const open = () => render(<PositionInsightsModal pos={pos} pnl={pnl} regime="neutral" mode="live" nowMs={0}
  onReduce={() => {}} onClose={() => {}} onAdjust={() => {}} onDismiss={() => {}} />);

describe('insights modal: unverified stops', () => {
  it('offers a cancel of the unreadable row beside the retry, and reads the stop again after it', async () => {
    stopReads = [
      { status: 502, body: { ok: false, error: 'cannot read the ETH stops' } },
      { status: 200, body: { ok: true, stop: { oid: 92, triggerPx: 1650, sz: 2.5 } } },
    ];
    open();
    const cancel = await screen.findByTestId('insights-stop-cancel-unverified');
    expect(screen.getByText(/^Protective stop/).textContent).toContain('unverified');
    fireEvent.click(cancel);
    await screen.findByTestId('insights-stop-placed');
    expect(screen.getByTestId('insights-stop-placed').textContent).toContain('1,650');
    expect(screen.getByRole('status').textContent).toBe('Stop order 90 canceled. 1 more stop or trigger order rests on HL.');
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ action: 'cancel', coin: 'ETH', incompleteOnly: true });
    expect(screen.getByText(/^Protective stop/).textContent).toContain('resting');
    await waitFor(() => expect(fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/cockpit/position-stop') && !i?.method)).toHaveLength(2));
  });
});
