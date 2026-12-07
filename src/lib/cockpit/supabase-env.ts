/**
 * The one place that decides which env names give the server-side Supabase
 * URL and key. The cockpit server client and every script read through it.
 * It holds no secret value and has no `server-only` import, so tsx scripts
 * can use it.
 *
 * The server key is the secret key (`sb_secret_...`) only. Supabase refuses the
 * legacy service-role JWT since 2026-12-06 (p59), so no legacy name is read: a
 * box with only the legacy key gets the clear "not configured" error, not a 401.
 * The NAS doctor (ops/nas/install.sh check) also fails without a secret key. An empty value counts as unset: the Vercel CLI has stored "" in
 * production before.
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

function firstSet(env: Env, names: string[]): string | undefined {
  return names.map((name) => env[name]).find((value) => value !== undefined && value.trim() !== '');
}

export function resolveSupabaseServerUrl(env: Env = process.env): string | undefined {
  return firstSet(env, URL_NAMES);
}

/** The server key: the first set secret key name, else undefined. */
export function resolveSupabaseServiceKey(env: Env = process.env): string | undefined {
  return firstSet(env, SECRET_KEY_NAMES);
}
