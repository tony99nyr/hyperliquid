/**
 * Pins the stance reader: the HTTP route read, its 9h age gate, the module cache and
 * fail-closed null on any failure.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const env: Record<string, string | undefined> = {};
vi.mock('@/lib/env/env', () => ({ validateEnv: () => env }));

import { clearTrendStanceCache, fetchTrendStance, isTrendStanceConfigured } from '@/lib/ladder/trend-stance-service';

const NOW = Date.UTC(2026, 10, 24, 12, 0, 0);
const body = (generatedAt: number, regime = 'bullish') => ({
  ok: true,
  generatedAt,
  stances: [{ asset: 'ETH', enabled: true, position: 'holding', regime, regimeConfidence: 0.8 }],
});
const fetchMock = vi.fn();

const ACCESS = { 'CF-Access-Client-Id': 'id.access', 'CF-Access-Client-Secret': 'secret' };

beforeEach(() => {
  clearTrendStanceCache();
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(env, {
    IAMROSSI_STANCE_URL: 'https://www.iamrossi.com/',
    IAMROSSI_STANCE_ACCESS_CLIENT_ID: 'id.access',
    IAMROSSI_STANCE_ACCESS_CLIENT_SECRET: 'secret',
  });
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body(NOW - 60_000))));
});

describe('fetchTrendStance', () => {
  it('reads the stance route with the Access headers only and sanitises the body', async () => {
    const snap = await fetchTrendStance(NOW);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://www.iamrossi.com/api/trading/stance');
    expect(init.headers).toEqual(ACCESS);
    expect(init.redirect).toBe('error');
    expect(snap?.stances[0]).toEqual({ asset: 'eth', enabled: true, position: 'holding', regime: 'bullish', regimeConfidence: 0.8 });
  });

  it('is unconfigured without the full Access pair, or for another origin, and makes no call', async () => {
    const cases: Record<string, string | undefined>[] = [
      { IAMROSSI_STANCE_ACCESS_CLIENT_ID: undefined, IAMROSSI_STANCE_ACCESS_CLIENT_SECRET: undefined },
      { IAMROSSI_STANCE_ACCESS_CLIENT_SECRET: undefined },
      { IAMROSSI_STANCE_URL: 'https://iamrossi.com' },
      { IAMROSSI_STANCE_URL: 'https://iamrossi.example' },
      { IAMROSSI_STANCE_URL: 'https://u:p@www.iamrossi.com' },
      { IAMROSSI_STANCE_URL: 'https://www.iamrossi.com/hub/' },
    ];
    for (const change of cases) {
      const saved = { ...env };
      Object.assign(env, change);
      expect(isTrendStanceConfigured()).toBe(false);
      await expect(fetchTrendStance(NOW)).resolves.toBeNull();
      Object.assign(env, saved);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('serves the module cache for 2 min, then fetches again (flip-guard disarm latency)', async () => {
    await fetchTrendStance(NOW);
    await fetchTrendStance(NOW + 2 * 60_000 - 1);
    expect(fetchMock).toHaveBeenCalledOnce();
    await fetchTrendStance(NOW + 2 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns null for a body older than the 9h gate', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body(NOW - 10 * 3_600_000))));
    expect(await fetchTrendStance(NOW)).toBeNull();
  });

  it('returns null on an HTTP error or a network failure (callers treat null as unknown)', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('nope', { status: 500 }));
    expect(await fetchTrendStance(NOW)).toBeNull();
    clearTrendStanceCache();
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect(await fetchTrendStance(NOW)).toBeNull();
  });

  it('caches a failed read for 60 s, so a hung endpoint costs one timeout per tick', async () => {
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    expect(await fetchTrendStance(NOW)).toBeNull();
    expect(await fetchTrendStance(NOW + 59_999)).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(await fetchTrendStance(NOW + 60_000)).not.toBeNull();
  });

  it('returns null for a payload with two entries for one asset', async () => {
    const twice = { ...body(NOW - 60_000), stances: [...body(NOW - 60_000).stances, { ...body(NOW - 60_000).stances[0], position: 'cash' }] };
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(twice)));
    expect(await fetchTrendStance(NOW)).toBeNull();
  });

  it('returns null for a malformed or non-http URL, or one with a query or fragment, and makes no call', async () => {
    for (const IAMROSSI_STANCE_URL of ['not a url', 'iamrossi.com', 'ftp://iamrossi.example', 'https://www.iamrossi.com/?v=1', 'https://www.iamrossi.com/#top', 'https://www.iamrossi.com/?']) {
      env.IAMROSSI_STANCE_URL = IAMROSSI_STANCE_URL;
      expect(isTrendStanceConfigured()).toBe(false);
      await expect(fetchTrendStance(NOW)).resolves.toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts http only for localhost and 127.0.0.1, and sends a local route no Access headers', async () => {
    for (const IAMROSSI_STANCE_URL of ['http://www.iamrossi.com', 'http://iamrossi.example', 'http://localhost.evil.example', 'http://127.0.0.2']) {
      env.IAMROSSI_STANCE_URL = IAMROSSI_STANCE_URL;
      expect(isTrendStanceConfigured()).toBe(false);
      await expect(fetchTrendStance(NOW)).resolves.toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    for (const [base, expected] of [
      ['http://localhost:3000', 'http://localhost:3000/api/trading/stance'],
      ['http://127.0.0.1:3000/', 'http://127.0.0.1:3000/api/trading/stance'],
    ]) {
      clearTrendStanceCache();
      env.IAMROSSI_STANCE_URL = base;
      expect(isTrendStanceConfigured()).toBe(true);
      await fetchTrendStance(NOW);
      expect(fetchMock.mock.lastCall?.[0]).toBe(expected);
      expect(fetchMock.mock.lastCall?.[1].headers).toEqual({});
    }
  });

  it('keeps a path in a local base URL', async () => {
    env.IAMROSSI_STANCE_URL = 'http://localhost:3000/hub/';
    await fetchTrendStance(NOW);
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/hub/api/trading/stance');
  });

  it('returns null without a URL, and makes no call', async () => {
    env.IAMROSSI_STANCE_URL = undefined;
    expect(isTrendStanceConfigured()).toBe(false);
    expect(await fetchTrendStance(NOW)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
