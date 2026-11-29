/**
 * A local Access key set (ported from iamrossi tests). Tests sign
 * their own tokens, so CI covers every gate case with no Cloudflare call.
 */

import { vi } from 'vitest';

export const TEAM = 'https://test-team.cloudflareaccess.com';
export const HUMAN_AUD = 'aud-hl-cockpit';
export const OTHER_AUD = 'aud-other-app';
export const TONY = 'tony@example.com';

export interface TestKey {
  kid: string;
  privateKey: CryptoKey;
  jwk: JsonWebKey & { kid: string };
}

export async function makeKey(kid: string): Promise<TestKey> {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid };
  return { kid, privateKey: pair.privateKey, jwk };
}

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const encodeJson = (value: unknown): string => base64Url(new TextEncoder().encode(JSON.stringify(value)));

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** Signs a token with the claims of a valid human sign-in, then applies the overrides. */
export async function signToken(
  key: TestKey,
  overrides: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
): Promise<string> {
  const claims = {
    aud: [HUMAN_AUD],
    email: TONY,
    iss: TEAM,
    iat: nowSeconds(),
    nbf: nowSeconds(),
    exp: nowSeconds() + 3600,
    sub: 'user-1',
    ...overrides,
  };
  const signingInput = `${encodeJson({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header })}.${encodeJson(claims)}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}

/**
 * A service-token JWT with the claims that Cloudflare signs (seen live on
 * 2026-11-29): the Client ID in common_name, a string aud, no email and no nbf.
 */
export function signServiceToken(key: TestKey, aud: string, clientId: string): Promise<string> {
  return signToken(key, { type: 'app', aud, common_name: clientId, email: undefined, nbf: undefined, sub: '', policy_id: 'policy-1' });
}

/** A fetch mock that serves the given keys as the team JWKS. */
export function jwksFetch(...keys: TestKey[]) {
  return vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) !== `${TEAM}/cdn-cgi/access/certs`) return new Response('not found', { status: 404 });
    return Response.json({ keys: keys.map((key) => key.jwk) });
  });
}
