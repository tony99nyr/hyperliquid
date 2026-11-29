/** Pins the held-entry note end to end against a fake scout_heartbeat row: once per key, retry on a failed send. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/infrastructure/notify/discord-notify', () => ({ sendDiscord: vi.fn(async () => true) }));
vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: vi.fn() }));

import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { alertHeldTrendEntries } from '@/lib/ladder/trend-entry-held-alert-service';
import type { HeldEntry } from '@/lib/ladder/trend-entry-held-business-logic';

type Row = { detail: string | null; last_tick_at: string };
let row: Row | null;
/** Runs once after the next read: simulates a newer tick that writes in between. */
let afterRead: (() => void) | null = null;

function fakeTable() {
  const filters: Record<string, unknown> = {};
  let op: { kind: 'select' } | { kind: 'update' | 'upsert'; value: Row } = { kind: 'select' };
  const run = () => {
    if (op.kind === 'select') {
      const read = { data: row, error: null };
      afterRead?.();
      afterRead = null;
      return read;
    }
    if (op.kind === 'upsert') {
      if (!row) row = { detail: op.value.detail, last_tick_at: op.value.last_tick_at };
      return { error: null };
    }
    if (row && row.last_tick_at === filters.last_tick_at) row = { detail: op.value.detail, last_tick_at: op.value.last_tick_at };
    return { error: null };
  };
  const q = {
    select: () => q,
    update: (value: Row) => ((op = { kind: 'update', value }), q),
    upsert: (value: Row) => ((op = { kind: 'upsert', value }), q),
    eq: (col: string, val: unknown) => ((filters[col] = val), q),
    maybeSingle: async () => run(),
    then: (resolve: (v: unknown) => void) => resolve(run()),
  };
  return q;
}

const held: HeldEntry = { ladderId: 'L1', ladderTitle: 'ETH trend-follow 8h', rungId: 'r1', coin: 'ETH', action: 'open', reason: 'trend-entry-overrun' };

beforeEach(() => {
  vi.clearAllMocks();
  row = null;
  afterRead = null;
  vi.mocked(sendDiscord).mockResolvedValue(true);
  vi.mocked(getServiceRoleClient).mockReturnValue({ from: () => fakeTable() } as never);
});

describe('alertHeldTrendEntries', () => {
  it('sends once per rung and reason across ticks', async () => {
    await alertHeldTrendEntries([held], 0);
    await alertHeldTrendEntries([held], 1);
    expect(sendDiscord).toHaveBeenCalledTimes(1);
    await alertHeldTrendEntries([{ ...held, reason: 'trend-stance-flipped' }], 2);
    expect(sendDiscord).toHaveBeenCalledTimes(2);
  });

  it('sends again on the next tick when the send fails', async () => {
    vi.mocked(sendDiscord).mockResolvedValueOnce(false);
    await alertHeldTrendEntries([held], 0);
    expect(row).toBeNull();
    await alertHeldTrendEntries([held], 1);
    expect(sendDiscord).toHaveBeenCalledTimes(2);
    expect(row?.detail).toBe('["r1:trend-entry-overrun"]');
  });

  it('sends every first hold of a tick in messages of at most 8 lines', async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...held, rungId: `r${i}` }));
    await alertHeldTrendEntries(many, 0);
    expect(sendDiscord).toHaveBeenCalledTimes(2);
    expect(JSON.parse(row!.detail!)).toHaveLength(9);
  });

  it('sends again on the next tick when a newer tick overwrote the keys between read and write', async () => {
    await alertHeldTrendEntries([{ ...held, rungId: 'r0' }], 0);
    afterRead = () => (row = { detail: '["other:trend-entry-overrun"]', last_tick_at: new Date(5).toISOString() });
    await alertHeldTrendEntries([held], 10); // its write loses the compare-and-set
    expect(row?.detail).toBe('["other:trend-entry-overrun"]');
    await alertHeldTrendEntries([held], 20);
    expect(sendDiscord).toHaveBeenCalledTimes(3);
    expect(JSON.parse(row!.detail!)).toContain('r1:trend-entry-overrun');
  });

  it('does no read when nothing is held', async () => {
    await alertHeldTrendEntries([], 0);
    expect(getServiceRoleClient).not.toHaveBeenCalled();
  });
});
