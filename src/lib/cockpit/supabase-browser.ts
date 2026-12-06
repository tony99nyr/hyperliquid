/**
 * Browser Supabase client (publishable key, the anon role). Used by the cockpit
 * UI to READ cockpit rows and subscribe to Postgres realtime per session. The
 * publishable key + RLS
 * (select-only for anon) make this safe to ship to the phone — it can read live
 * trade state but cannot write. All writes go through the server service-role
 * client. See ADR-0002.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

/**
 * Lazily construct the anon (read + realtime) client from public env vars.
 *
 * The Vercel Supabase Marketplace integration injects the public vars with an
 * `HL_` prefix. Accept those first, then fall back to the unprefixed names for
 * portability.
 *
 * Read only the publishable key names, never the legacy JWT anon key names:
 * Next.js inlines each name read here into the client JS, and the legacy anon
 * key leaked that way (p59, 2026-12-06). The legacy JWT keys are turned off. Only `NEXT_PUBLIC_*`
 * vars are inlined into the browser bundle, so the server-only `HL_SUPABASE_URL`
 * fallback is a dev-only convenience and resolves to undefined client-side.
 */
export function getBrowserClient(): SupabaseClient {
  if (client) return client;

  // NOTE: the new project's Vercel integration emitted these public vars with a
  // doubled/missing-underscore prefix (`NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_*`).
  // We read them verbatim as they exist on Vercel rather than renaming.
  const url =
    process.env.NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_URL ??
    process.env.NEXT_PUBLIC_HL_SUPABASE_URL ??
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.HL_SUPABASE_URL;
  const publishableKey =
    process.env.NEXT_PUBLIC_HL_TRADERS_HL_TRADERSSUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_HL_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error(
      'Supabase browser client not configured: set NEXT_PUBLIC_HL_SUPABASE_URL and NEXT_PUBLIC_HL_SUPABASE_PUBLISHABLE_KEY (or the unprefixed names)',
    );
  }

  client = createClient(url, publishableKey, {
    auth: { persistSession: false },
  });
  return client;
}
