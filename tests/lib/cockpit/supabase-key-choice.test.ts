import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveSupabaseServerUrl, resolveSupabaseServiceKey } from '@/lib/cockpit/supabase-env';

// p59: the legacy JWT keys are turned off. The browser must read only the
// publishable key (Next inlines each NEXT_PUBLIC name the code reads into the
// client JS), and the server must read the new secret key first.

const URL = 'https://example.supabase.co';

describe('browser client key', () => {
  const createClient = vi.fn((_url: string, _key: string) => ({}));

  beforeEach(() => {
    vi.resetModules();
    createClient.mockClear();
    vi.doMock('@supabase/supabase-js', () => ({ createClient: (url: string, key: string) => createClient(url, key) }));
    for (const name of [
      'NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_URL',
      'NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_PUBLISHABLE_KEY',
      'NEXT_PUBLIC_HL_SUPABASE_PUBLISHABLE_KEY',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    ]) {
      vi.stubEnv(name, '');
    }
    vi.stubEnv('NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_URL', URL);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('@supabase/supabase-js');
  });

  it('uses the first publishable key that is not empty', async () => {
    vi.stubEnv('NEXT_PUBLIC_HL_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_x');
    const { getBrowserClient } = await import('@/lib/cockpit/supabase-browser');
    getBrowserClient();
    expect(createClient).toHaveBeenCalledWith(URL, 'sb_publishable_x');
  });

  it('refuses to start with only a legacy anon key', async () => {
    vi.stubEnv('NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_ANON_KEY', 'legacy-anon-jwt');
    const { getBrowserClient } = await import('@/lib/cockpit/supabase-browser');
    expect(() => getBrowserClient()).toThrow(/PUBLISHABLE_KEY/);
  });
});

describe('service-role client key', () => {
  it('builds the server client with the secret key before the legacy JWT', async () => {
    vi.resetModules();
    const createClient = vi.fn((_url: string, _key: string) => ({}));
    vi.doMock('@supabase/supabase-js', () => ({ createClient: (url: string, key: string) => createClient(url, key) }));
    vi.stubEnv('HL_TRADERS_SUPABASE_URL', URL);
    vi.stubEnv('HL_TRADERS_SUPABASE_SERVICE_ROLE_KEY', 'legacy-service-jwt');
    vi.stubEnv('HL_TRADERS_SUPABASE_SECRET_KEY', 'sb_secret_x');
    try {
      const { getServiceRoleClient } = await import('@/lib/cockpit/supabase-server');
      getServiceRoleClient();
      expect(createClient).toHaveBeenCalledWith(URL, 'sb_secret_x');
    } finally {
      vi.unstubAllEnvs();
      vi.doUnmock('@supabase/supabase-js');
    }
  });
});

describe('no source file reads a Supabase key that must not reach the browser', () => {
  // Next inlines every process.env.NEXT_PUBLIC_* read, whatever its place in a
  // fallback chain. A legacy anon or a secret key name here would leak again.
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  }

  it('finds no NEXT_PUBLIC anon, service-role or secret key read under src', () => {
    const bad = files(path.resolve(__dirname, '../../../src')).filter((file) =>
      /process\.env\.NEXT_PUBLIC_\w*(ANON_KEY|SERVICE_ROLE|SECRET)/.test(readFileSync(file, 'utf8')),
    );
    expect(bad).toEqual([]);
  });
});

describe('resolveSupabaseServiceKey', () => {
  it('uses the secret key before the legacy service-role JWT, with no warning', () => {
    const warn = vi.fn();
    const key = resolveSupabaseServiceKey(
      { HL_TRADERS_SUPABASE_SERVICE_ROLE_KEY: 'legacy-service-jwt', HL_SUPABASE_SECRET_KEY: 'sb_secret_x' },
      warn,
    );
    expect(key).toBe('sb_secret_x');
    expect(warn).not.toHaveBeenCalled();
  });

  it('skips an empty secret key value', () => {
    expect(resolveSupabaseServiceKey({ HL_TRADERS_SUPABASE_SECRET_KEY: '', HL_SUPABASE_SECRET_KEY: 'sb_secret_x' })).toBe('sb_secret_x');
  });

  it('falls back to a legacy JWT with a warning that names the fix', () => {
    const warn = vi.fn();
    expect(resolveSupabaseServiceKey({ HL_TRADERS_SUPABASE_SERVICE_ROLE_KEY: 'legacy-service-jwt' }, warn)).toBe('legacy-service-jwt');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('HL_TRADERS_SUPABASE_SECRET_KEY'));
  });

  it('returns undefined with no key, and the URL skips empty values', () => {
    expect(resolveSupabaseServiceKey({})).toBeUndefined();
    expect(resolveSupabaseServerUrl({ HL_TRADERS_SUPABASE_URL: '', HL_SUPABASE_URL: URL })).toBe(URL);
  });
});
