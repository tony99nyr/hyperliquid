/**
 * Pins the logout route: it clears the session cookie for any caller, and it
 * refuses a cross-site request.
 */

import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/auth/logout/route';
import { ADMIN_AUTH_COOKIE_CONFIG } from '@/lib/infrastructure/auth/auth';

const logout = (headers: Record<string, string> = {}) =>
  POST(new NextRequest('https://cockpit.test/api/auth/logout', { method: 'POST', headers: { host: 'cockpit.test', ...headers } }));

describe('POST /api/auth/logout', () => {
  it('clears the session cookie on a same-origin request', async () => {
    const res = await logout({ cookie: `${ADMIN_AUTH_COOKIE_CONFIG.name}=any-token`, origin: 'https://cockpit.test', 'sec-fetch-site': 'same-origin' });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(new RegExp(`^${ADMIN_AUTH_COOKIE_CONFIG.name}=;`));
    expect(setCookie).toMatch(/Max-Age=0/i);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Path=\//i);
  });

  it('accepts an Origin that names the request host when the browser sends no Sec-Fetch-Site', async () => {
    expect((await logout({ origin: 'https://cockpit.test' })).status).toBe(200);
  });

  it('lets Sec-Fetch-Site same-origin decide when a proxy rewrote the Host header', async () => {
    expect((await logout({ 'sec-fetch-site': 'same-origin', origin: 'https://public.test' })).status).toBe(200);
  });

  it('answers 200 with no session, so a stale tab can still sign out', async () => {
    expect((await logout()).status).toBe(200);
  });

  it.each([
    ['sec-fetch-site cross-site', { 'sec-fetch-site': 'cross-site' }],
    ['sec-fetch-site same-site', { 'sec-fetch-site': 'same-site' }],
    ['a foreign origin', { origin: 'https://evil.test' }],
    ['a malformed origin', { origin: 'null' }],
    ['the same host over http', { origin: 'http://cockpit.test' }],
    ['a foreign referer with no origin', { referer: 'https://evil.test/page' }],
  ])('refuses %s and sets no cookie', async (_name, headers) => {
    const res = await logout(headers);
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});
