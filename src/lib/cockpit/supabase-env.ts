/**
 * The one place that decides which env names give the server-side Supabase
 * URL and key. The cockpit server client and every script read through it.
 * It holds no secret value and has no `server-only` import, so tsx scripts
 * can use it.
 *
 * The key order matters (p59, 2026-12-06): the new secret key (`sb_secret_...`)
 * comes first. The legacy service-role JWT is only a fallback for an old
 * .env.local, because Tony turns the legacy JWT keys off in Supabase. An empty
 * value counts as unset: the Vercel CLI has stored "" in production before.
 */

type Env = Record<string, string | undefined>;

const URL_NAMES = [
  'HL_TRADERS_SUPABASE_URL',
  'HL_SUPABASE_URL',
  'NEXT_PUBLIC_HL_SUPABASE_URL',
  'SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
];
const SECRET_KEY_NAMES = ['HL_TRADERS_SUPABASE_SECRET_KEY', 'HL_SUPABASE_SECRET_KEY'];
const LEGACY_SERVICE_ROLE_NAMES = [
  'HL_TRADERS_SUPABASE_SERVICE_ROLE_KEY',
  'HL_SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
];

function firstSet(env: Env, names: string[]): string | undefined {
  return names.map((name) => env[name]).find((value) => value !== undefined && value.trim() !== '');
}

export function resolveSupabaseServerUrl(env: Env = process.env): string | undefined {
  return firstSet(env, URL_NAMES);
}

let warnedLegacy = false;

/**
 * The service-role key: the secret key, else a legacy service-role JWT with a
 * warning, else undefined. The default console warning comes once per process.
 */
export function resolveSupabaseServiceKey(env: Env = process.env, warn?: (line: string) => void): string | undefined {
  const secret = firstSet(env, SECRET_KEY_NAMES);
  if (secret) return secret;
  const legacy = firstSet(env, LEGACY_SERVICE_ROLE_NAMES);
  if (legacy && (warn || !warnedLegacy)) {
    if (!warn) warnedLegacy = true;
    (warn ?? console.warn)('[supabase] using a legacy service-role JWT: set HL_TRADERS_SUPABASE_SECRET_KEY. The legacy JWT keys are turned off in Supabase (p59).');
  }
  return legacy;
}
