import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { createAccessGate } from '@/lib/infrastructure/auth/access-gate';
import { accessAction, isAccessExemptPath, readAccessGateConfig } from '@/lib/infrastructure/auth/access-gate-business-logic';
import { createAccessVerifier } from '@/lib/infrastructure/auth/access-verify';
import { HUMAN_AUD, jwksFetch, makeKey, OTHER_AUD, signServiceToken, signToken, TEAM, TONY, type TestKey } from './fixtures';

const HL = 'hl.iamrossi.com';
const ROUGE = 'hyperliquid-rouge.vercel.app';

let key: TestKey;
beforeAll(async () => {
  key = await makeKey('kid-1');
});

describe('readAccessGateConfig', () => {
  it('is off when the mode is unset or empty', () => {
    expect(readAccessGateConfig({}).mode).toBe('off');
    expect(readAccessGateConfig({ HL_ACCESS_MODE: ' ' }).mode).toBe('off');
  });
  it('reads report and enforce in any case', () => {
    expect(readAccessGateConfig({ HL_ACCESS_MODE: 'Report' }).mode).toBe('report');
    expect(readAccessGateConfig({ HL_ACCESS_MODE: 'ENFORCE' }).mode).toBe('enforce');
  });
  it('treats an unknown mode as enforce, so a typo does not open the cockpit', () => {
    expect(readAccessGateConfig({ HL_ACCESS_MODE: 'enfroce' }).mode).toBe('enforce');
  });
  it('splits and lower-cases the emails, and defaults the host', () => {
    const c = readAccessGateConfig({ HL_ACCESS_ADMIN_EMAILS: ' A@x.com, ,b@y.com ', HL_ACCESS_AUD: ' aud ' });
    expect(c).toEqual({ mode: 'off', aud: 'aud', adminEmails: ['a@x.com', 'b@y.com'], host: HL });
  });
});

describe('isAccessExemptPath', () => {
  it.each(['/api/cron/ladder-watch', '/api/cron/auto-exit', '/api/agent/action', '/api/agent/arm-tail'])('exempts %s', (p) => {
    expect(isAccessExemptPath(p)).toBe(true);
  });
  it.each(['/', '/cockpit', '/api/auth/login', '/api/cron', '/api/agent/action-x', '/api/agent/actions', '/api/agent/arm-tail-x', '/api/agent/arm', '/api/cockpit/ladder/arm'])(
    'checks %s',
    (p) => {
      expect(isAccessExemptPath(p)).toBe(false);
    },
  );
});

describe('accessAction', () => {
  const page = { method: 'GET', host: ROUGE, pathname: '/cockpit', search: '?tab=ladders' };
  it('lets everything through in off and report', () => {
    expect(accessAction('off', 'no-token', page, HL)).toEqual({ kind: 'next' });
    expect(accessAction('report', 'bad-token', page, HL)).toEqual({ kind: 'next' });
  });
  it('lets a passing request through in enforce', () => {
    expect(accessAction('enforce', 'pass', page, HL)).toEqual({ kind: 'next' });
  });
  it('sends a page on another host to the same path on the Access host', () => {
    expect(accessAction('enforce', 'no-token', page, HL)).toEqual({
      kind: 'redirect',
      location: 'https://hl.iamrossi.com/cockpit?tab=ladders',
    });
  });
  it('refuses a page on the Access host itself (no redirect loop)', () => {
    expect(accessAction('enforce', 'no-token', { ...page, host: 'HL.iamrossi.com:443' }, HL)).toEqual({ kind: 'deny', status: 403 });
  });
  it('refuses an API call and a POST with 403, and with 503 when the keys are unavailable', () => {
    expect(accessAction('enforce', 'no-token', { ...page, pathname: '/api/cockpit/ladder/arm' }, HL)).toEqual({ kind: 'deny', status: 403 });
    expect(accessAction('enforce', 'no-token', { ...page, method: 'POST' }, HL)).toEqual({ kind: 'deny', status: 403 });
    expect(accessAction('enforce', 'keys-unavailable', { ...page, pathname: '/api/hl/regime' }, HL)).toEqual({ kind: 'deny', status: 503 });
    expect(accessAction('enforce', 'keys-unavailable', page, HL)).toEqual({ kind: 'deny', status: 503 });
  });
});

