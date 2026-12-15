# Astra round 5 (2026-12-15): how the desk finds and takes large wins

Reply of `gpt-6.3-astra` (high effort, read-only, no network) to the operator question "How do we discover and hit on some big wins? What do we need?". Copied verbatim below. Its census figures, odds and repo claims are not yet verified by the desk.

---

# Round 5 — How this desk finds and takes large wins

**My recommendation is to build a discretionary catalyst desk that uses automation to execute and hold exceptional trades. Confidence 8/10.**

Concentrate research on events that change what a substantial buyer or seller must do over the following days. Take the trade after the market confirms the direction. Concentrate capital in the strongest opportunities. Let a successful campaign become large relative to the account.

I would keep the present 5% campaign risk initially. I would change how the desk discovers opportunities, how it manages its winners, and eventually which instruments it can trade.

There is an uncomfortable finding from this round. I examined the local price history to establish how often the moves needed for a large win actually occurred. **Even with perfect foresight about entry and direction, there were very few periods in which the present instruments and exit method could deliver the required result.**

That finding changes where I would spend the next three months.

### Evidence and assumptions

- I read the requested documents, the earlier findings, relevant execution code and locally cached market data.
- All calculations below are new, read-only calculations. I ran no repository build, test, lint or validation commands. I made no network requests or changes.
- **UNVERIFIED** applies to forward-looking probabilities, proposed thresholds, market-frequency estimates, development costs and current external source availability. These are my estimates and recommendations.
- Historical observations have their source paths beside them. I could not verify current production state.

---

# 1. The arithmetic of 10x

## What a winner must earn

Define **1R as the campaign's initial all-in risk budget**. At $1,000 with 5% risk, 1R is $50. Recalculate it from current equity before each new campaign.

| Campaign outcome | Account gain at 5% risk | Account after one win | Consecutive wins to reach $10,000 |
|---|---:|---:|---:|
| +2R | 10% | $1,100 | 25 |
| +5R | 25% | $1,250 | 11 |
| +10R | 50% | $1,500 | 6 |
| +20R | 100% | $2,000 | 4 |
| +40R | 200% | $3,000 | 3 |
| +180R | 900% | $10,000 | 1 |

A single 10x account win would require 180R at present sizing. Even at 3x gross exposure from entry, it would take a 300% favorable price move before costs.

Forget that as the primary plan.

The achievable shape of a successful 10x attempt is several large campaigns, compounded, with ordinary losses and smaller wins in between.

## Five possible paths

I calculated exact first-passage probabilities using a discrete probability tree.

**UNVERIFIED model assumptions**

- 24 completed campaigns per year.
- Independent outcomes and constant hit rates.
- Each winner earns the stated R after costs. Every other campaign loses 1R.
- Risk compounds against current equity.
- Stop upon reaching $10,000 or falling below $200.
- The operator resumes after the $500 review. No deposits.
- No lane termination, exceptional gaps or additional trading income in this table.

The wins-needed column is the number of winners required to finish above $10,000 after 72 attempts. A path can touch the target earlier with fewer winners.

| Path | Risk | Winner | Hit rate | Wins needed / 72 | 10x 1yr | 10x 3yr | Ruin 1yr | Ruin 3yr |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Frequent modest wins | 5% | 2R | 40% | 41 | 0% | 0.32% | 0% | 0.03% |
| Medium winners | 5% | 5R | 18% | 22 | 0.008% | 0.98% | 0% | 7.1% |
| Large winners | 5% | 10R | 9% | 14 | 0.10% | 1.52% | 0% | 31.5% |
| **Strong selection** | **5%** | **10R** | **12%** | **14** | **0.61%** | **9.55%** | **0%** | **11.3%** |
| Double the risk | 10% | 10R | 9% | 13 | 2.00% | 5.07% | 40.2% | 81.2% |
| Exceptional winners | 5% | 20R | 4.5% | 9 | 0.50% | 2.55% | 0% | 53.7% |

The zeroes for one-year ruin at 5% are mathematical consequences of the assumptions. Twenty-four consecutive 5% losses leave $292. A gap can change that.

The calculation is simple. After \(w\) wins in \(n\) attempts, with risk fraction \(f\) and winning multiple \(M\),

\[
E_n=1000(1+fM)^w(1-f)^{n-w}
\]

The probability tree removes paths that have already reached either boundary.

**I recommend pursuing the strong-selection path.** Its 12% hit rate on realized 10R winners is an ambitious research objective. I have no evidence this desk can achieve it today.

The comparison between the third and fourth rows matters. Improving the 10R hit rate by three percentage points increases the modeled three-year chance of success sixfold. Doubling risk also increases the chance, but produces substantially worse results than good selection.

### Smaller wins and scratches matter enormously

Suppose the campaigns that fail to reach 10R average a loss of 0.65R. This represents a mix of stops, scratches and smaller profits.

| Realized 10R hit rate | 10x in 3 years | Ruin in 3 years |
|---:|---:|---:|
| 3% | 0.004% | 45.4% |
| 6% | 0.64% | 11.6% |
| 8% | 3.92% | 4.1% |
| 10% | 12.83% | 1.4% |

Same assumptions, replacing the losing payoff with −0.65R.

The important discovery target is a distribution with some 10–20R winners, useful 2–5R winners and relatively inexpensive failures. A pure strategy of buying lottery-like opportunities and repeatedly losing the full stake is unlikely to work.

## Are the contract caps wrong?

