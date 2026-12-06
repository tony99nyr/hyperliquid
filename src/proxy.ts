/**
 * Next.js proxy (the Next 16 name for middleware). It runs the Cloudflare
 * Access app-side check on every request except the image route, the favicon
 * and the cron routes. The matcher skips those only to save Active CPU on
 * Hobby: the exempt routes are decided in
 * src/lib/infrastructure/auth/access-gate-business-logic.ts.
 *
 * The check must run on /_next/static: the client JS holds the Supabase anon
 * key, so a bundle served without the check gives the key to anyone who knows
 * the *.vercel.app URL.
 */

import { createAccessGate } from '@/lib/infrastructure/auth/access-gate';

export const proxy = createAccessGate();

export const config = {
  matcher: ['/((?!_next/image$|favicon\\.ico$|api/cron/).*)'],
};
