/**
 * Trend-stance reader (I/O) — the cockpit's half of the cross-system bridge.
 *
 * Polls the iamrossi 8h trend system's READ-ONLY `GET /api/trading/stance`
 * (restored 2026-07-25 after the Base leverage-lane retirement; see
 * docs/handoffs/2026-07-25-hl-trend-ladder-lane-plan.md) and answers ONE
 * question for the trend-alert drafter + flip guard: is that system currently
 * BULLISH AND CONFIDENT on a coin it is actually holding?
 *
 * Contractually FAIL-OPEN toward iamrossi and FAIL-CLOSED toward drafting:
 * unreadable/unconfigured ⇒ null ⇒ no drafts happen (and the flip guard treats
 * null as "cannot verify", never as a flip). Short in-module cache — the stance
 * only changes on the 8h cron beat (or when that system trades), and the 2-min
 * TTL is kept deliberately TIGHT for the flip guard's disarm latency, not for
 * cost: since 2026-08 the producer serves a Redis-cached payload (its
 * stance-cache.ts, busted post-trade and on the cron beat), so each fetch here
 * is cheap for it — do not widen this TTL to "save" the producer.
 */

import 'server-only';
import { validateEnv } from '@/lib/env/env';

/** Mirror of the stance route's AssetStance (sanitized on ingest). */
export interface TrendStance {
  asset: string; // 'eth' | 'btc' from the wire, lowercased
  enabled: boolean;
  /** 'holding' = directionally LONG (that system is long-or-cash, never short). */
  position: 'holding' | 'cash';
  regime: string;
  regimeConfidence: number; // clamped 0..1
}

export interface TrendStanceSnapshot {
  generatedAtMs: number;
  fetchedAtMs: number;
  stances: TrendStance[];
}

/** The exact gate the retired leverage lane used (yield-actions.ts): bullish AND ≥ 0.7. */
export const TREND_BULLISH_CONF_MIN = 0.7;

const FETCH_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 2 * 60_000;
/** A snapshot older than one 8h signal beat + grace is a FROZEN endpoint, not a
 *  stance — treat as unreadable (draft nothing; the flip guard can't verify). */
const MAX_STANCE_AGE_MS = 9 * 60 * 60 * 1000;

/** A failed read is cached briefly too, so a hung endpoint costs one timeout per tick, not one per entry rung. */
const FAILED_READ_TTL_MS = 60_000;

let cache: { snapshot: TrendStanceSnapshot | null; atMs: number } | null = null;

const STANCE_ORIGIN = 'https://www.iamrossi.com';

let warnedHalfAccess = false;

/**
 * The stance request (URL and headers), or null when this deployment cannot read the
 * route. The checks live HERE, not in the zod schema: a malformed optional var must
 * degrade to "unconfigured", never throw inside validateEnv() and take unrelated
 * routes (incl. the fire path) down with it. Since iamrossi P1.10 the route takes
 * only the Cloudflare Access service token (the old Bearer IAMROSSI_STANCE_TOKEN is
 * gone, 2026-12-08), so a read needs one of:
 * - https://www.iamrossi.com and both IAMROSSI_STANCE_ACCESS_CLIENT_ID and _SECRET;
 *   the Access headers go to that origin only;
 * - a local stance route (http or https on localhost or 127.0.0.1), with no headers.
 * Any other origin, or a missing or half Access pair, is unconfigured. A base URL
 * with a query or a fragment is unusable too: the route path cannot go after it.
 */