The operative contract is `docs/LADDER_DESK_PLAYBOOK.md`, lines 456–570. The implementation is `src/lib/ladder/tail-lane-business-logic.ts` and `src/lib/ladder/tail-lane-gate-service.ts`.

| Constraint | Current | My decision |
|---|---|---|
| Starter risk | 5% all-in | Keep 5% initially |
| Campaign loss from starting equity | 5% | Keep 5% initially |
| Book heat | 10% marked equity | Keep initially. Consider 15% alongside a later sizing increase |
| Gross exposure | 3x equity | Keep |
| Simultaneous campaigns | One | Keep for BTC, ETH and SOL |
| Adds | Two | Keep |
| Instruments | BTC, ETH, SOL | **Research expansion immediately** |
| Maximum duration | 14 days | **Research 28 days immediately** |
| Early profit taking | None | Keep |

The open and add exposure limits do not prevent a 10R campaign. I show an example in section 4.

The **instrument restriction is the most important limitation on large outcomes**. The time limit is the second. The exit method deserves separate examination.

The 10% heat cap is less generous than it sounds. It counts the distance from the current mark to the resting stop, plus pending entries, including the campaign's own pending adds. A profitable position can consume the entire heat allowance through its unrealized profit.

Source: `src/lib/ladder/tail-lane-business-logic.ts`, `src/lib/ladder/tail-lane-gate-service.ts`.

If the desk establishes positive expectancy, I would consider increasing starter and campaign risk to 7.5%, heat to 15%, and retaining 3x gross. This is a future operator decision. The present registration prohibits increasing size without evidence.

---

# 2. Where large moves come from

## First, how many large moves actually exist?

I ran a descriptive census on the local Hyperliquid 4h candles. This was a feasibility calculation, with no search for profitable entry rules.

For every 4h opening price from January 1, 2025 through October 14, 2026:

- Allow either direction with hindsight.
- Apply a 3% initial stop.
- Count whether a subsequent completed 4h close reaches the specified favorable move before the stop.
- Require the move within 14 or 28 days.
- Group successful entry times using a 28-day separation to reduce repeated counting of the same move.

The sample covers 652 days. Each coin and the combined majors are grouped separately.

Source: `data/backups/hyperliquid-study/htf-entry-delay/{BTC,ETH,SOL,HYPE}_4h.json`.

| Favorable move within 14 days | BTC | ETH | SOL | Majors combined | HYPE |
|---|---:|---:|---:|---:|---:|
| 16% | 10 | 18 | 20 | 21 | 21 |
| 25% | 2 | 10 | 14 | 14 | 18 |
| **33%** | **0** | **5** | **6** | **8** | **14** |
| 40% | 0 | 3 | 4 | 7 | 10 |
| 50% | 0 | 2 | 1 | 3 | 5 |

These are separated historical opportunity periods. They include hindsight and exclude execution costs, event restrictions and the difficulty of identifying the direction.

The 33% row matters because that is approximately what my worked 10R pyramid needs.

Three conclusions follow.

1. **BTC is a poor primary instrument for this particular objective.** It can still provide profitable campaigns. Its favorable excursions seldom justify expecting 10R at a structural stop.
2. ETH and SOL deserve much more attention for large directional campaigns.
3. HYPE deserves serious research as the first additional instrument. Its volatility also demands wider stops and smaller notional.

Extending the holding window from 14 to 28 days increased the majors' separated 33% opportunities from eight to eleven. For 50% moves, it increased them from three to five.

### What happened when I applied the structural trail?

I repeated the majors' 33% calculation using a tightening stop at each confirmed 4h swing, with two bars on either side. This approximates the registered shadow exit on the available 4h data.

| Measure | Successful 4h entry times | Separated periods |
|---|---:|---:|
| Reached 33% before the initial stop | 290 | 8 |
| Reached 33% before the structural trail | 128 | 7 |
| **Retained 33% at the structural exit or time exit** | **25** | **2** |

The 28-day version of the structural trail also retained 33% in only two separated periods.

Source data above. Trail definition in `src/lib/skills/decision-ledger-business-logic.ts`.

This is a price-path calculation. It does not reproduce every aspect of the ledger's hourly replay, actual adds or fills. The 25 entry times overlap heavily.

**Holding longer alone did not solve the problem.** The desk needs to find better instruments, enter earlier in sustained moves and examine whether its structural trail retains enough profit.

## Ranking the sources

The following is my research ranking. All frequency, payoff and directional estimates are **UNVERIFIED planning assumptions**.

The frequency is plausible annual opportunities across the relevant markets after an initial materiality screen. The payoff is a representative successful campaign after plausible entry delay. The directional score estimates the fraction of opportunities whose direction could be identified early enough to participate.

The product is a research priority score. It excludes losses and overlapping events. It is not expected annual profit.

| Rank | Source | Opportunities/year | Successful payoff | Early direction | Product |
|---|---|---:|---:|---:|---:|
| 1 | Mandatory collateral, leverage, access or redemption changes | 12 | 7R | 65% | 54.6 |
| 2 | Sustained major or sector trends after a regime change | 10 | 8R | 55% | 44.0 |
| 3 | Binding protocol economics, legal or regulatory repricing | 10 | 7R | 60% | 42.0 |
| 4 | Small-cap repricing with an identifiable continuing buyer | 12 | 12R | 25% | 36.0 |
| 5 | Liquidation followed by sustained forced repositioning | 18 | 4R | 40% | 28.8 |
| 6 | Funded corporate acquisition or disposal programs | 6 | 6R | 65% | 23.4 |
| 7 | New native perp listings | 12 | 3R | 55% | 19.8 |
| 8 | HIP-3 earnings, commodity and reference-market shocks | 12 | 4R | 40% | 19.2 |
| 9 | Funding and basis dislocations | 24 | 1R | 55% | 13.2 |

