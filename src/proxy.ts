/**
 * Next.js proxy (the Next 16 name for middleware). It runs the Cloudflare
 * Access app-side check on every request except the static build files and the
 * cron routes. The matcher skips those only to save Active CPU on Hobby: the
 * exempt routes are decided in src/lib/infrastructure/auth/access-gate-business-logic.ts.
 */

import { createAccessGate } from '@/lib/infrastructure/auth/access-gate';

export const proxy = createAccessGate();

export const config = {
  matcher: ['/((?!_next/static/|_next/image$|favicon\\.ico$|api/cron/).*)'],
};
