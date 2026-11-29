/**
 * Pins the flip guard's stance outage alert end to end against a fake scout_heartbeat
 * row: debounce, one alert per outage, recovery, retry on a failed send, reset when no
 * trend ladder is armed, and compare-and-set writes when two cron instances overlap.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ladder/ladder-service', () => ({ listLaddersWithRungs: vi.fn(), disarmLadder: vi.fn(async () => true) }));
vi.mock('@/lib/ladder/trend-stance-service', async (orig) => ({
  ...(await orig<typeof import('@/lib/ladder/trend-stance-service')>()),
  fetchTrendStance: vi.fn(),
}));
vi.mock('@/lib/cockpit/analysis-log-service', () => ({ writeAnalysisLog: vi.fn(async () => {}) }));
vi.mock('@/lib/cockpit/session-service', () => ({ getActiveSession: vi.fn(async () => null) }));
vi.mock('@/lib/infrastructure/notify/discord-notify', () => ({ sendDiscord: vi.fn(async () => true) }));
vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: vi.fn() }));

import { listLaddersWithRungs, disarmLadder } from '@/lib/ladder/ladder-service';
import { fetchTrendStance, type TrendStanceSnapshot } from '@/lib/ladder/trend-stance-service';
import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import { clearDisarmFailedAlerts, runTrendFlipGuard } from '@/lib/ladder/trend-flip-guard-service';

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const TICK = 5 * 60_000; // a coarse tick keeps the debounce arithmetic short
const snapshot = (asset: string): TrendStanceSnapshot => ({
  generatedAtMs: NOW,
  fetchedAtMs: NOW,
  stances: [{ asset, enabled: true, position: 'holding', regime: 'bullish', regimeConfidence: 0.8 }],
});

type Row = { status: string | null; last_tick_at: string };
let row: Row | null;
/** Runs once after the next read: simulates a newer tick that writes in between. */
let afterRead: (() => void) | null = null;

/** A fake of the scout_heartbeat chains the guard uses, with compare-and-set updates. */
function fakeTable() {
  const filters: Record<string, unknown> = {};
  let op: { kind: 'select' } | { kind: 'update'; change: Partial<Row> } | { kind: 'upsert'; value: Row } = { kind: 'select' };
  const run = () => {
    if (op.kind === 'update') {
      if (!row || ('status' in filters && row.status !== filters.status)) return { data: [], error: null };
      if ('last_tick_at' in filters && row.last_tick_at !== filters.last_tick_at) return { data: [], error: null };
      row = { ...row, ...op.change };
      return { data: [{ source: 'trend-stance' }], error: null };
    }
    if (op.kind === 'upsert') {
      if (row) return { data: [], error: null };
      row = { status: op.value.status, last_tick_at: op.value.last_tick_at };
      return { data: [{ source: 'trend-stance' }], error: null };
    }
    const read = { data: row, error: null };
    afterRead?.();
    afterRead = null;
    return read;
  };
  const q = {
    select: () => q,
    update: (change: Partial<Row>) => ((op = { kind: 'update', change }), q),
    upsert: (value: Row) => ((op = { kind: 'upsert', value }), q),
    eq: (col: string, val: unknown) => ((filters[col] = val), q),
    is: (col: string, val: unknown) => ((filters[col] = val), q),
    maybeSingle: async () => run(),
    then: (resolve: (v: unknown) => void) => resolve(run()),
  };
  return q;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearDisarmFailedAlerts();
  row = null;
  afterRead = null;
  vi.mocked(sendDiscord).mockResolvedValue(true);
  vi.mocked(listLaddersWithRungs).mockResolvedValue([
    { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }] },
  ] as never);
  vi.mocked(getServiceRoleClient).mockReturnValue({ from: () => fakeTable() } as never);
});

const pages = () => vi.mocked(sendDiscord).mock.calls.map((c) => String(c[0]));
const tick = (n: number) => runTrendFlipGuard(NOW + n * TICK);