The top three deserve most of the agent's time. Many opportunities in the table would currently be ineligible for live tail execution.

### 1. Mandatory changes in positions or ownership

**My highest priority.**

Examples include a venue reducing permitted leverage, removal of collateral eligibility, compulsory conversion, a redemption deadline or an exchange removing a trading instrument.

The question is who must transact, how much remains and when the obligation ends.

- **Instruments:** ETH, SOL, HYPE and directly affected liquid native perps.
- **Recognize early:** An official implementation notice with a future effective time. Estimate affected exposure. Prioritize outstanding activity above 10% of normal daily executable spot turnover or several hours of normal turnover.
- **Confirm:** An initial directional move, a failed 25–50% retracement and a renewed extreme on a completed 15m candle.
- **Invalidation:** The obligation is canceled, substantially completed, hedged elsewhere, or price recovers the pre-announcement range.
- **Stop:** Approximately 3–6% on liquid names, wider where structure requires.
- **Pyramid:** Add after the first and second failed recoveries while the obligation remains.
- **Hold:** Two to fourteen days, potentially longer under a future registration.

A reduction in leverage is directionally ambiguous until the desk knows which holders are forced to reduce. Reject the opportunity if it cannot establish the side.

### 2. Sustained trends in majors and leading sectors

The largest useful trends often begin with a change in monetary conditions, institutional access, credit availability or asset-specific demand.

- **Instruments:** ETH and SOL first, BTC when the catalyst is specifically about BTC.
- **Recognize early:** A named change followed by a break of a multi-week range. Look for a 4h close outside the previous 20-day range and spot turnover greater than 1.5 times its recent median.
- **Confirm:** The first substantial counter-move fails. The asset retains relative strength or weakness against BTC.
- **Invalidation:** Reacceptance inside the old range, loss of the economic cause, or a contrary policy decision.
- **Stop:** BTC 2.5–4%, ETH 3–5%, SOL 4–7%.
- **Pyramid:** At successive higher lows and highs for longs, reversed for shorts.
- **Hold:** Seven to fourteen days under the current contract. Research 28 days.

The numerical thresholds are proposed research criteria. Do not launch another mechanical breakout system.

The existing higher-timeframe trend experiment had +0.49R at 20 closes, falling to +0.06R after removing its largest cluster and applying the haircut. It failed graduation.

Source: `docs/DESK_PROFITABILITY.md`, November 23 review.

### 3. Binding protocol, legal and regulatory repricing

The best events permanently change what an asset can earn, who may own it, how much supply is available or what it can secure.

- **Instruments:** ETH for staking and access decisions. SOL or HYPE for directly relevant protocol changes. Other assets initially shadow only.
- **Recognize early:** Publication of an operative decision, a passed executable vote or an on-chain execution. Estimate the change relative to circulating supply, current revenue or eligible capital.
- **Confirm:** The initial price reaction is sustained for two 4h closes, with evidence of actual buying or selling. Enter the next continuation.
- **Invalidation:** A stay, appeal with suspensive effect, failed execution, immaterial economics, or return through the event range.
- **Stop:** 4–8%.
- **Pyramid:** First confirmation after implementation, second after evidence that the economic effect is occurring.
- **Hold:** Three to fourteen days.

A favorable headline with no measurable change to demand, supply or cash flow is insufficient.

### 4. Small-cap perps with 10x–50x underlying moves

This category deserves attention because a small account can participate in markets that cannot accommodate large institutional positions.

It is also exceptionally easy to fool yourself with historical charts.

I checked the 94 cached new-listing histories. I measured the best possible purchase at a completed 4h close followed by a later sale at another 4h close.

| Hindsight result | Coins |
|---|---:|
| Rose 10x from some subsequent low | 7 / 94 |
| Rose 10x from the first available close | 1 / 94 |
| Rose 10x within any 14-day window | 1 / 94 |
| Rose 50x from some subsequent low | 0 / 94 |

The maximum observed trough-to-later-close appreciation was approximately 36.9x for VVV. That move took about 294 days. ZEC's 13.3x took about 359 days.

Source: `data/backups/hyperliquid-study/listing-drift/bars4h-*.json`.

This is hindsight across histories of unequal length. It contains no proof that a leveraged position could survive the intervening drawdowns.

For this desk:

- **Recognize early:** A credible new buyer or use for the asset, improving spot liquidity on multiple venues, and several days of unusual turnover.
- **Screen:** At least $10 million daily credible spot turnover, sufficient book depth for the actual order, and no imminent supply release that overwhelms the thesis.
- **Confirm:** A base after the initial repricing, followed by a new high. Reject a move driven exclusively by perp leverage.
- **Invalidation:** The buyer disappears, distribution restarts, spot demand fails or the base breaks.
- **Stop:** 10–20%, with much smaller notional.
- **Pyramid:** Small initial exposure. Add after weekly or multi-day consolidations.
- **Hold:** Two to twelve weeks.

This requires a separately registered strategy. A longer-duration spot position may be better suited to the largest underlying moves. That judgment is **UNVERIFIED** without a comparative carry and drawdown study.

### 5. Liquidation cascades and squeezes

The first liquidation wave is generally too fast for this desk.

The second phase can be attractive when the liquidation reveals a continuing solvency, collateral or inventory problem.

