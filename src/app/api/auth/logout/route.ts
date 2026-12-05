/**
 * Logout route. Clears the session cookie so the next page load shows the PIN
 * gate. The cookie is httpOnly, so only the server can remove it. The route
 * needs no session: it only removes the caller's own cookie and grants nothing.
 * It refuses a cross-site request, so another site cannot sign the operator out.
 */

import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_AUTH_COOKIE_CONFIG } from '@/lib/infrastructure/auth/auth';

/**
 * True when a browser says the request came from another site. Sec-Fetch-Site
 * decides when the browser sends it. Older browsers send only Origin or Referer, which
 * must then name the request's own origin (scheme and host). A request with none of the three is
 * not from a browser and passes.
 */
function isCrossSite(request: NextRequest): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite) return fetchSite !== 'same-origin';
  // A browser that sends no Sec-Fetch-Site still sends Origin or Referer on a POST.
  const source = request.headers.get('origin') ?? request.headers.get('referer');
  if (!source) return false;
  try {
    return new URL(source).origin !== request.nextUrl.origin;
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
