/**
 * Verifies a Cloudflare Access JWT. Ported from iamrossi
 * src/lib/platform/access/verify.ts (P1.9 of the platform plan); keep the two
 * in step until the shared package exists.
 *
 * `createAccessVerifier().verifyToken()` checks the RS256 signature against
 * the team keys, the issuer, the expiry and the not-before time when the token
 * has one (a service token JWT has no `nbf`, only `iat`). It does not
 * check the AUD: `humanEmail()` does that.
 *
 * The code uses only Web APIs (fetch, crypto.subtle, atob), so it runs on
 * Node.js and on Workers.
 */

// The team keys rotate every 6 weeks, with the old key kept for 7 days, so an
// hour of cache is safe. An unknown key id loads the keys again, but at most
// once a minute: a client cannot make the server fetch the keys on each
// request. A key that Cloudflare starts to use within that minute gets 403
// until the reload. When a load fails, the verifier keeps the last good keys
// and tries again after RETRY_MS. With no good keys, verifyToken() throws.
export const KEY_TTL_MS = 3_600_000;
export const RELOAD_MS = 60_000;
export const RETRY_MS = 10_000;
const FETCH_TIMEOUT_MS = 5_000;
const NOT_BEFORE_SKEW_S = 60;

export interface AccessClaims {
  aud: string[];
  iss: string;
  exp: number;
  nbf?: number;
  email?: string;
  common_name?: string;
  [claim: string]: unknown;
}

export interface VerifierOptions {
  /** Replaces the global fetch (tests). */
  fetch?: typeof fetch;
  /** Milliseconds since the epoch (tests). */
  now?: () => number;
}

export interface AccessVerifier {
  /**
   * Returns the claims of a token with a good signature, issuer, expiry and
   * not-before time, or null. Throws when no keys could ever be loaded.
   */
  verifyToken(token: string): Promise<AccessClaims | null>;
}

type KeyMap = Map<string, CryptoKey>;

interface KeyLoad {
  at: number;
  failed: boolean;
  good: KeyMap | null;
  keys: Promise<KeyMap>;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

function base64UrlBytes(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function jsonPart(text: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64UrlBytes(text)));
}

export function createAccessVerifier(teamDomain: string, options: VerifierOptions = {}): AccessVerifier {
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let cache: KeyLoad | undefined;

  async function fetchKeys(): Promise<KeyMap> {
    const response = await fetchFn(`${teamDomain}/cdn-cgi/access/certs`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Access certs: HTTP ${response.status}`);
    const body: unknown = await response.json();
    const jwks = isObject(body) && Array.isArray(body.keys) ? body.keys : [];
    const keys: KeyMap = new Map();
    for (const jwk of jwks) {
      if (!isObject(jwk) || jwk.kty !== 'RSA' || typeof jwk.kid !== 'string' || !jwk.kid) continue;
      try {
        const key = await crypto.subtle.importKey('jwk', jwk as JsonWebKey, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, [
          'verify',
        ]);
        keys.set(jwk.kid, key);
      } catch {
        // Skip a key that does not import; the others still work.
      }
    }
    if (keys.size === 0) throw new Error('Access certs: no usable RSA key');
    return keys;
  }

  // Start one load of the keys. Parallel requests share it.
  function load(): KeyLoad {
    const entry: KeyLoad = {
      at: now(),
      failed: false,
      good: cache?.good ?? null,
      keys: Promise.resolve(new Map()),
    };
    entry.keys = fetchKeys().then(
      (keys) => (entry.good = keys),
      (error: unknown) => {
        entry.failed = true;
        if (entry.good) return entry.good;
        throw error;
      },
    );
    entry.keys.catch(() => {}); // The requests that await the load read the rejection.
    cache = entry;
    return entry;
  }

  async function keyFor(kid: string): Promise<CryptoKey | undefined> {
    let entry = cache;
    if (!entry || now() - entry.at > (entry.failed ? RETRY_MS : KEY_TTL_MS)) entry = load();
    const keys = await entry.keys;
    if (keys.has(kid) || now() - entry.at <= RELOAD_MS) return keys.get(kid);
    const latest = cache !== entry ? cache! : load();
    return (await latest.keys).get(kid);
  }

  async function verifyToken(token: string): Promise<AccessClaims | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    let head: unknown;
    let body: unknown;
    let signature: Uint8Array<ArrayBuffer>;
    try {
      head = jsonPart(parts[0]);
      body = jsonPart(parts[1]);
      signature = base64UrlBytes(parts[2]);
    } catch {
      return null;
    }
    if (!isObject(head) || !isObject(body) || head.alg !== 'RS256' || typeof head.kid !== 'string') return null;

    const key = await keyFor(head.kid);
    if (!key) return null;
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed))) return null;

    const nowSeconds = now() / 1000;
    if (body.iss !== teamDomain) return null;
    if (typeof body.exp !== 'number' || !Number.isFinite(body.exp) || body.exp <= nowSeconds) return null;
    // Cloudflare puts nbf on a human sign-in but not on a service token JWT.
    if (body.nbf !== undefined && (typeof body.nbf !== 'number' || !Number.isFinite(body.nbf) || body.nbf > nowSeconds + NOT_BEFORE_SKEW_S)) {
      return null;
    }
    const aud = (Array.isArray(body.aud) ? body.aud : [body.aud]).filter((a): a is string => typeof a === 'string');
    return { ...body, aud, iss: body.iss, exp: body.exp } as AccessClaims;
  }

  return { verifyToken };
}

/** The AUD of the hl Access application and the allowed sign-in emails. */
export interface HumanAccessConfig {
  humanAud: string;
  adminEmails: readonly string[];
}

/**
 * Returns the email when the claims are Tony's human sign-in: the hl AUD,
 * an email on the admin allow-list, and no `common_name`. A service token
 * carries `common_name`, so it never passes as a human.
 */
export function humanEmail(claims: AccessClaims, config: HumanAccessConfig): string | null {
  if (claims.common_name !== undefined) return null;
  // Cloudflare signs every human sign-in with nbf; only a service token lacks it.
  if (typeof claims.nbf !== 'number') return null;
  if (!config.humanAud || !claims.aud.includes(config.humanAud)) return null;
  if (typeof claims.email !== 'string' || !claims.email) return null;
  const email = claims.email.toLowerCase();
  return config.adminEmails.some((allowed) => allowed.toLowerCase() === email) ? email : null;
}