- **Instruments:** BTC, ETH, SOL, HYPE.
- **Recognize early:** A 3–8% impulse accompanied by a material fall in open interest, for example 10% in four hours, and abnormal volume.
- **Confirm:** A failed recovery with renewed spot selling or buying after the initial liquidation.
- **Invalidation:** The instrument regains the liquidation origin and normal liquidity returns.
- **Stop:** Outside the failed recovery, typically 3–6%.
- **Pyramid:** One add on renewed continuation. A second only for independently confirmed continuing pressure.
- **Hold:** Six hours to four days.

A liquidation event by itself supplies no continuing directional reason. The desk should decline most of these.

### 6. Funded corporate acquisition or disposal

An announced authorization to buy $1 billion is weak evidence. Completed financing, disclosed remaining proceeds and a dated acquisition obligation are much stronger.

- **Instruments:** Primarily BTC and ETH.
- **Recognize early:** Read financing documents, settlement dates and actual purchase disclosures. Reconcile proceeds raised against purchases already completed.
- **Confirm:** The estimated remaining purchase is material and spot price sustains strength after a pullback.
- **Invalidation:** Financing fails, the program completes, treasury sales offset purchases, or the asset loses the financing announcement range.
- **Stop:** 3–5%.
- **Pyramid:** Add after financing settlement and subsequent evidence of continued execution.
- **Hold:** Three to fourteen days.

This was the unexecuted fifth investigation in round 4 because it required filing interpretation. It fits a discretionary desk well.

Source: `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-14_round4.md`.

### 7. New listings

Keep the existing trade intact.

The historical holdout earned $1,016.89 across 46 entries over 613 days. Its adjusted p-value was 0.067. The second half earned only $109.11.

The live registration uses a $250 short, a 12% stop, approximately $30 risk, and a six-day hold after the day-one entry. No adds or discretionary exits.

Sources: `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-12_round2.md`, `docs/scout/PREREGISTRATION_listing-short-live.md`.

A $250 short can earn at most $250 from price appreciation of the position if the asset falls to zero. That is 8.33 nominal R before costs.

Keep it as a separate source of possible income. Do not expect it to produce the required account growth.

### 8. HIP-3

Focus on an underlying market whose reference price has changed materially while a continuing economic event remains.

- **Instruments:** Liquid equity perps such as `xyz:NVDA` or `xyz:TSLA`, and commodity contracts if adequately supported.
- **Recognize early:** A material earnings revision, binding supply disruption or reopening after an underlying-market closure.
- **Confirm:** Require a reliable live underlying quote, normal spread and confirmation after reference-market reopening.
- **Invalidation:** The underlying reverses the event move or the pricing discrepancy was entirely stale-price adjustment.
- **Stop:** Approximately 3–7% depending on volatility.
- **Pyramid:** One add after the reference market confirms continuation.
- **Hold:** One to five trading sessions.

I would keep HIP-3 in shadow research. Both related mechanical screens failed in round 3. The existing support for arbitrary HIP-3 execution through this ladder engine is **UNVERIFIED**.

Source: `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-14_round3.md`.

### 9. Funding and basis

Funding and basis are useful evidence about crowding, carrying cost and exit urgency.

A sustained 0.1% hourly funding receipt on $2,000 notional would produce $48 daily before other costs. Such an extreme continuing unchanged is an unsafe assumption.

Look for a dated reason the imbalance persists, a reliable hedge, and a measurable convergence mechanism. Close when the discrepancy disappears. Avoid directional pyramiding based on funding alone.

The desk has already rejected mechanical funding fades. The ladder builder also rejects funding triggers.

Sources: `docs/DESK_PROFITABILITY.md`, `docs/LADDER_BUILDER_GUIDE.md`.

---

# 3. Discovery — finding the next five candidates

The agent should spend most research time understanding future transactions.

For every candidate it must be able to answer:

> Who still needs to buy or sell, how much, by when, and why has the market failed to absorb that activity already?

## Weekly research process

All sources below are proposed public sources. Their availability and current coverage are **UNVERIFIED** in this offline session.

| Research area | Free sources | What the agent extracts |
|---|---|---|
| Exchange restrictions | Hyperliquid announcements, Binance, OKX, Bybit, Coinbase and Upbit notices | Leverage, collateral, listing, withdrawal and settlement changes |
| Protocol economics | Governance forums, Snapshot, Tally, execution contracts, official GitHub releases | Binding votes, execution dates, emissions, fees, redemptions |
| Legal and regulatory | SEC, Federal Register, CourtListener/RECAP, official court calendars | Operative decisions, effective dates, stays and deadlines |
| Corporate activity | SEC EDGAR, 8-K, 424B filings, investor relations | Cash raised, purchases completed, proceeds remaining |
| Monetary conditions | Federal Reserve, BLS, Treasury, other central banks | Policy changes and scheduled binary risks |
| Market confirmation | HL information endpoints, Coinbase and Binance public market data | Price, open interest, funding, turnover, depth and cross-venue confirmation |
| Supply and transfers | Token contracts, block explorers, published treasury wallets, vesting schedules | Actual available supply changes and remaining balances |

Several of these sources and access methods are documented in `docs/scout/ASTRA_ALPHA_PLAN_2026-12-14_round4.md`.

## The weekly funnel

| Stage | Target count | Work |
|---|---:|---|
| Raw events | 30–60 | Read notices and calendars covering the next 30 days |
| Economically material events | 8–15 | Identify the actor, obligation and affected asset |
| Researched dossiers | At most 5 | Reconcile amounts, timing, liquidity and possible price paths |
| Prepared conditional plans | 0–3 | Establish levels, maximum entry price and invalidation |
| Live campaigns | 0–1 per week ordinarily | Require actual confirmation |

