/**
 * Cloudflare Access app-side check: the request I/O around the pure rules in
 * access-gate-business-logic.ts. `src/proxy.ts` is the only caller.
 *
 * The check reads the token from the `Cf-Access-Jwt-Assertion` header, which
 * Cloudflare adds to each request it passes, or else from the
 * `CF_Authorization` cookie. It accepts only Tony's human sign-in on the hl
 * Access application: a good signature, issuer and expiry, the hl AUD, an
 * allowed email, and no service token.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { createAccessVerifier, humanEmail, type AccessVerifier } from './access-verify';
import {
  accessAction,
  HL_ACCESS_TEAM_DOMAIN,
  isAccessExemptPath,
  readAccessGateConfig,
  type AccessGateConfig,
  type AccessOutcome,
} from './access-gate-business-logic';

const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';
const ACCESS_COOKIE = 'CF_Authorization';

export interface AccessGateDeps {
  /** Read on each request, so a changed env value needs no new instance (tests). */
  env?: Record<string, string | undefined>;
  verifier?: AccessVerifier;
  log?: (line: string) => void;
}

async function checkAccess(request: NextRequest, config: AccessGateConfig, verifier: AccessVerifier): Promise<AccessOutcome> {
  if (!config.aud || config.adminEmails.length === 0) return 'not-configured';
  const token = request.headers.get(ACCESS_JWT_HEADER) ?? request.cookies.get(ACCESS_COOKIE)?.value;
  if (!token) return 'no-token';
  let claims;
  try {
    claims = await verifier.verifyToken(token);
  } catch {
    return 'keys-unavailable';
  }
  if (!claims) return 'bad-token';
  return humanEmail(claims, { humanAud: config.aud, adminEmails: config.adminEmails }) ? 'pass' : 'not-allowed';
}

export function createAccessGate(deps: AccessGateDeps = {}): (request: NextRequest) => Promise<NextResponse> {
  let verifier = deps.verifier;
  const log = deps.log ?? ((line: string) => console.warn(line));

  return async function accessGate(request: NextRequest): Promise<NextResponse> {
    const config = readAccessGateConfig(deps.env ?? process.env);
    const { pathname, search } = request.nextUrl;
    if (config.mode === 'off' || isAccessExemptPath(pathname)) return NextResponse.next();

    verifier ??= createAccessVerifier(HL_ACCESS_TEAM_DOMAIN);
    const outcome = await checkAccess(request, config, verifier);
    const host = request.headers.get('host') ?? request.nextUrl.host;
    if (outcome !== 'pass') {
      log(`[access] mode=${config.mode} outcome=${outcome} method=${request.method} host=${host} path=${pathname}`);
    }

    const action = accessAction(config.mode, outcome, { method: request.method, host, pathname, search }, config.host);
    if (action.kind === 'next') return NextResponse.next();
    if (action.kind === 'redirect') return NextResponse.redirect(action.location, 307);
    return NextResponse.json({ ok: false, error: 'Cloudflare Access sign-in required' }, { status: action.status });
  };
}