function stanceRequest(env: ReturnType<typeof validateEnv>): { url: URL; headers: Record<string, string> } | null {
  const baseUrl = env.IAMROSSI_STANCE_URL;
  if (!baseUrl || /[?#]/.test(baseUrl)) return null;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  // fetch refuses a URL with credentials in it, so such a URL can never read.
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  // www serves the route at the root only; a local route may sit under a base path.
  if (!local && (url.origin !== STANCE_ORIGIN || url.pathname !== '/')) return null;
  url.pathname = `${url.pathname.replace(/\/$/, '')}/api/trading/stance`;
  if (local) return { url, headers: {} };
  const accessId = env.IAMROSSI_STANCE_ACCESS_CLIENT_ID?.trim();
  const accessSecret = env.IAMROSSI_STANCE_ACCESS_CLIENT_SECRET?.trim();
  if (!accessId || !accessSecret) {
    if ((accessId || accessSecret) && !warnedHalfAccess) {
      warnedHalfAccess = true;
      console.warn('trend-stance: set both IAMROSSI_STANCE_ACCESS_CLIENT_ID and _CLIENT_SECRET; the stance read is off');
    }
    return null;
  }
  return { url, headers: { 'CF-Access-Client-Id': accessId, 'CF-Access-Client-Secret': accessSecret } };
}

export function isTrendStanceConfigured(): boolean {
  return stanceRequest(validateEnv()) !== null;
}

/** Test hook — clears the in-module cache. */
export function clearTrendStanceCache(): void {
  cache = null;
}

/** Remember a failed read (see FAILED_READ_TTL_MS) and return null. */
function failedRead(now: number): null {
  cache = { snapshot: null, atMs: now };
  return null;
}

const clamp01 = (x: unknown): number => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function sanitizeStance(raw: any): TrendStance | null {
  if (!raw || typeof raw !== 'object') return null;
  const asset = String(raw.asset ?? '').toLowerCase().slice(0, 8);
  if (!asset) return null;
  return {
    asset,
    enabled: raw.enabled === true,
    position: raw.position === 'holding' ? 'holding' : 'cash',
    // Charset-whitelisted: regime reaches Discord messages + the analysis log, and
    // a compromised feed must not smuggle markdown/newlines through it.
    regime: String(raw.regime ?? 'unknown').toLowerCase().replace(/[^a-z_-]/g, '').slice(0, 24) || 'unknown',
    regimeConfidence: clamp01(raw.regimeConfidence),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Fetch the current stance snapshot. Returns null when unconfigured, on any
 * network/HTTP/parse failure, or on a malformed payload — callers must treat
 * null as "unknown", never as "not bullish" or "flipped".
 */
export async function fetchTrendStance(now: number = Date.now()): Promise<TrendStanceSnapshot | null> {
  let env: ReturnType<typeof validateEnv>;
  try {
    env = validateEnv();
  } catch {
    return null; // a bad unrelated env var reads as "unreadable", never as a thrown fire pass
  }
  const request = stanceRequest(env);
  if (!request) return null; // same bar as isTrendStanceConfigured
  if (cache && now - cache.atMs < (cache.snapshot ? CACHE_TTL_MS : FAILED_READ_TTL_MS)) return cache.snapshot;

  try {
    const res = await fetch(request.url.href, {
      headers: request.headers,
      // A redirect would carry the Access headers to another host: fail instead.
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) return failedRead(now);
    const body = (await res.json()) as { ok?: boolean; generatedAt?: number; stances?: unknown[] };
    if (body.ok !== true || !Array.isArray(body.stances)) return failedRead(now);
    // Staleness gate — since 2026-08 the producer stamps generatedAt at
    // COMPUTATION time (its Redis payload cache writes it once and serves it
    // for up to 60 min, busted post-trade and on the 8h beat, and warmed by its
    // NAS cron runner), so this measures real snapshot age instead of response
    // time. In practice the producer's TTL bounds age at ~60 min, so this 9h gate only fires
    // on a frozen proxy/replayed payload. It still can't see a paused producer
    // whose upstream candle store went stale — the recompute would stamp fresh
    // over stale candles (a candle-age field is the remaining gap).
    // A missing/garbage generatedAt is treated as unreadable (fail-closed).
    const generatedAtMs = Number(body.generatedAt);
    if (!Number.isFinite(generatedAtMs)) return failedRead(now);
    if (now - generatedAtMs > MAX_STANCE_AGE_MS) return failedRead(now);
    const stances = body.stances.map(sanitizeStance).filter((s): s is TrendStance => s !== null);
    if (stances.length === 0) return failedRead(now);
    // Two entries for one asset make the answer ambiguous: treat the payload as unreadable.
    if (new Set(stances.map((s) => s.asset)).size !== stances.length) return failedRead(now);
    const snapshot: TrendStanceSnapshot = { generatedAtMs, fetchedAtMs: now, stances };
    cache = { snapshot, atMs: now };
    return snapshot;
  } catch {
    return failedRead(now); // fail-open toward iamrossi, fail-closed toward drafting
  }
}

/** The stance for one asset (case-insensitive; 'ETH' matches 'eth'), or null. */
export function stanceFor(snapshot: TrendStanceSnapshot | null, asset: string): TrendStance | null {
  if (!snapshot) return null;
  const key = asset.toLowerCase();
  return snapshot.stances.find((s) => s.asset === key) ?? null;
}

/**
 * The drop-in equivalent of the retired leverage-entry gate, PLUS the
 * fully-allocated precondition it also had: the system must be bullish ≥ 0.7
 * AND actually holding the asset (it amplifies an expressed signal — it never
 * front-runs one). `enabled` guards against reading a paused system as a signal.
 */
export function isBullishConfident(stance: TrendStance | null): boolean {
  return (
    stance !== null &&
    stance.enabled &&
    stance.position === 'holding' &&
    stance.regime === 'bullish' &&
    stance.regimeConfidence >= TREND_BULLISH_CONF_MIN
  );
}