These are workload targets, not quotas. A week with no qualifying dossier is acceptable.

### Each dossier must contain

1. **Primary evidence.** Original source, exact text that matters, publication timestamp and link.
2. **Affected actor.** Identify the balance sheet or holder group.
3. **Quantity.** Low, base and high estimates of the remaining transaction.
4. **Materiality.** Compare that amount with ordinary spot turnover and executable depth.
5. **Timeline.** Announcement, approval, funding, implementation, settlement and termination.
6. **Expectations.** What was priced before the news and how much has moved since.
7. **Direction.** Explain both the intended trade and the strongest opposing interpretation.
8. **Confirmation.** The specific observable event and price behavior required.
9. **Invalidation.** One economic condition and one structural price.
10. **Payoff geometry.** Entry range, stop distance, adds, expected carry, plausible 5R and 10R price levels.
11. **Probability.** Estimate the chances of reaching +2R, +5R and +10R, and realizing +5R and +10R.
12. **Decision.** Armed, declined, shadow, or waiting. Include the reason and the next review time.

### Example of the economic reasoning

**Hypothetical example, UNVERIFIED.**

An exchange announces that a token will lose collateral eligibility in seven days.

The agent estimates:

- $180 million of affected collateral.
- $70 million already withdrawn or replaced.
- $110 million remaining.
- A plausible 20–50% of the remainder must be sold.
- Ordinary executable spot turnover is $80 million per day.

That produces potential remaining sales of $22–55 million, or 28–69% of a normal day's turnover.

The market has already fallen 9%. A recovery of half the decline fails. Spot selling continues. The deadline is five days away.

That deserves a dossier.

If the agent instead finds that almost every borrower can replace the collateral without selling, reject it. The chart can remain attractive.

That is the kind of distinction a discretionary desk can potentially exploit.

## Rejection criteria

Reject or retain as observation-only when:

- The primary source cannot be established.
- The supposed transaction is voluntary and unfunded.
- The remaining quantity cannot be bounded reasonably.
- The economic activity has substantially completed.
- The entire opportunity depends on being first to receive news.
- A reasonable stop makes even 5R implausible.
- The market has already traveled most of the credible distance.
- The exposure is a duplicate of the active campaign.
- The trade requires a market or execution authority the desk lacks.
- The next mandatory exit arrives before the economic effect is likely.

I would also require an explicit explanation of how the asset could reach the proposed 10R price. An extrapolation of the first candle is insufficient.

## Division of work

| Work | Agent | Operator |
|---|---:|---:|
| Weekly calendar and notices | 2h | — |
| Five dossiers and source reconciliation | 4–5h | 45 min |
| Daily event updates | 2–3h | 30 min |
| Panel and execution plans | 1–2h | 30 min |
| Weekly outcome review | 1h | 30 min |
| **Total** | **10–13h** | **About 2¼h** |

These are estimated equivalent working hours. The agent's elapsed time may differ significantly.

The operator's highest-value job is challenging the economic interpretation. The operator should spend less time watching candles and deciding whether to bank a profitable trade.

---

# 4. Management of a winner

## What I would change

Remove discretionary breakeven moves based solely on unrealized profit.

The first live tail campaign ended at breakeven after the CPI breakdown, net −$1.37. The December 14 retro reported three resolved attempts, one taken, and a benchmark mean of −0.46R across four rows.

Source: `docs/scout/playbook.md`, December 14 review.

That single trade does not establish that a later stop would have improved the outcome. My historical census also found little difference in the number of exceptional retained moves after adding a simple +1 initial price-risk breakeven rule to the structural trail.

**The more substantial problem appears to be how much of a large move the trail eventually returns.** That deserves prospective measurement.

## Worked 10R pyramid

This is a hypothetical long with normalized prices. It demonstrates exposure geometry. Actual levels require structural justification.

Starting capital is $1,000. Campaign budget is $50. Assume an otherwise empty book.

| Stage | Price | Quantity added | Total quantity | Protective stop | New rung `riskUsd` |
|---|---:|---:|---:|---:|---:|
| Starter | 100 | 12 | 12 | 97 | $36 |
| First add | 108 | 4 | 16 | 104 | $16 |
| Second add | 116 | 2.5 | 18.5 | 111 | $12.50 |

The starter has a 3% structural stop. The first add is one-third of the starter. The second is smaller again.

### Why it fits the exposure limits

I used the formulas in `src/lib/ladder/tail-lane-business-logic.ts`, `src/lib/ladder/tail-lane-gate-service.ts` and `src/lib/ladder/ladder-risk-business-logic.ts`.

| Check | Starter | First add | Second add |
|---|---:|---:|---:|
| Approximate marked equity before order | $1,000 | $1,095 | $1,223 |
| New rung's modeled all-in stop loss | $49.01 | $20.67 | $15.62 |
| Book heat including remaining adds | $85.30 | $91.09 | $105.30 |
| Heat allowance | $100 | $109.55 | $122.33 |
| Gross multiple after order | 1.21x | 1.58x | 1.76x |
| Existing profit before order | — | $96 | $224 |
| Required house-model profit coverage | — | $57.60 | $40.25 |

The expected position result at the common stop after the first add is around **+$20**. After the second, around **+$118**. Those estimates use the tail gate's stop and entry cost assumptions, excluding funding.

The first add cannot place starting capital at additional risk under this example. The second has still more room.

The actual gate checks fresh marks, realized losses, resting protection and other exposure. An overshot trigger, multiple old stops or another armed ladder can change the result.

