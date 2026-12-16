# ADR-0011: The htf-trend drafter may arm its own fresh draft

Status: Accepted (2026-12-16, operator decision)

## Context

ADR-0008 makes the operator's arm the authorisation for a ladder's autonomous live
fires. The htf-trend live expression
([PREREGISTRATION_htf-trend-live.md](../scout/PREREGISTRATION_htf-trend-live.md)) drafts
one low-size live ladder per new daily 20-day channel breakout. The operator had to arm
it between 00:01 and 04:00 UTC, which is 19:01 to 23:00 US Eastern. An unarmed signal is
a missed trade, and the paper lane's capture audit already showed that missed entries
remove most of a thin edge.

On 2026-12-16 the operator changed the desk objective to steady returns, enabled the
drafter, and approved the recommendation that these entries fire without a tap, inside
fixed caps. htf-trend is the only lane that passed its pre-registered paper bar, and its
rule is mechanical: there is no judgement in the arm.

## Decision

**The operator pre-authorises the htf-trend drafter to arm the draft that it created in
the same cron cycle.** For those ladders the standing authorisation replaces the
per-ladder arm of ADR-0008. Each other ladder still needs the operator's arm (or the
agent arm of ADR-0010 for the tail lane).

The arm runs in production, inside the drafter, behind its own kill switch
`HTF_TREND_AUTO_ARM_ENABLED` (default OFF). It also needs `HTF_TREND_ALERT_ENABLED`.
`autoArmHtfDraft` arms only when every check passes
(`htf-trend-auto-arm-business-logic.ts`):

- `LADDER_LIVE_ENABLED` is on;
- the persisted ladder is exactly the plan that the drafter built from the signal: a
  live, operator-authored draft that is not archived, with the same title, caps, expiry
  and rungs (coin, side, action, gate, risk, stop fraction, leverage, entry deadline).
  The plan caps the risk at $10 and the notional at $400;
- the arm validation of the cockpit arm route passes with no warning, and the funding
  read (the funding fold-in can refuse the ladder);
- the account read is fresh and shows no position on the coin;
- the entry deadline is more than 5 minutes away;
- the event calendar is not exhausted (a blind calendar cannot rule out a print).

An input that does not read is a refusal. A refused draft stays a draft, and the Discord
ping says why, so the operator can still arm it by hand. The ping of an armed ladder says
`AUTO-ARMED`. The operator can disarm at any time.

The instant-fire confirmation of the cockpit arm route does not apply. This lane enters
with the breakout, so its gate is normally met at the arm. That is the frozen rule, not
an override.

## What does not change

- The drafter's selection rules decide what is drafted: one ladder per coin per signal
  day, no draft on a coin with a position or another ladder, the same-direction cap of 2,
  at most 2 drafts per run, and the event blackout.
- The fire path runs its whole guard stack at the entry: the kill switches, the
  precondition hash, the live circuit breaker and the book-heat ceiling.
- The code arms no draft that it did not create in the same cycle. A draft that failed
  its checks is never tried again by the code, and an edited draft is never armed.
- The auto-arm places no order. The arm changes the ladder's status.

## Consequences

- Up to 2 new live entries per day, each with about $10 of risk, can fire with no
  operator review. The lane's same-direction cap holds the stacked risk to 2 positions
  per direction.
- The live pre-registration count started on 2026-12-16 with the auto-arm in its terms.
  A KILL verdict of that registration ends this authority. The operator can withdraw it
  at any time by a message or by the flag.
- `htf-trend-auto-arm-service.ts` is the third copy of the arm orchestration (validation
  and precondition snapshot), after the cockpit arm route and `agent-arm-service.ts`. A
  new guard in the route must go into each.
- `armLadder` sets the status before it sets each rung's order id. After a throw the
  ladder can be armed: the ping says to read its status.
