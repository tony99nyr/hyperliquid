# Pre-registration: listing-short, live at small size

Drafted 2026-12-12. **Status: IN EFFECT.** The operator enabled `LISTING_SHORT_ALERT_ENABLED` in production and the count started at zero. `Enabled on: 2026-12-14 (UTC)`. The first drafter run recorded 235 known coins at 00:20 UTC and drafted nothing.

## Why live, and why small

The [astra round 2 screen](ASTRA_ALPHA_FINDINGS_2026-12-12_round2.md) qualified one rule for a forward test: short a new native perp from day 1 to day 7. New perps arrive about once a month, so the [paper registration](PREREGISTRATION_listing-distribution.md) needs more than a year to reach 15 closes. On 2026-12-12 the operator chose to forward-test the rule live at small size from the start. The account is set-aside risk capital.

The evidence is a screen, not proof. The held-out sample is 46 trades with an adjusted p of 0.067. The desk replay of 94 listings has a mean of +6.7% net a trade and a median of -7.4%: most trades lose a little and a few pay. The result can be one common decline of new tokens in 2025 and 2026. The fill cost on a young perp is an assumption.

## Frozen trade

1. The drafter sees every new native perp of the Hyperliquid universe after the enable date. It skips a coin with a mixed-case name, because the fire path cannot read its mark.
2. Entry time: the first UTC 4h boundary strictly after the first funding hour, plus 24 h. The same anchor as the paper lane.
3. One short of about $250 notional ($30 risk at a 12% stop). The entry gate stays open for one hour after the entry time.
4. Stop 12% above the fill, resting on the exchange. A gap through the stop can lose more than $30.
5. Cover at entry time + 6 days, on the first watcher tick after that time. No target, no adds, no stop move, no discretion.
6. At most two ladders of the lane open at once (the paper lane allows three). Two slipped stops fit under the standing 15% book-heat ceiling. A third does not.
7. The operator arms each draft or skips it. The desk runs the 4-skeptic panel first. A skip is recorded with its reason. Do not change the levels.

## Differences from the paper lane

- Two concurrent positions, not three.
- The draft appears as soon as the first funding row exists (about a day before the entry), not in the last four hours.
- A listing that the drafter sees less than 30 minutes before the entry time is a miss.
- The operator can skip a listing. Record each skip: a skipped winner or loser is part of the review.

## Decision bars

One R is $30. The count is closed fired entries of the `listing-short` family in the expectancy ledger (`pnpm skill:ladder-expectancy`), net of fees and funding.

- **KILL.** Turn the flag off when the cumulative net is at or below -$150 (-5R) at any count, or when the cumulative net is below zero after 12 closes.
- **REVIEW at 15 closes.** Continue at the same size only when the mean net is at least +0.20R and the result does not rest on one trade (remove the best trade: the rest must be above zero).
- **No size-up** before the review. A size-up is a new registration.
- A fill problem (an entry or a cover that slips more than 1% from the mark of the tick) is recorded per trade. Three of them in the first ten closes stop the lane for a review of the cost assumption.

## Operation

The drafter runs on the full ticks of the production ladder-watch cron, behind `LISTING_SHORT_ALERT_ENABLED` (default OFF). The first run stores the current universe and drafts nothing. It never arms. Runbook: [LADDER_OPERATOR_RUNBOOK.md](../LADDER_OPERATOR_RUNBOOK.md), "listing-short drafter".
