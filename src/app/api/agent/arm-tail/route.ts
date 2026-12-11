/**
 * POST /api/agent/arm-tail: the desk agent arms one DRAFT tail-lane ladder (ADR-0010).
 *
 *   { ladderId, arm: false }  -> run every check and report. Changes nothing.
 *   { ladderId, arm: true }   -> arm the ladder when every check passes.
 *
 * The agent calls this from outside production with a dedicated bearer token. The
 * endpoint arms a tail-lane ladder only, and only through the gate in
 * agent-arm-service.ts. Gated by AGENT_ARM_ENABLED (default OFF). Arming moves no money.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyCronBearer, getClientIdentifier } from '@/lib/infrastructure/auth/auth';
import { checkRateLimit } from '@/lib/infrastructure/rate-limiting/in-memory-rate-limit';
import { extractErrorMessage } from '@/lib/infrastructure/logging/logger';
import { isAgentArmEnabled, getAgentArmToken } from '@/lib/agent-actions/agent-action-config';
import { agentArmTailLadder } from '@/lib/agent-actions/agent-arm-service';

export const dynamic = 'force-dynamic';

const MAX_PER_MIN = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest): Promise<NextResponse> {
  // 1) Kill switch FIRST: when off the endpoint does nothing, for anyone.
  if (!isAgentArmEnabled()) {
    return NextResponse.json({ ok: false, error: 'Agent arm disabled (AGENT_ARM_ENABLED off)' }, { status: 403 });
  }
  // 2) The dedicated token only. The admin PIN and the agent-action token do not open this route.
  if (!verifyCronBearer(request, getAgentArmToken())) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  // 3) Rate limit before any work.
  const limit = checkRateLimit(`agent-arm:${getClientIdentifier(request)}`, MAX_PER_MIN, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });

  let body: { ladderId?: unknown; arm?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }
  const ladderId = typeof body?.ladderId === 'string' ? body.ladderId.trim() : '';
  if (!UUID.test(ladderId)) return NextResponse.json({ ok: false, error: 'ladderId must be a full ladder id' }, { status: 400 });
  if (typeof body.arm !== 'boolean') return NextResponse.json({ ok: false, error: 'arm must be true or false' }, { status: 400 });

  try {
    const result = await agentArmTailLadder({ ladderId, arm: body.arm });
    // ok = every check passed. A refusal is a 409: the request was valid, the state did not allow it.
    const ok = result.problems.length === 0;
    return NextResponse.json({ ok, ...result }, { status: ok ? 200 : 409 });
  } catch (e) {
    // The transition may have happened before the failure: the caller must read the ladder.
    return NextResponse.json({ ok: false, error: extractErrorMessage(e), outcome: 'UNKNOWN: read the ladder status before any retry' }, { status: 500 });
  }
}
