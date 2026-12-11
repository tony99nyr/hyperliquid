# ADR-0010: The desk agent may arm a tail-lane ladder

Status: Accepted (2026-12-11, operator decision)

## Context

ADR-0008 makes the operator's arm the authorisation for a ladder's autonomous live
fires. The tail lane contract (LADDER_DESK_PLAYBOOK, 2026-12-05) repeated the rule: "the
operator arms every ladder. An agent never arms."

On 2026-12-10 the CPI print started a BTC breakdown. The desk agent drafted the tail
campaign and ran the panel. The gate printed at the 16:00 UTC close (47,214) while the
ladder was still a draft. The operator armed at 16:14 UTC, and the open filled at
22:45 UTC at 46,968. The wait for the arm cost about $600 of entry price on one coin.
A tail setup follows a catalyst within minutes, and the operator is often away.

The operator's objective for this capital is a 10x, and a total loss is acceptable
(tail lane contract). The operator asked for more freedom to act on clear setups.

## Decision

**The operator pre-authorises the desk agent to arm a tail-lane ladder when every check
below passes.** For those ladders the standing authorisation replaces the per-ladder
arm of ADR-0008. Each other ladder still needs the operator's arm.

The agent arms with `pnpm skill:arm-tail --ladder <id> --arm`. The script refuses unless:

- the title is a tail-lane title (`<BTC|ETH|SOL> tail-campaign <long|short>`), and the
  ladder is a live, operator-authored draft that is not archived;
- the arm validation of the cockpit arm route passes with no warning. This validation
  includes the tail contract checks at arm time;
- the review-ladder scorecard has no hard blocker;
- the decision ledger has exactly one open `armed` row linked to the ladder, with a
  probability of +2R from each of the four panel seats (event, technical, quant, flow);
- no entry gate is already met at the mark. The agent has no instant-fire override;
- no other tail-lane ladder is armed.

An input that does not read is a refusal.

After the arm the agent tells the operator at once: the entry, the stop and the loss at
the stop. The operator can disarm at any time.

## What does not change

- The fire path enforces the lane limits at each open and add: the 5% starter and
  campaign loss caps, the 10% heat cap, 3x gross, one campaign at a time, and no tail
  open while a BTC, ETH or SOL position is live.
- The production switches `LADDER_LIVE_ENABLED` and `LADDER_AUTOFIRE_ENABLED` gate every
  fire. The agent cannot set them.
- The agent has no signing key and places no order. The arm changes one database row.
- The agent does not arm a house ladder, a straddle leg, a runaway draft or any other
  ladder. It opens no position by another path. Discretionary closes stay with the
  operator (ADR-0009 actions need the operator's yes for each action).
- The panel vote has no authority. The panel finds defects, and the agent decides.

## Consequences

- At most 5% of equity per campaign rides on the agent's judgement with no operator
  review before the entry. On the decision date the lane had 0 of 30 attempts resolved,
  so no record shows that this judgement is good.
- The 30-attempt verdict of the tail lane also judges this authority. A KILL verdict
  ends it. The operator can withdraw it at any time by a message.
- The script repeats the orchestration of the arm route (validation, instant-fire
  check, precondition snapshot). A new guard in the route must also go into the script.
- The arm route's typed phrase does not apply to an agent arm. The ledger row with the
  four panel probabilities is the record of the decision in its place.