describe('runTrendFlipGuard stance outage alert', () => {
  it('stays quiet for one blip', async () => {
    vi.mocked(fetchTrendStance).mockResolvedValueOnce(null).mockResolvedValue(snapshot('eth'));
    expect((await tick(0)).stanceUnreadable).toBe(true);
    await tick(1);
    expect(sendDiscord).not.toHaveBeenCalled();
    expect(row?.status).toBe('ok');
  });

  it('alerts once per outage after the debounce, and once on recovery', async () => {
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    for (let n = 0; n <= 5; n++) await tick(n);
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toContain('CANNOT READ');
    expect(row?.status).toBe('unreadable');

    vi.mocked(fetchTrendStance).mockResolvedValue(snapshot('eth'));
    await tick(6);
    await tick(7);
    expect(pages()).toHaveLength(2);
    expect(pages()[1]).toContain('no trend entry that can still fire lacks');
    expect(disarmLadder).not.toHaveBeenCalled();
  });

  it('counts a readable snapshot without the ladder coin as an outage', async () => {
    vi.mocked(fetchTrendStance).mockResolvedValue(snapshot('btc'));
    for (let n = 0; n <= 2; n++) await tick(n);
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toContain('1 of 1');
    expect(pages()[0]).toContain('no entry for their coin');
  });

  it('retries on the next tick when the Discord send fails', async () => {
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    vi.mocked(sendDiscord).mockResolvedValueOnce(false);
    for (let n = 0; n <= 2; n++) await tick(n);
    expect(row?.status).toBe('failing');
    await tick(3);
    expect(pages()).toHaveLength(2);
    expect(row?.status).toBe('unreadable');
  });

  it('resets the outage when no trend ladder is armed, so a later outage alerts again', async () => {
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    for (let n = 0; n <= 2; n++) await tick(n);
    vi.mocked(listLaddersWithRungs).mockResolvedValueOnce([]);
    await tick(3);
    expect(row?.status).toBe('ok');
    for (let n = 10; n <= 12; n++) await tick(n);
    expect(pages()).toHaveLength(3);
    expect(pages()[1]).toContain('no armed trend ladder has an entry rung now');
    expect(pages()[2]).toContain('CANNOT READ');
  });

  it('still tracks the outage when a disarm throws', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }] },
      { id: 'ladder-2-uuid', title: 'BTC trend-follow 8h', rungs: [{ coin: 'BTC', action: 'open', status: 'pending' }] },
    ] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('eth'), stances: [{ ...snapshot('eth').stances[0], regime: 'bearish' }] });
    vi.mocked(disarmLadder).mockRejectedValueOnce(new Error('db down'));
    const summary = await tick(0);
    expect(summary.disarmFailed).toEqual([{ ladderId: 'ladder-1-uuid', error: 'db down' }]);
    expect(row?.status).toBe('failing');
  });

  it('disarms the later flipped ladders when an earlier disarm throws', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }] },
      { id: 'ladder-2-uuid', title: 'BTC trend-follow 8h', rungs: [{ coin: 'BTC', action: 'open', status: 'pending' }] },
    ] as never);
    const bearish = { ...snapshot('eth').stances[0], regime: 'bearish' };
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('eth'), stances: [bearish, { ...bearish, asset: 'btc' }] });
    vi.mocked(disarmLadder).mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(true);
    const summary = await tick(0);
    expect(summary.disarmed.map((d) => d.ladderId)).toEqual(['ladder-2-uuid']);
    expect(summary.disarmFailed).toEqual([{ ladderId: 'ladder-1-uuid', error: 'db down' }]);
    expect(disarmLadder).toHaveBeenCalledWith('ladder-2-uuid', expect.stringContaining('trend-flip'));
    expect(pages().some((p) => p.includes('ladder-2'))).toBe(true);
  });

  it('sends one alert for the failed disarms of a tick, retries a failed send, then waits 30 min', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h\n**fake** [fix](https://x.example)', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }] },
      { id: 'ladder-2-uuid', title: 'BTC trend-follow 8h', rungs: [{ coin: 'BTC', action: 'open', status: 'pending' }] },
    ] as never);
    const bearish = { ...snapshot('eth').stances[0], regime: 'bearish' };
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('eth'), stances: [bearish, { ...bearish, asset: 'btc' }] });
    const down = new Error('db down');
    for (let i = 0; i < 8; i++) vi.mocked(disarmLadder).mockRejectedValueOnce(down);
    const failedPages = () => pages().filter((p) => p.startsWith('🛑 DISARM BY HAND'));

    vi.mocked(sendDiscord).mockResolvedValueOnce(false);
    await tick(0); // the send fails
    await tick(1); // so the next tick sends again
    expect(failedPages()).toHaveLength(2);
    expect(failedPages()[1]).toContain('ladder-1');
    expect(failedPages()[1]).toContain('ladder-2');
    expect(failedPages()[1]).not.toMatch(/\*\*|\[fix\]\(|https:\/\//); // the title cannot add markdown or a link
    await tick(2); // still failing 5 min after the delivered alert: no repeat
    expect(failedPages()).toHaveLength(2);
    await tick(7); // 30 min after the delivered alert: alert again
    expect(failedPages()).toHaveLength(3);
  });

  it('keeps the 30 min throttle when the stance turns bullish and flips again', async () => {
    const bearish = { ...snapshot('eth'), stances: [{ ...snapshot('eth').stances[0], regime: 'bearish' }] };
    const down = new Error('db down');
    vi.mocked(disarmLadder).mockRejectedValueOnce(down).mockRejectedValueOnce(down);
    const failedPages = () => pages().filter((p) => p.startsWith('🛑 DISARM BY HAND'));
    vi.mocked(fetchTrendStance).mockResolvedValueOnce(bearish).mockResolvedValueOnce(snapshot('eth')).mockResolvedValueOnce(bearish);
    await tick(0); // flip, disarm fails: alert
    await tick(1); // bullish again: no disarm
    await tick(2); // flips again, disarm fails, 10 min after the alert: no repeat
    expect(failedPages()).toHaveLength(1);
  });

  it('moves on from a row with a null status', async () => {
    row = { status: null, last_tick_at: new Date(NOW).toISOString() };
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    await tick(0);
    expect(row?.status).toBe('failing');
  });

  it('sends no correction when an overlapping tick sent the same outage alert', async () => {
    row = { status: 'failing', last_tick_at: new Date(NOW - 3 * TICK).toISOString() };
    afterRead = () => (row = { status: 'unreadable', last_tick_at: row!.last_tick_at });
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    await tick(0);
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toContain('CANNOT READ');
  });

  it('drops a write when a newer tick changed the state since the read', async () => {
    row = { status: 'ok', last_tick_at: new Date(NOW - TICK).toISOString() };
    const newer: Row = { status: 'ok', last_tick_at: new Date(NOW).toISOString() };
    afterRead = () => (row = { ...newer });
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    await tick(1);
    expect(row).toEqual(newer);
  });

  it('corrects an outage alert that a newer recovered state overtook', async () => {
    row = { status: 'failing', last_tick_at: new Date(NOW - 3 * TICK).toISOString() };
    afterRead = () => (row = { status: 'ok', last_tick_at: new Date(NOW).toISOString() });
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    await tick(0);
    expect(pages()).toHaveLength(2);
    expect(pages()[0]).toContain('CANNOT READ');
    expect(pages()[1]).toContain('overtook the last stance alert');
    expect(row?.status).toBe('ok');
  });

  it('checks each entry rung coin: disarms on a flip of a non-first entry coin', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'reduce' }, { coin: 'BTC', action: 'open', status: 'pending' }] },
    ] as never);
    const bullishEth = snapshot('eth').stances[0];
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('eth'), stances: [bullishEth, { ...bullishEth, asset: 'btc', regime: 'bearish' }] });
    const summary = await tick(0);
    expect(summary.disarmed).toEqual([{ ladderId: 'ladder-1-uuid', reason: expect.stringContaining('BTC 8h stance left bullish') }]);
  });

  it('counts a ladder as unguarded when the stance lacks any one of its entry coins', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }, { coin: 'BTC', action: 'add', status: 'pending' }] },
    ] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue(snapshot('eth'));
    for (let n = 0; n <= 2; n++) await tick(n);
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toContain('no entry for their coin');
  });

  it('matches on the anchored title alone, and never on a loose substring', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'BTC trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }] },
      { id: 'ladder-2-uuid', title: 'my ETH trend-follow idea', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }] },
    ] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('eth'), stances: [{ ...snapshot('eth').stances[0], regime: 'bearish' }] });
    const summary = await tick(0);
    expect(summary.checked).toBe(1);
    expect(summary.disarmed.map((d) => d.ladderId)).toEqual(['ladder-1-uuid']);
  });

  it('leaves a fired entry out of the outage count, and still disarms its ladder on a flip', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending' }, { coin: 'BTC', action: 'add', status: 'fired' }] },
    ] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue(snapshot('eth')); // no BTC entry: only the fired rung lacks a stance
    for (let n = 0; n <= 2; n++) await tick(n);
    expect(pages()).toEqual([]);
    const bullishEth = snapshot('eth').stances[0];
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('eth'), stances: [bullishEth, { ...bullishEth, asset: 'btc', regime: 'bearish' }] });
    expect((await tick(3)).disarmed).toEqual([{ ladderId: 'ladder-1-uuid', reason: expect.stringContaining('BTC 8h stance left bullish') }]);
  });

  it('leaves a pending entry past its deadline out of the outage count', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'pending', triggerMeta: { entryDeadlineMs: NOW } }] },
    ] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    for (let n = 0; n <= 3; n++) await tick(n);
    vi.mocked(fetchTrendStance).mockResolvedValue(snapshot('btc')); // readable, but no ETH entry
    for (let n = 4; n <= 7; n++) await tick(n);
    expect(pages()).toEqual([]);
  });

  it('closes an unreadable outage without claiming a recovery when the last pending entry leaves', async () => {
    const fired = { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'ETH', action: 'open', status: 'fired' }] };
    const pending = { id: 'ladder-2-uuid', title: 'BTC trend-follow 8h', rungs: [{ coin: 'BTC', action: 'open', status: 'pending' }] };
    vi.mocked(listLaddersWithRungs).mockResolvedValue([fired, pending] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue(null);
    for (let n = 0; n <= 2; n++) await tick(n);
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toContain('1 of 2');
    vi.mocked(listLaddersWithRungs).mockResolvedValue([fired] as never); // the pending ladder expired
    await tick(3);
    expect(pages()).toHaveLength(2);
    expect(pages()[1]).toContain('no armed trend ladder has an entry that can still fire now');
    expect(pages()[1]).toContain('still unreadable');
  });

  it('never disarms or counts a trend ladder with no entry rung: it only manages an exit', async () => {
    vi.mocked(listLaddersWithRungs).mockResolvedValue([
      { id: 'ladder-1-uuid', title: 'ETH trend-follow 8h', rungs: [{ coin: 'BTC', action: 'reduce' }] },
    ] as never);
    vi.mocked(fetchTrendStance).mockResolvedValue({ ...snapshot('btc'), stances: [{ ...snapshot('btc').stances[0], regime: 'bearish' }] });
    for (let n = 0; n <= 2; n++) expect((await tick(n)).checked).toBe(0);
    vi.mocked(fetchTrendStance).mockResolvedValue(null); // an outage pauses no entry of it either
    for (let n = 3; n <= 6; n++) await tick(n);
    expect(disarmLadder).not.toHaveBeenCalled();
    expect(pages()).toEqual([]);
  });
});