### What the campaign earns

After both adds:

- Quantity is 18.5.
- Aggregate entry cost is $1,922.
- Average entry is approximately 103.89.

| Exit price | Gross profit | Gross campaign R |
|---:|---:|---:|
| 111 | $131.50 | 2.63R |
| 120 | $298.00 | 5.96R |
| 125 | $390.50 | 7.81R |
| 130 | $483.00 | 9.66R |
| **133** | **$538.50** | **10.77R** |
| 150 | $853.00 | 17.06R |

At 133, allowing approximately 0.51% adverse entry, 0.5% exit slippage, both taker fees and $8 funding leaves about **$506, or 10.1R**.

The same starter without adds would need an exit around 143.7 to earn net 10R under those assumptions.

The pyramid is worthwhile. It reduces the required underlying move from roughly 44% to 33%.

It does not turn an ordinary 8% move into a 10R campaign.

## Exact management instructions

### Starter

- Wait for the named catalyst and the failed counter-move.
- Arm an `open` beyond the renewed extreme.
- Set `riskUsd: 36`, `stopFrac: 0.03` in this example.
- Enter only while the economics remain current.
- Set `entryDeadlineMs` explicitly.
- No fixed target and no early reduce rung.

### First add

Require a completed pullback that establishes a structurally defensible stop near 104.

Move the existing stop to 104 using `stop_move`. Confirm that the exchange protection is actually resting.

Add four units near 108 only when price resumes the move. Use `riskUsd: 16` and `stopFrac: 4/108`.

If the pullback never occurs, do not manufacture one from a price threshold. Keep the original position.

### Second add

Require a second independent failed pullback.

Move the common protection to 111. Confirm coverage of the whole position.

Add 2.5 units near 116, with `riskUsd: 12.5` and `stopFrac: 5/116`.

No further exposure increases.

### Trail

For the current registration:

1. Use completed 4h bars.
2. Confirm a swing low only after two higher lows on each side.
3. Raise the stop to the confirmed low when it is above the existing stop and below the current market.
4. Reverse the conditions for shorts.
5. Never loosen the stop.
6. Follow the registered event and time exits.

If a campaign reaches 140 and a subsequent confirmed swing permits protection at 133, the desk has a plausible 10R exit. Leave the remaining upside open.

### One new management experiment

I would register **one paired shadow comparison**, keeping identical entries and adds.

| Existing method | Proposed comparison |
|---|---|
| Trail every eligible confirmed 4h swing | After the second funded add, hold the existing protected stop until a confirmed daily swing permits tightening |
| Maximum 14 days | Maximum 28 days |
| Existing campaign exposure | Identical exposure and costs |

To isolate the effects, record the 14-day outcome of the proposed daily trail as well.

This tests whether the desk is surrendering sustained winners to short-duration structure. It also exposes how much additional profit the wider trail gives back.

Keep the existing live rules until that comparison justifies a change.

## What never to do

- Move to breakeven solely because the trade reached a round R multiple.
- Bank half at +1R because the dollar profit feels substantial.
- Widen a losing stop.
- Add to a losing position.
- Add merely because price crossed another preset threshold.
- Treat a 15m deterioration as sufficient reason to abandon an intact multi-day thesis.
- Assume a protective stop guarantees the modeled loss.
- Confuse a large favorable excursion with realized profit.
- Allow a continuing economic thesis to override a required event exit.

## Missing engine capabilities

The engine has most of the order primitives. The management decisions are less complete.

| Capability | Current state | Needed |
|---|---|---|
| Conditional entry and decreasing adds | Supported | Keep |
| Fixed stop ratchet | Supported | Keep |
| Fixed-distance trailing stop | Supported | Useful separately |
| Confirmed structural 4h trail | Present in shadow logic | Implement for live campaigns |
| Failed pullback followed by continuation | No equivalent stateful trigger identified | Implement explicit sequence |
| Profit-funded add | Supported | Retain both coverage checks |
| Add sequencing across concurrent ticks | Known overlap gap | Serialize campaign exposure changes |
| Multi-stop reconciliation | Multiple stop rows can exist | Verify consolidated protection after each add |
| Scheduled close | Supported by `notBeforeMs` plus a satisfied close gate | Include explicitly |
| Expiry | Stops ladder management | Never rely on it to flatten |

Sources: `src/lib/ladder/CLAUDE.md`, `docs/LADDER_BUILDER_GUIDE.md`, `src/lib/ladder/ladder-trigger-evaluator.ts`, `src/lib/skills/decision-ledger-business-logic.ts`, `src/lib/ladder/ladder-stop-move-service.ts`, `src/lib/trading/stop-order-service.ts`, `docs/LADDER_DESK_PLAYBOOK.md`.

Two details deserve particular attention.

**First**, `stop_move` finds one existing stop, places a new full-position stop, then cancels the selected old stop. The tail exposure calculation considers the widest resting protection across rows. Reconcile this before relying on a fully autonomous two-add campaign.

**Second**, the playbook records a concurrency gap, task p42. Two different adds can pass on overlapping ticks. Widely spaced triggers reduce the likelihood, but a sufficiently large candle can still cross both.

I would address both before expanding exposure.

---

# 5. What we need

Ranked by expected contribution to the objective. Costs are **UNVERIFIED estimates**.

