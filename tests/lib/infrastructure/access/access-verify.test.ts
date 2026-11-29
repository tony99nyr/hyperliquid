import { beforeAll, describe, expect, it, vi } from 'vitest';

import { createAccessVerifier, humanEmail, KEY_TTL_MS, RELOAD_MS, RETRY_MS } from '@/lib/infrastructure/auth/access-verify';
import { HUMAN_AUD, jwksFetch, makeKey, nowSeconds, OTHER_AUD, signServiceToken, signToken, TEAM, TONY, type TestKey } from './fixtures';

const ACCESS_CONFIG = { humanAud: HUMAN_AUD, adminEmails: [TONY] };

let key: TestKey;
let rotated: TestKey;

beforeAll(async () => {
  [key, rotated] = await Promise.all([makeKey('kid-1'), makeKey('kid-2')]);
});

function verifier(fetchMock = jwksFetch(key), now?: () => number) {
  return createAccessVerifier(TEAM, { fetch: fetchMock as unknown as typeof fetch, now });
}

describe('verifyToken', () => {
  it('returns the claims of a valid token', async () => {
    const claims = await verifier().verifyToken(await signToken(key));
    expect(claims?.email).toBe('tony@example.com');
    expect(claims?.aud).toEqual([HUMAN_AUD]);
  });

  it('accepts a service token, which has no nbf', async () => {
    const claims = await verifier().verifyToken(await signServiceToken(key, 'svc-aud', 'abc.access'));
    expect(claims?.common_name).toBe('abc.access');
  });

  it('accepts a string aud', async () => {
    const claims = await verifier().verifyToken(await signToken(key, { aud: HUMAN_AUD }));
    expect(claims?.aud).toEqual([HUMAN_AUD]);
  });

  it.each([
    ['expired', { exp: nowSeconds() - 1 }],
    ['not yet valid', { nbf: nowSeconds() + 120 }],
    ['no expiry', { exp: undefined }],
    ['not-before that is not a number', { nbf: 'soon' }],
    ['another issuer', { iss: 'https://other-team.cloudflareaccess.com' }],
  ])('rejects a token that is %s', async (_name, overrides) => {
    expect(await verifier().verifyToken(await signToken(key, overrides))).toBeNull();
  });

  it('rejects a token signed by a key that is not in the key set', async () => {
    const stranger = await makeKey('kid-1');
    expect(await verifier().verifyToken(await signToken(stranger))).toBeNull();
  });

  it('rejects a changed payload', async () => {
    const [head, , signature] = (await signToken(key)).split('.');
    const otherBody = (await signToken(key, { email: 'mallory@example.com' })).split('.')[1];
    expect(await verifier().verifyToken(`${head}.${otherBody}.${signature}`)).toBeNull();
  });

  it.each(['', 'a.b', 'not.a.jwt', 'a.b.c.d'])('rejects the malformed token %j', async (token) => {
    expect(await verifier().verifyToken(token)).toBeNull();
  });

  it('rejects alg none and HS256', async () => {
    expect(await verifier().verifyToken(await signToken(key, {}, { alg: 'none' }))).toBeNull();
    expect(await verifier().verifyToken(await signToken(key, {}, { alg: 'HS256' }))).toBeNull();
  });
});

describe('JWKS cache', () => {
  it('loads the keys once for many tokens', async () => {
    const fetchMock = jwksFetch(key);
    const v = verifier(fetchMock);
    const token = await signToken(key);
    await Promise.all([v.verifyToken(token), v.verifyToken(token), v.verifyToken(token)]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reloads for an unknown key id at most once a minute', async () => {
    let clock = Date.now();
    const fetchMock = jwksFetch(key);
    const v = verifier(fetchMock, () => clock);
    const unknownKid = await signToken(rotated);

    expect(await v.verifyToken(await signToken(key))).not.toBeNull();
    for (let i = 0; i < 20; i++) expect(await v.verifyToken(unknownKid)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock += RELOAD_MS + 1;
    expect(await v.verifyToken(unknownKid)).toBeNull();
    expect(await v.verifyToken(unknownKid)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('picks up a rotated key after the reload interval', async () => {
    let clock = Date.now();
    let served = [key];
    const fetchMock = vi.fn(async () => Response.json({ keys: served.map((k) => k.jwk) }));
    const v = verifier(fetchMock as never, () => clock);
    await v.verifyToken(await signToken(key));
    served = [key, rotated];
    clock += RELOAD_MS + 1;
    expect(await v.verifyToken(await signToken(rotated))).not.toBeNull();
  });

  it('keeps the last good keys when a reload fails, and retries later', async () => {
    let clock = Date.now();
    let isUp = true;
    const fetchMock = vi.fn(async () => (isUp ? Response.json({ keys: [key.jwk] }) : new Response('down', { status: 500 })));
    const v = verifier(fetchMock as never, () => clock);
    const token = await signToken(key, { exp: nowSeconds() + 3 * 3600 });
    expect(await v.verifyToken(token)).not.toBeNull();

    isUp = false;
    clock += KEY_TTL_MS + 1;
    expect(await v.verifyToken(token)).not.toBeNull();
    expect(await v.verifyToken(token)).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    clock += RETRY_MS + 1;
    await v.verifyToken(token);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws when no keys were ever loaded', async () => {
    const v = verifier(vi.fn(async () => new Response('down', { status: 500 })) as never);
    await expect(v.verifyToken(await signToken(key))).rejects.toThrow('Access certs');
  });

  it('skips keys that are not RSA and throws when none is usable', async () => {
    const v = verifier(vi.fn(async () => Response.json({ keys: [{ kty: 'EC', kid: 'x' }] })) as never);
    await expect(v.verifyToken(await signToken(key))).rejects.toThrow('no usable RSA key');
  });
});

describe('humanEmail', () => {
  const claimsOf = async (overrides: Record<string, unknown> = {}) => (await verifier().verifyToken(await signToken(key, overrides)))!;

  it('passes Tony on the human AUD, in any letter case', async () => {
    expect(humanEmail(await claimsOf({ email: 'Tony@Example.com' }), ACCESS_CONFIG)).toBe('tony@example.com');
  });

  it('refuses a sign-in to another Access application', async () => {
    expect(humanEmail(await claimsOf({ aud: [OTHER_AUD] }), ACCESS_CONFIG)).toBeNull();
  });

  it('refuses another email', async () => {
    expect(humanEmail(await claimsOf({ email: 'parent@example.com' }), ACCESS_CONFIG)).toBeNull();
  });

  it('never passes a token with common_name, even with an allowed email', async () => {
    expect(humanEmail(await claimsOf({ common_name: 'client-x' }), ACCESS_CONFIG)).toBeNull();
  });

  it('refuses a human-looking token with no nbf, which Cloudflare never signs', async () => {
    expect(humanEmail(await claimsOf({ nbf: undefined }), ACCESS_CONFIG)).toBeNull();
  });

  it('never passes a service token on the hl AUD', async () => {
    const claims = (await verifier().verifyToken(await signServiceToken(key, HUMAN_AUD, 'client-x.access')))!;
    expect(humanEmail(claims, ACCESS_CONFIG)).toBeNull();
  });

  it('refuses everything when the human AUD is not configured', async () => {
    expect(humanEmail(await claimsOf({ aud: [''] }), { ...ACCESS_CONFIG, humanAud: '' })).toBeNull();
  });
});
