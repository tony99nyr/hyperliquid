/**
 * Logout route. Clears the session cookie so the next page load shows the PIN
 * gate. The cookie is httpOnly, so only the server can remove it. The route
 * needs no session: it only removes the caller's own cookie and grants nothing.
 * It refuses a cross-site request, so another site cannot sign the operator out.
 */

import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_AUTH_COOKIE_CONFIG } from '@/lib/infrastructure/auth/auth';

/** True when a browser says the request came from another site. Absent headers pass (non-browser callers). */
function isCrossSite(request: NextRequest): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return true;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== request.headers.get('host');
  } catch {
    return true;
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (isCrossSite(request)) {
    return NextResponse.json({ ok: false, error: 'Cross-site request refused' }, { status: 403 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_AUTH_COOKIE_CONFIG.name, '', {
    maxAge: 0,
    httpOnly: ADMIN_AUTH_COOKIE_CONFIG.httpOnly,
    secure: ADMIN_AUTH_COOKIE_CONFIG.secure,
    sameSite: ADMIN_AUTH_COOKIE_CONFIG.sameSite,
    path: ADMIN_AUTH_COOKIE_CONFIG.path,
  });
  return res;
}