describe('createAccessGate', () => {
  const env = (mode: string) => ({ HL_ACCESS_MODE: mode, HL_ACCESS_AUD: HUMAN_AUD, HL_ACCESS_ADMIN_EMAILS: TONY });

  function gate(mode: string, extraEnv: Record<string, string> = {}) {
    const log = vi.fn();
    const verifier = createAccessVerifier(TEAM, { fetch: jwksFetch(key) as unknown as typeof fetch });
    return { log, run: createAccessGate({ env: { ...env(mode), ...extraEnv }, verifier, log }) };
  }

  function request(url: string, init: { token?: string; cookie?: string; method?: string } = {}) {
    const headers = new Headers({ host: new URL(url).host });
    if (init.token) headers.set('cf-access-jwt-assertion', init.token);
    if (init.cookie) headers.set('cookie', `CF_Authorization=${init.cookie}`);
    return new NextRequest(url, { headers, method: init.method ?? 'GET' });
  }

  const isNext = (res: Response) => res.headers.get('x-middleware-next') === '1';

  it('does nothing in off mode', async () => {
    const { run, log } = gate('off');
    expect(isNext(await run(request(`https://${ROUGE}/api/cockpit/ladder`)))).toBe(true);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs and passes a request with no token in report mode', async () => {
    const { run, log } = gate('report');
    expect(isNext(await run(request(`https://${ROUGE}/api/cockpit/ladder`)))).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('outcome=no-token'));
  });

  it('passes Tony from the header and from the cookie in enforce mode, with no log', async () => {
    const { run, log } = gate('enforce');
    const token = await signToken(key);
    expect(isNext(await run(request(`https://${HL}/api/cockpit/ladder`, { token })))).toBe(true);
    expect(isNext(await run(request(`https://${HL}/cockpit`, { cookie: token })))).toBe(true);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses an API call with no token on the vercel.app host in enforce mode', async () => {
    const { run } = gate('enforce');
    const res = await run(request(`https://${ROUGE}/api/cockpit/ladder/arm`, { method: 'POST' }));
    expect(res.status).toBe(403);
  });

  it('refuses the PIN login with no token in enforce mode', async () => {
    const { run } = gate('enforce');
    expect((await run(request(`https://${ROUGE}/api/auth/login`, { method: 'POST' }))).status).toBe(403);
  });

  it('redirects a page with no token on the vercel.app host to hl.iamrossi.com', async () => {
    const { run } = gate('enforce');
    const res = await run(request(`https://${ROUGE}/cockpit?tab=ladders`));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://hl.iamrossi.com/cockpit?tab=ladders');
  });

  it('refuses a static JS file with no token on the vercel.app host, and serves it to Tony on hl', async () => {
    const { run } = gate('enforce');
    const path = '/_next/static/chunks/main.js';
    expect((await run(request(`https://${ROUGE}${path}`))).status).toBe(403);
    expect(isNext(await run(request(`https://${HL}${path}`, { token: await signToken(key) })))).toBe(true);
  });

  it.each([
    ['another Access application', { aud: [OTHER_AUD] }, 'not-allowed'],
    ['another email', { email: 'mallory@example.com' }, 'not-allowed'],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 1 }, 'bad-token'],
  ])('refuses %s in enforce mode', async (_name, overrides, outcome) => {
    const { run, log } = gate('enforce');
    const res = await run(request(`https://${HL}/api/cockpit/ladder`, { token: await signToken(key, overrides) }));
    expect(res.status).toBe(403);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`outcome=${outcome}`));
  });

  it('refuses a service token on the hl AUD', async () => {
    const { run, log } = gate('enforce');
    const token = await signServiceToken(key, HUMAN_AUD, 'client-x.access');
    expect((await run(request(`https://${HL}/api/cockpit/ladder`, { token }))).status).toBe(403);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('outcome=not-allowed'));
  });

  it('refuses everything when the AUD or the emails are not set', async () => {
    const token = await signToken(key);
    for (const extra of [{ HL_ACCESS_AUD: '' }, { HL_ACCESS_ADMIN_EMAILS: '' }] as Record<string, string>[]) {
      const { run, log } = gate('enforce', extra);
      expect((await run(request(`https://${HL}/api/cockpit/ladder`, { token }))).status).toBe(403);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('outcome=not-configured'));
    }
  });

  it('returns 503 when the Access keys cannot be loaded', async () => {
    const verifier = createAccessVerifier(TEAM, { fetch: (async () => new Response('down', { status: 500 })) as unknown as typeof fetch });
    const run = createAccessGate({ env: env('enforce'), verifier, log: vi.fn() });
    expect((await run(request(`https://${HL}/api/cockpit/ladder`, { token: await signToken(key) }))).status).toBe(503);
  });

  it('never checks the cron and agent routes, even in enforce mode', async () => {
    const { run, log } = gate('enforce');
    expect(isNext(await run(request(`https://${ROUGE}/api/cron/ladder-watch`)))).toBe(true);
    expect(isNext(await run(request(`https://${ROUGE}/api/agent/action`, { method: 'POST' })))).toBe(true);
    expect(log).not.toHaveBeenCalled();
  });
});
