# Pre-registration: the live structural trail of the tail lane

Registered 2026-12-15, before the first campaign that uses it. Operator decision: "Build now"
(2026-12-15), after the Astra round 5 reply
([ASTRA_ALPHA_PLAN_2026-12-15_round5.md](ASTRA_ALPHA_PLAN_2026-12-15_round5.md)).

## What changes

The tail lane contract (LADDER_DESK_PLAYBOOK, "Tail lane contract") already sets the exit:
"Trail the stop on closed 4h structure." Until now the desk moved that stop by hand, with an
operator tap for each move. From this change the ladder engine moves it.

- A tail ladder carries one `stop_move` rung with `moveTo: 'swing4h'`.
- The rule is the frozen shadow rule `swing4h-v1`, called from the same function
  (`trailedStop` in `decision-ledger-business-logic.ts`): the stop moves to each confirmed
  4h swing, two bars on each side, on the 4h bars that opened after the open filled. It only
  tightens. It never moves to the wrong side of the last 4h close.
- The engine reads on each 15-minute tick and moves the stop on the first tick after a 4h
  close that confirms a swing.
- A stop move now places one stop for the whole position and cancels each older stop row
  that is not tighter. At most one add of a campaign fires per 15-minute candle.

## What does not change

- The exit rule, the 5% campaign risk, the 10% heat cap, 3x gross, two adds, 14 days, one
  campaign at a time, the coins (BTC, ETH, SOL), and the event rule.
- The 30-attempt count and its stop rule. The count does not restart: the rule that scores
  an armed campaign is the rule the contract already named. This change removes the manual
  step and the delay of that step.
- No discretionary move to breakeven. The operator may still tighten a stop or close.

## What the desk measures

For each armed campaign from this date, the retro records beside the ledger row:

1. The realised net R of the campaign and the shadow R of the same row (`swing4h-v1`).
   The two use the same exit rule, so the difference is execution: entry slip, the adds,
   funding, and the delay between a 4h close and the live move.
2. The best open profit of the campaign in R, and the share of it that the exit kept.
3. Each tick on which the trail could not read (the skip reason), and each stop row that a
   move cancelled.

## Decision rule

- At 10 armed campaigns with the live trail: if the realised exit price is worse than the
  shadow exit price by more than 0.25R on average, find the cause before the next arm.
- A trail that fails to move a stop for a full 4h bar while the rule asked for a move is an
  outage. Fix it before the next arm.
- A wider trail (a daily swing, a 28-day hold) is a different rule. It needs its own
  pre-registration and a shadow comparison first. Do not edit `swing4h-v1`.

## Limits

- The live stop moves up to 15 minutes after the 4h close, and the shadow moves at the close.
- The live bars start at the exchange fill of the open, read from the account fills. The
  shadow starts at its trigger time. The two can differ by one bar at a 4h boundary.
- The live trail moves only when the account fills show that the held position is the one
  the ladder opened (its opening fill is within three minutes of the open's claim). A read
  that fails moves nothing and pages the operator.
- The live bars are HL 4h candles. The shadow builds its 4h bars from 1h candles. Both sit
  on the UTC 4h grid.
- The trail stops at the ladder expiry. The resting stop stays on the exchange.