| Rank | Requirement | Status | Supplier | Cost |
|---|---|---|---|---|
| 1 | Weekly research into identifiable remaining demand or supply | **REQUIRED** | Agent, operator | 10–13 agent hours and ~2¼ operator hours/week |
| 2 | Consistent economic R, excursion and profit-retention measurements | **REQUIRED** | Engineer | 1–3 days |
| 3 | Autonomous 4h structural trailing and correctly sequenced adds | **REQUIRED** | Engineer | 4–8 days |
| 4 | Serialized adds and verified full-position stop protection | **REQUIRED** | Engineer | 2–4 days |
| 5 | Research beyond BTC, ETH and SOL, beginning with HYPE | **REQUIRED** | Agent, operator | 1–2 days setup, then ongoing |
| 6 | Forward comparison of longer holding periods and wider structural exits | **REQUIRED** | Agent, engineer | 1–3 days setup |
| 7 | Maintain authority for qualified unattended tail arms | **REQUIRED** | Operator | Already designed. Verify production availability |
| 8 | Durable timestamped archive of material notices and market conditions | **REQUIRED** | Agent, engineer | 2–4 days, existing storage if adequate |
| 9 | Increase risk to 7.5% and heat to 15% following evidence | OPTIONAL | Operator, engineer | 1–2 days plus review |
| 10 | Broader spot or HIP-3 execution support | OPTIONAL | Engineer | 1–3 weeks |
| 11 | More starting capital | OPTIONAL | Operator | $0 recommended |
| 12 | Commercial data subscriptions | OPTIONAL | Nobody initially | $0 recommended |

Some engineering work overlaps. I would budget approximately two to four engineer-weeks for the required improvements, delivered incrementally.

## The measurement issue is important

There are several different definitions of R in this desk.

| Measure | Denominator |
|---|---|
| Campaign R needed for this objective | Initial permitted all-in campaign loss |
| Live ladder outcome R | Planned aggregate slip-aware worst-case loss |
| Nominal ladder R | Sum of planned rung risks |
| Shadow swing R | Initial entry-to-stop price distance |

Sources: `scripts/ladder-expectancy.ts`, `src/lib/skills/ladder-expectancy-business-logic.ts`, `src/lib/skills/decision-ledger-service.ts`, `src/lib/skills/decision-ledger-business-logic.ts`.

For my example, the three entries have a combined house stop-loss estimate of approximately $250 before funding. The campaign's permitted initial loss is $50.

A $500 profit is therefore approximately:

- **10R** against the account's original risk budget.
- **2R** against the aggregate house worst-case estimate.
- **7.75R** against the $64.50 sum of nominal rung risks.

All three figures can describe the same campaign.

The current decision ledger imports the realized ladder R for armed decisions and uses differently defined shadow R for the comparison set.

Preserve the registered scores. Add an independent economic campaign record with consistent denominators and actual funding.

Otherwise the desk may fail to recognize that its winner-management experiment worked.

### The weekly report I want

For every eligible candidate:

| Question | Measurement |
|---|---|
| Did research select better opportunities? | Identical shadow management for selected and declined candidates |
| Did the desk act early enough? | Price at first evidence, decision, trigger and actual fill |
| Was the stop well placed? | Maximum adverse excursion before successful continuation |
| Did the position become large enough? | Campaign R with and without adds |
| Did management retain the winner? | Realized net R divided by maximum favorable campaign R |
| Did the event retain economic force? | Remaining estimated flow at each decision |
| Did the instrument restriction cost money? | Identically documented excluded-market opportunities |

I want the full distribution, including zeroes, misses and failed campaigns.

## Authority

The existing arm authority is substantially right.

ADR-0010 already permits qualified tail arms without the operator's immediate approval. It requires the panel, a current ledger row, validated entry levels, no instant-fire condition and no competing armed tail ladder.

Source: `docs/adr/0010-agent-arm-tail-lane.md`, `CLAUDE.md`.

I would retain that authority and eventually extend the approved ladder's autonomous management to the structural trail and stateful add conditions.

The operator retains decisions over:

- New instruments.
- New risk limits.
- Changes to the registered exit policy.
- Discretionary closes outside the preauthorized plan.
- Restarts after review or termination.

The agent should not need an operator tap to execute an already approved structural stop rule.

### The four skeptics

Keep the four independent forecasts for the current 30-attempt registration. Give them separate, bounded responsibilities.

1. Does material activity remain?
2. Is the market already pricing it?
3. What is the comparable-event base rate?
4. Can this precise ladder execute and survive the likely path?

Run them concurrently before the gate becomes active.

A panel that delays entry by one 15m candle costs $12 on a $1,200 starter if price advances 1% during that delay. That is 0.24 campaign R. This is an illustrative cost, not an observed panel average.

At the review, compare corrected defects and missed entries against the agent's original forecast. If the four seats fail to improve selection or prevent valuable mistakes, reduce the panel to the best-performing independent challenger under a new authority decision.

### One campaign at a time

Keep it on majors.

At 24 attempts lasting an average of five days, the desk is occupied approximately 33% of the year. With uniformly distributed opportunities, about one-third of other signals could arrive during an active campaign.

BTC, ETH and SOL opportunities can represent the same underlying event. Allowing three concurrent campaigns can turn one wrong macro interpretation into three losses.

Measure the actual blocked opportunities. Reconsider a second campaign only for economically independent events, such as an asset-specific forced sale alongside an unrelated major trend.

## What to stop doing

- Stop unrestricted mechanical rule discovery.
- Stop spending months collecting feeds without a defined decision they can improve.
- Stop treating a positive backtest mean as permission to scale.
- Stop trying to capture the first minute of news.
- Stop using wallet activity as a substitute for understanding a transaction.
- Stop making manual profit-taking decisions from the account's dollar P&L.
- Stop assigning equal research time to BTC, ETH and SOL.
- Stop assuming that a small successful listing trade establishes a scalable strategy.
- Stop measuring success primarily through win rate or the number of trades.

