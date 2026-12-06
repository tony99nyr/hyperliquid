import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// p59: the legacy JWT keys are turned off. The browser must read only the
// publishable key (Next inlines each name it reads into the client JS), and the
// server must read the new secret key before the legacy service-role JWT.

const createClient = vi.fn((_url: string, _key: string) => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: (url: string, key: string) => createClient(url, key) }));

const URL = 'https://example.supabase.co';

beforeEach(() => {
  vi.resetModules();
  createClient.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

function stubOnly(vars: Record<string, string>) {
  for (const name of [
    'NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_URL',
    'NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_ANON_KEY',
    'NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_HL_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_HL_SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'HL_TRADERS_SUPABASE_URL',
    'HL_TRADERS_SUPABASE_SERVICE_ROLE_KEY',
    'HL_TRADERS_SUPABASE_SECRET_KEY',
    'HL_SUPABASE_SERVICE_ROLE_KEY',
    'HL_SUPABASE_SECRET_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
  ]) {
    vi.stubEnv(name, vars[name] ?? undefined);
  }
}

describe('browser client key', () => {
  it('uses the publishable key and ignores the legacy anon key', async () => {
    stubOnly({
      NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_URL: URL,
      NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_ANON_KEY: 'legacy-anon-jwt',
      NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
    });
    const { getBrowserClient } = await import('@/lib/cockpit/supabase-browser');
    getBrowserClient();
    expect(createClient).toHaveBeenCalledWith(URL, 'sb_publishable_x');
  });

  it('refuses to start with only a legacy anon key', async () => {
    stubOnly({ NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_URL: URL, NEXT_PUBLIC_HL_SUPABASE_ANON_KEY: 'legacy-anon-jwt' });
    const { getBrowserClient } = await import('@/lib/cockpit/supabase-browser');
    expect(() => getBrowserClient()).toThrow(/PUBLISHABLE_KEY/);
  });
});

describe('service-role client key', () => {
  it('uses the secret key before the legacy service-role JWT', async () => {
    stubOnly({
      HL_TRADERS_SUPABASE_URL: URL,
      HL_TRADERS_SUPABASE_SERVICE_ROLE_KEY: 'legacy-service-jwt',
      HL_TRADERS_SUPABASE_SECRET_KEY: 'sb_secret_x',
    });
    const { getServiceRoleClient } = await import('@/lib/cockpit/supabase-server');
    getServiceRoleClient();
    expect(createClient).toHaveBeenCalledWith(URL, 'sb_secret_x');
  });
});
