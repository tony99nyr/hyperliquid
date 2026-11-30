/**
 * Pins useStops on the live path: it passes the server's unreadableCoins through, and
 * it reports readFailed until a stop read succeeds, so a row never claims "no stop"
 * for a coin whose stops it could not read.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useStops } from '@/hooks/useStops';

afterEach(() => { vi.unstubAllGlobals(); });
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe('useStops', () => {
  it('passes unreadableCoins through', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { ok: true, stops: {}, unreadableCoins: ['ETH'] })));
    const { result } = renderHook(() => useStops(true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.unreadableCoins).toEqual(['ETH']);
    expect(result.current.readFailed).toBe(false);
  });

  it('reports readFailed when a later stop read fails after a good one', async () => {
    const fetchMock = vi.fn(async () => reply(200, { ok: true, stops: {}, unreadableCoins: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useStops(true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.readFailed).toBe(false);
    fetchMock.mockImplementation(async () => reply(502, { ok: false, error: 'HL down' }));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current.readFailed).toBe(true));
  });

  it('reports readFailed when the first stop read fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(502, { ok: false, error: 'HL down' })));
    const { result } = renderHook(() => useStops(true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.readFailed).toBe(true);
    expect(result.current.stopsByCoin).toEqual({});
  });

  it('ignores an older success that arrives after a newer failure', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { releaseFirst = r; }))
      .mockImplementation(async () => reply(502, { ok: false, error: 'HL down' }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useStops(true));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current.readFailed).toBe(true));
    await act(async () => { releaseFirst(reply(200, { ok: true, stops: { ETH: { oid: 1, triggerPx: 1, sz: 1 } }, unreadableCoins: [] })); });
    expect(result.current.readFailed).toBe(true);
    expect(result.current.stopsByCoin).toEqual({});
  });
});