Rounds 1–4 provide ample support for redirecting the research budget.

Sources: `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-12.md`, `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-12_round2.md`, `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-14_round3.md`, `docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-14_round4.md`.

---

# 6. Honest odds after these changes

## My revised estimate

| Outcome | One year | Three years |
|---|---:|---:|
| **Reach $10,000** | **Below 0.1%** | **Around 0.5%** |
| Plausible range for 10x | Below 0.01%–0.5% | Below 0.1%–5% |
| **Fall below $200** | **Around 1%** | **Around 5–15%** |

These are **UNVERIFIED subjective estimates** for the proposed program, including a substantial probability that the existing registration terminates the experiment. The loss estimates allow more execution and operational risk than the simple model below.

My previous estimate was approximately 1% over three years. I would revise it down modestly.

The reason is the historical availability of large, retainable moves on the existing instruments. I had previously given too much weight to the possibility of capturing an exceptional trend without quantifying how few such opportunities the current exit design retained.

## A more realistic account model

I ran a separate million-path simulation with a mixture of campaign outcomes.

**UNVERIFIED assumptions**

| Net campaign result | Probability |
|---|---:|
| −4R exceptional loss | 1% |
| −1R ordinary loss | 58% |
| Scratch | 20% |
| +2R | 16% |
| +5R | 3% |
| +10R | 1.75% |
| +20R | 0.25% |

This hypothetical distribution has a modest positive arithmetic expectancy of +0.075R per campaign.

I assumed 24 campaigns per year, monthly listing trades with zero expected profit, and an approximate continuation decision after 12 live campaigns. The continuation decision represents the 30-attempt review, which also counts shadow trades. Its modeled 25% pass rate is an assumption.

For listings I used a deliberately simple distribution of 60% losing $30 and 40% gaining $45, with the registered cumulative-loss and review thresholds approximated.

| Scenario | 10x 1yr | 10x 3yr | Ruin 1yr | Ruin 3yr |
|---|---:|---:|---:|---:|
| 5%, 25% continuation | 0.003% | 0.17% | 0.005% | 1.1% |
| 5%, continue regardless | 0.011% | 0.70% | 0.015% | 4.4% |
| 7.5%, continue regardless | 0.22% | 3.15% | 1.5% | 22.7% |
| 10%, continue regardless | 0.84% | 5.80% | 8.1% | 43.1% |
| 5%, then 7.5% after 30 live campaigns if continuing | 0.003% | 0.52% | 0.005% | 3.5% |

The higher sizing scenarios assume the same R distribution remains executable. They omit the present caps that would prevent parts of those strategies.

The largest unknowns are clustered losses, funding, missed execution, severe gaps, the discovery process's actual skill and how often the operator continues after disappointing results.

The simulation demonstrates the consequence of your risk preference clearly. **Increasing sizing can materially improve the probability of reaching the target within a deadline, even when it makes the strategy considerably more likely to fail.**

If your sole objective were maximizing the probability of touching $10,000 in three years under that assumed distribution, I would favor higher sizing. My reason for waiting is that we have not established the distribution, and larger risk could exhaust the account before we learn whether the desk can select large winners.

## What would change my mind?

I would revise the odds materially upward upon seeing the following:

- Repeated identification of material events before most of the price adjustment.
- Twenty or more economically independent eligible opportunities per year.
- Evidence of repeated realized 5R winners.
- At least some realized 10R winners with executable prices.
- A meaningful selection advantage over declined candidates.
- A positive result after removing the single best event.
- Evidence that funded adds increase net campaign return.
- Evidence that the exit policy retains a useful share of exceptional moves.

These are proposed research objectives. Keep the existing 30-attempt termination rule and its Brier-score requirement intact.

Source: `docs/LADDER_DESK_PLAYBOOK.md`, `src/lib/skills/decision-ledger-business-logic.ts`.

## What I would do over the next 90 days

**Days 1–14**

- Establish the five-dossier research process.
- Correct the economic R measurement alongside the existing ledger.
- Start documenting excluded HYPE and other liquid-perp candidates.
- Specify the structural trail, exposure serialization and stop reconciliation changes.

**Days 15–45**

- Run the process every week.
- Continue qualifying live tail campaigns within existing authority.
- Continue the $30 listing registration.
- Start paired shadow management comparisons.
- Record every missed opportunity and its economic reason.

**Days 46–90**

- Review the best and worst economic decisions.
- Determine whether research recognized events early enough.
- Compare intended exposure with actual exposure.
- Measure how much of the favorable movement survived management.
- Decide whether the evidence supports an additional instrument, different management or more risk.

Do not require a trade count within those 90 days. The existing registration may take substantially longer to resolve.

## Final judgment

The desk has an effective execution mechanism for a strategy it has yet to demonstrate.

The best use of the $1,000 is to finance a small number of genuinely informed, asymmetric campaigns while establishing whether the operator and agent can recognize substantial economic changes early enough to profit.

I would spend nothing on paid data. I would add no capital. I would stop broad rule discovery. I would devote the next engineering effort to holding and measuring large winners.

**The decisive question is whether this desk can identify two or three exceptional economic events each year, enter before most of the adjustment, and retain enough of the move to earn 10R or more.**

If it can, the capital is sufficient to make the attempt worthwhile. If it cannot, higher leverage mainly buys a greater chance of a lucky outcome before the account is depleted.