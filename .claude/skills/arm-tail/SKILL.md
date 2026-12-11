---
name: arm-tail
description: Arm one DRAFT tail-lane ladder under the operator's standing authorisation (ADR-0010). Use only for a ladder titled "<BTC|ETH|SOL> tail-campaign <long|short>", after the 4-skeptic panel ran and the decision ledger row is written. ACTION skill - it arms a live ladder. It never arms a ladder outside the tail lane, and it places no order.
---

# arm-tail (action, tail lane only)

Single purpose: arm one draft tail-lane ladder when every check passes. The authority and
its limits are in [ADR-0010](../../../docs/adr/0010-agent-arm-tail-lane.md). The lane
contract is in `docs/LADDER_DESK_PLAYBOOK.md` ("Tail lane contract").

## Protocol

1. Draft the ladder (`mode: 'live'`, tail-lane title, stop, expiry at most 14 days).
2. Run the 4-skeptic panel (event, technical, quant, flow). Each seat states P(+2R). The
   vote has no authority: fix or accept each defect and say which.
3. Run `pnpm skill:review-ladder --id <id>`. Clear every blocker.
4. Write the ledger row before the arm, and after the last edit of the ladder:
   `pnpm skill:decision-ledger add --setup tail-campaign ... --decision armed --panel event=..,technical=..,quant=..,flow=.. --ladder <id> --write`
5. Checks only: `pnpm skill:arm-tail --ladder <id>` (the full id). Read every problem line.
6. Arm: `pnpm skill:arm-tail --ladder <id> --arm`.
7. Tell the operator at once: the entry, the stop and the loss at the stop.

The script calls production (`POST /api/agent/arm-tail`). It needs `AGENT_ACTION_URL` and
`AGENT_ARM_TOKEN` in `.env.local`, and `AGENT_ARM_ENABLED=true` in production. On an
HTTP 500 or a timeout the outcome is unknown: read the ladder status before any retry.

## Discipline

- A refusal is final for that state of the ladder. Do not arm by another path, and do not
  edit the ledger or the ladder only to pass a check.
- The script has no instant-fire override. When the mark already meets the gate, the
  setup has left: redraft at a new level, or stand down.
- One campaign at a time. Disarm the ladder when its campaign ends.
- Never use this skill for a house ladder, a straddle leg or a runaway draft. The
  operator arms those.
- The operator can withdraw the authority by a message. Stop at once when that happens.
