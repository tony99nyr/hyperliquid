'use client';

/**
 * Polls /api/cockpit/stops for the account's resting protective stops, keyed by coin,
 * so the positions panel can show each row's protection (✓ stop / ⚠ no stop). Thin
 * wrapper over usePolledEndpoint (poll mechanics + last-good-on-error live there).
 */

import { usePolledEndpoint } from './usePolledEndpoint';
import type { RestingStop } from '@/lib/trading/stop-order-service';

export interface UseStopsState {
  stopsByCoin: Record<string, RestingStop>;
  /** True once the first fetch resolves — until then, rows must NOT claim "no stop". */
  loaded: boolean;
  error: string | null;
  /** Coins whose stop rows HL returned incomplete. Such a coin has no entry in
   *  stopsByCoin, and a row must not read that as "no stop". */
  unreadableCoins: string[];
  /** True when the latest stop read failed (or none has succeeded yet). The last good
   *  data can be stale, so every live row's protection is unknown. */
  readFailed: boolean;
}

const pickStops = (j: { ok?: boolean } & Record<string, unknown>) => j.stops
  ? { stops: j.stops as Record<string, RestingStop>, unreadableCoins: Array.isArray(j.unreadableCoins) ? (j.unreadableCoins as string[]) : [] }
  : undefined;

export function useStops(enabled: boolean): UseStopsState {
  const { data, loaded, error } = usePolledEndpoint('/api/cockpit/stops', enabled, pickStops, 60_000); // was 25s — each poll is a server-side HL round-trip (CPU trim)
  return { stopsByCoin: data?.stops ?? {}, loaded, error, unreadableCoins: data?.unreadableCoins ?? [], readFailed: loaded && (data === null || error !== null) };
}
