/**
 * Cloudflare Access app-side check: the PURE rules (P1.9 of the iamrossi
 * platform plan). The cockpit is served on hl.iamrossi.com behind its own
 * Access application. The production *.vercel.app URL has no Vercel protection
 * on the Hobby plan, so `src/proxy.ts` checks the Access JWT on every request.
 *
 * Modes (env HL_ACCESS_MODE):
 * - `off` (unset): the proxy does nothing.
 * - `report`: the proxy logs each request that fails the check and lets it pass.
 * - `enforce`: the proxy refuses each request that fails the check. A page
 *   request on another host goes to the same path on the Access host, where
 *   Cloudflare asks Tony to sign in. A build file under /_next/ gets 403.
 * An unknown mode value is `enforce`: a typo must not open the cockpit.
 *
 * The machine routes keep their own bearer secrets and are exempt: their
 * callers (cron-job.org, the NAS, the agent script) cannot sign in to Access.
 */

export type AccessMode = 'off' | 'report' | 'enforce';

export const HL_ACCESS_TEAM_DOMAIN = 'https://iamrossi.cloudflareaccess.com';
const DEFAULT_HL_ACCESS_HOST = 'hl.iamrossi.com';

export interface AccessGateConfig {
  mode: AccessMode;
  /** The AUD of the hl Access application. Empty means not configured. */
  aud: string;
  adminEmails: string[];
  /** The hostname that Access protects. */
  host: string;
}

export function readAccessGateConfig(env: Record<string, string | undefined>): AccessGateConfig {
  const raw = (env.HL_ACCESS_MODE ?? '').trim().toLowerCase();
  const mode: AccessMode = raw === '' || raw === 'off' ? 'off' : raw === 'report' ? 'report' : 'enforce';
  const adminEmails = (env.HL_ACCESS_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const host = (env.HL_ACCESS_HOST ?? '').trim().toLowerCase() || DEFAULT_HL_ACCESS_HOST;
  return { mode, aud: (env.HL_ACCESS_AUD ?? '').trim(), adminEmails, host };
}

/** The routes with their own bearer secret. The check never runs on them. */
export function isAccessExemptPath(pathname: string): boolean {
  return pathname.startsWith('/api/cron/') || pathname === '/api/agent/action' || pathname === '/api/agent/arm-tail';
}

export type AccessOutcome =
  | 'pass'
  | 'not-configured'
  | 'no-token'
  | 'bad-token'
  | 'not-allowed'
  | 'keys-unavailable';

export type AccessAction =
  | { kind: 'next' }
  | { kind: 'deny'; status: 403 | 503 }
  | { kind: 'redirect'; location: string };

interface AccessRequestFacts {
  method: string;
  host: string;
  pathname: string;
  search: string;
}

/**
 * What the proxy does with a request, given the mode and the check outcome.
 * A build file under /_next/ is not a page: the proxy refuses it and does not
 * redirect it, because the client JS holds the Supabase anon key.
 */
export function accessAction(mode: AccessMode, outcome: AccessOutcome, req: AccessRequestFacts, accessHost: string): AccessAction {
  if (mode !== 'enforce' || outcome === 'pass') return { kind: 'next' };
  if (outcome === 'keys-unavailable') return { kind: 'deny', status: 503 };
  const isPage = !/^\/(api|_next)\//.test(req.pathname) && (req.method === 'GET' || req.method === 'HEAD');
  if (isPage && req.host.trim().toLowerCase().replace(/:\d+$/, '') !== accessHost) {
    return { kind: 'redirect', location: `https://${accessHost}${req.pathname}${req.search}` };
  }
  return { kind: 'deny', status: 403 };
}
