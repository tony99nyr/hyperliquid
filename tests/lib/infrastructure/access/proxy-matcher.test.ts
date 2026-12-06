import { describe, expect, it, vi } from 'vitest';
// Next's own matcher compiler: the regex the deployed proxy really runs. Its type
// declarations leave the function out, so the import names its shape.
import * as staticInfo from 'next/dist/build/analysis/get-page-static-info';

vi.mock('@/lib/infrastructure/auth/access-gate', () => ({ createAccessGate: () => () => undefined }));

import { config } from '@/proxy';

const { getMiddlewareMatchers } = staticInfo as unknown as {
  getMiddlewareMatchers: (matcher: unknown, nextConfig: object) => Array<{ regexp: string }>;
};
const matchers = getMiddlewareMatchers(config.matcher, {});
const runs = (path: string) => matchers.some((m) => new RegExp(m.regexp).test(path));

describe('src/proxy.ts matcher, compiled as Next compiles it', () => {
  it.each(['/_next/image', '/favicon.ico', '/api/cron/ladder-watch'])('skips %s', (path) => {
    expect(runs(path)).toBe(false);
  });

  it('runs on the static build files, which hold the Supabase anon key', () => {
    expect(runs('/_next/static/chunks/main.js')).toBe(true);
    expect(runs('/_next/static/chunks/app/cockpit/page-0a1b2c.js')).toBe(true);
  });

  it.each(['/api/cronx', '/api/cron', '/_next/staticx', '/_next/imagex', '/favicon.icox', '/api/agent/action', '/cockpit', '/'])('runs on %s', (path) => {
    expect(runs(path)).toBe(true);
  });
});
