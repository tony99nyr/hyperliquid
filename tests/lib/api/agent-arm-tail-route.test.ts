/**
 * Pins the agent arm route (ADR-0010), a surface that can arm a live ladder. The kill
 * switch must block before auth, only the dedicated token may pass, and a bad request
 * must never reach the service.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const verifyCronBearer = vi.fn();
const agentArmTailLadder = vi.fn();
const isAgentArmEnabled = vi.fn();
const getAgentArmToken = vi.fn();

vi.mock('@/lib/infrastructure/auth/auth', () => ({
  verifyCronBearer: (...a: unknown[]) => verifyCronBearer(...a),
  getClientIdentifier: () => 'test-client',
}));
vi.mock('@/lib/agent-actions/agent-arm-service', () => ({
  agentArmTailLadder: (...a: unknown[]) => agentArmTailLadder(...a),
}));
vi.mock('@/lib/agent-actions/agent-action-config', () => ({
  isAgentArmEnabled: () => isAgentArmEnabled(),
  getAgentArmToken: () => getAgentArmToken(),
}));

import { POST } from '@/app/api/agent/arm-tail/route';
import { _resetRateLimits } from '@/lib/infrastructure/rate-limiting/in-memory-rate-limit';
import type { NextRequest } from 'next/server';

const ID = '26ff9c5f-eb38-4250-9bcf-3fb63689d76b';
const TOKEN = 't'.repeat(40);

function req(body: unknown = { ladderId: ID, arm: true }): NextRequest {
  return {
    json: async () => {
      if (body === '__throw__') throw new Error('bad json');
      return body;
    },
    headers: { get: () => null },
  } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetRateLimits();
  isAgentArmEnabled.mockReturnValue(true);
  getAgentArmToken.mockReturnValue(TOKEN);
  verifyCronBearer.mockReturnValue(true);
  agentArmTailLadder.mockResolvedValue({ armed: true, problems: [], title: 'BTC tail-campaign short', review: 'STRONG', preconditionHash: 'h' });
});

describe('POST /api/agent/arm-tail', () => {
  it('refuses everything when the kill switch is off, before auth', async () => {
    isAgentArmEnabled.mockReturnValue(false);
    const res = await POST(req());
    expect(res.status).toBe(403);
    expect(verifyCronBearer).not.toHaveBeenCalled();
    expect(agentArmTailLadder).not.toHaveBeenCalled();
  });

  it('checks the dedicated arm token and refuses a wrong one', async () => {
    verifyCronBearer.mockReturnValue(false);
    const request = req();
    const res = await POST(request);
    expect(res.status).toBe(401);
    expect(verifyCronBearer).toHaveBeenCalledWith(request, TOKEN);
    expect(agentArmTailLadder).not.toHaveBeenCalled();
  });

  it.each([
    ['a short id', { ladderId: '26ff9c5f', arm: true }],
    ['no arm flag', { ladderId: ID }],
    ['a string arm flag', { ladderId: ID, arm: 'true' }],
    ['a null body', null],
    ['bad JSON', '__throw__'],
  ])('refuses %s without a service call', async (_name, body) => {
    const res = await POST(req(body));
    expect(res.status).toBe(400);
    expect(agentArmTailLadder).not.toHaveBeenCalled();
  });

  it('arms and answers 200 when every check passed', async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, armed: true, preconditionHash: 'h' });
    expect(agentArmTailLadder).toHaveBeenCalledWith({ ladderId: ID, arm: true });
  });

  it('answers 409 with the problems on a refusal', async () => {
    agentArmTailLadder.mockResolvedValue({ armed: false, problems: ['Another tail-lane ladder is armed'], title: 't', review: null, preconditionHash: null });
    const res = await POST(req());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, armed: false, problems: ['Another tail-lane ladder is armed'] });
  });

  it('passes a checks-only request through and reports ok without an arm', async () => {
    agentArmTailLadder.mockResolvedValue({ armed: false, problems: [], title: 't', review: 'STRONG', preconditionHash: null });
    const res = await POST(req({ ladderId: ID, arm: false }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, armed: false });
    expect(agentArmTailLadder).toHaveBeenCalledWith({ ladderId: ID, arm: false });
  });

  it('reports an unknown outcome when the service throws', async () => {
    agentArmTailLadder.mockRejectedValue(new Error('armLadder cloid set failed'));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect((await res.json()).outcome).toContain('UNKNOWN');
  });
});
