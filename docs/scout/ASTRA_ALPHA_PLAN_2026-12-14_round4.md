# Astra round 4 — Information before price

## My view in ten lines

1. **Yes. We have been asking the wrong question.** Confidence 9/10.
2. The desk has been searching for predictive patterns in instruments whose prices already incorporate public information.
3. Ask instead **whose future trading behaviour can we observe before that trading is complete?**
4. The second question is whether that behaviour is large enough to overwhelm the available liquidity.
5. The third is whether its consequences last long enough to survive our execution latency and costs.
6. The best additional data concerns capital entering markets, changes in market access, and outstanding obligations.
7. The most valuable internal dataset is the record of decisions taken and declined, including their subsequent counterfactual outcomes.
8. The ladder engine's advantage is the ability to prepare for a contingent opportunity and wait for confirmation.
9. I would spend roughly 70% of operator research time on discrete catalysts, 20% on external flows and 10% on execution attribution.
10. **I would stop unrestricted systematic rule discovery after this round unless genuinely new information becomes available.**

This is an offline research proposal as of December 14, 2026. I inspected the repository, including the underlying caches, and calculated coverage and descriptive statistics. I did not fetch data, modify files, run repository commands for validation or measure the proposed strategies' returns.

External endpoints below are retrieval specifications based on my knowledge of the sources. I could not verify their current availability, schemas, retention or access restrictions offline. I distinguish historical datasets from sources whose historical availability remains uncertain.

---

# 1. Data first

## 1A. Free historical data worth investigating now

Ranked by expected research value for this account, including the likelihood of obtaining usable evidence cheaply.

### 1. New access to an established token — Upbit KRW markets

**Information:** A population of buyers that previously could not conveniently purchase an asset gains access through its domestic fiat exchange.

This is particularly interesting when an asset has traded elsewhere for months. Its existing holders, derivatives market and circulating supply provide a measurable baseline against which to evaluate new demand.

- **Source:** `https://api.upbit.com/v1/candles/days`, market `KRW-{symbol}`. Supplement with Upbit market-support notices.
- **History:** Daily candles for supported markets can be paged backwards. Delisted pairs and renamed assets create a completeness problem.
- **Cost:** Free. Moderate symbol-matching work.
- **First test:** Buy established HL perps after the first day of unusually substantial Korean access. Fetches 1–2 below.
- **Other venues:** Coinbase, Robinhood and Binance spot additions are subsequent independent replications.

The first listing-hour jump belongs to faster traders. The interesting question is whether a new pool of retail buyers takes several days to establish exposure.

**Priority 9/10.**

### 2. US spot ETF subscriptions and redemptions

**Information:** Existing owners of investment products are allocating or withdrawing capital. Large flows may persist across investment mandates, advisers and successive trading sessions.

- **Source:** `https://farside.co.uk/bitcoin-etf-flow-all-data/` and the corresponding Ethereum ETF historical table.
- **History:** US spot BTC ETF inception in January 2024, ETH in July 2024. Historical tables exist, although exact first-publication timestamps are a separate problem.
- **Cost:** Free historical tables. Possible HTML access friction.
- **First test:** Persistent, unusually large net subscriptions or redemptions, with a deliberately conservative publication delay. Fetch 3.

The frequent mistake is to buy BTC because yesterday's ETF inflow was large. Yesterday's creation activity may already have been executed. We need to establish whether it predicts *additional* creations.

**Priority 8/10.**

### 3. Treasury auction results

**Information:** A scheduled sale reveals how much government debt the market absorbed and how much inventory primary dealers acquired.

Dealers subsequently manage that inventory. Risk exposure, yields and financing conditions can adjust over the following sessions.

- **Source:** US Treasury Fiscal Data, `v1/accounting/od/auctions_query`. Auction announcements and results at `treasurydirect.gov/auctions/`.
- **History:** Many years of issue-level results.
- **Cost:** Free, no specialist data terminal required for the initial test.
- **First test:** Exceptionally high dealer allocation at nominal coupon auctions followed by BTC weakness. Fetch 4.

A proper auction *tail* requires a contemporaneous when-issued yield. That is harder to obtain freely. Dealer allocation is an independently observable alternative.

**Priority 8/10.** Excellent preparation fit. The transmission to crypto is speculative.

### 4. Coinbase spot participation relative to offshore derivatives

**Information:** Which customer population is driving a move? An institution purchasing dollars' worth of BTC on a spot venue and a perpetual trader increasing leveraged exposure have different potential holding periods.

- **Source:** Coinbase Exchange `/products/BTC-USD/candles`, joined to Binance USD-M BTCUSDT klines.
- **History:** Coinbase public candle history is pageable. The Binance half is already local.
- **Cost:** Free.
- **First test:** Sustained directional moves accompanied by exceptional US spot participation relative to offshore perpetual turnover. Fetch 5.

I prefer participation to the raw Coinbase premium. A dollar/stablecoin discrepancy can masquerade as a BTC premium, and directly exploitable price differences are competed away quickly.

**Priority 8/10.**

### 5. Corporate financing and treasury-company disclosures

**Information:** A company may disclose both an acquisition and the financing capacity to continue acquiring.

- **Source:** SEC submissions JSON, filing HTML and exhibits. Strategy CIK `0001050446`.
- **History:** Extensive, including accession numbers and acceptance timestamps.
- **Cost:** Free. Text extraction and manual checking required.
- **First test:** Repeated BTC acquisition programmes with an explicitly funded continuation mechanism. Fetch 6.

The distinction between an announcement of completed purchases and an announcement of available financing is fundamental. The former is largely backward-looking.

**Priority 7/10.**

### 6. Stablecoin supply and publicly observable credit creation

**Information:** Changes in deployable dollar balances, potentially preceding greater speculative activity.

- **Source:** `https://stablecoins.llama.fi/stablecoincharts/all`
- **Alternative:** `https://stablecoins.llama.fi/stablecoincharts/Ethereum`
- **History:** Multi-year daily supply estimates. Retain `date` and circulating USD by peg category. Check response shape and historical revisions.
- **Cost:** Free where the public endpoint remains available.
- **First test:** At weekly boundaries, a 14-day increase in USD-pegged supply exceeding 1%, accelerating versus the previous 14 days, predicts positive seven-day SOL returns. Delay supply observations 72 hours.

Critical weakness: stablecoin issuance can reflect inventory management, migration between chains, demand already expressed or non-trading payments.

Gross mint alerts are particularly poor information. An issuer minting into its treasury does not establish external purchasing power.

**Priority 6/10.** Worth one screen, unlikely to justify an elaborate collector.

### 7. CFTC positioning in CME Bitcoin futures

**Information:** The inventory of leveraged funds, asset managers and other classified participants.

- **Source:** `https://www.cftc.gov/files/dea/history/fut_fin_txt_2025.zip`, repeat for 2024 and 2026.
- **History:** Weekly Traders in Financial Futures reports. Identify the CME Bitcoin contract by its market name and contract code.
- **Cost:** Free.
- **First test:** After publication, unusually large increases in asset-manager net exposure relative to open interest predict four-day BTC continuation.

Tuesday positioning usually becomes public days later. Reconstruct actual publication dates, especially during reporting disruptions. Many leveraged-fund shorts hedge spot holdings.

**Priority 5/10.**

### 8. Governance decisions, upgrades and protocol parameter changes

**Information:** Public proposals can establish when a previously optional economic change becomes binding.

- **Sources:** `https://hub.snapshot.org/graphql`, protocol governance forums, execution contracts and individual protocol GitHub releases.
- **History:** Votes, proposal text, creation times, voting deadlines and some execution transactions are public.
- **Cost:** Free. Substantial interpretation work.

Example Snapshot request:

```graphql
{
  proposals(first: 100, skip: 0,
    where: {space: "aave.eth", state: "closed"},
    orderBy: "created", orderDirection: desc) {
    id title body created start end scores choices
  }
}
```

First test only changes with a quantifiable economic consequence, such as redirecting protocol revenue to purchases or removing an existing issuance source. Enter after binding approval, before or following implementation according to a predeclared event subtype.

Ordinary software upgrades have little directional content.

**Priority 7/10 discretionary, 4/10 systematic.**

### 9. Prediction markets

**Information:** A public estimate of the probability of a discrete outcome, updated independently of the instrument being traded.

- **Polymarket discovery:** `https://gamma-api.polymarket.com/markets?closed=true&limit=100&offset=0`
- **Prices:** `https://clob.polymarket.com/prices-history?market=TOKEN_ID&startTs=A&endTs=B&fidelity=60`
- **Kalshi:** `https://api.elections.kalshi.com/trade-api/v2/markets` and its market candlestick endpoints. Older settled markets may require the historical endpoints.
- **History:** Substantial closed-market history exists. Intraday resolution, retention and complete discovery need checking.
- **Cost:** Public reads generally free.
- **First test:** An economically relevant outcome's probability moves ≥20 percentage points in 24 hours while the exposed underlying has moved less than half its ordinary daily absolute move. Follow the indicated direction for 48 hours.

The difficulty is identifying 30 independent events with the same causal mapping. Twenty contracts on one election are one underlying event.

Best use is preparing an outcome tree for individual events.

**Priority 7/10 discretionary, 4/10 systematic.**

### 10. Macro regime data, credit and energy

**Information:** Financing conditions influencing the willingness of institutions to hold risky assets.

- **Source:** `https://fred.stlouisfed.org/graph/fredgraph.csv?id=SERIES&cosd=2024-01-01&coed=2026-10-23`
- **Series:** `DGS2`, `DGS10`, `DGS30`, `DFII10`, `DTWEXBGS`, `BAMLH0A0HYM2`, `DCOILWTICO`, `VIXCLS`.
- **History:** Extensive daily observations. Publication delays and revisions matter. ALFRED vintages are preferable where available.
- **Cost:** Free.
- **First test:** Whether simultaneous increases in real yields and high-yield credit spreads predict a deterioration in the outcomes of independently selected long campaigns.

The desk already has part of this in `src/lib/skills/macro-rates-service.ts`. It reads the 30-year yield, 10-year yield, broad dollar and breakevens.

**Priority 6/10 as context, 3/10 as a standalone signal.**

---

## 1B. Forward collection, or historical data too compromised to rely upon

These are the collectors I would consider if the initial historical batch produces nothing. Durations are planning estimates for a useful first assessment, not assurances of statistical power.

| Rank | Information | Cheapest collector | Months |
|---|---|---|---:|
| 1 | Binding protocol and venue changes | Official feeds, saved announcements | 6–12 |
| 2 | Exchange access and transfer restrictions | Exchange notices, spot status and volume | 6–12 |
| 3 | Scheduled large execution orders | Public HL TWAP observations where visible | 3–6 |
| 4 | Labelled treasury/exchange transfers | Selected addresses and public RPC logs | 6–12 |
| 5 | Original ETF reports | Save each observed change and receipt time | 3–6 |
| 6 | Deribit skew and term structure | Public option summaries and tickers | 6–12 |
| 7 | HIP-3 executable basis | HL book, independent reference and session state | 6–12 |
| 8 | Predictions with contemporaneous depth | Event registry and hourly quotes | 12–24 |

### 1. Binding changes to market structure

Monitor the official Hyperliquid announcement channels, `https://hyperliquid.gitbook.io/hyperliquid-docs/`, official governance sources and deployer announcements.

Sample:

```json
{"type":"meta"}
{"type":"perpDexs"}
{"type":"metaAndAssetCtxs"}
```

POST to `https://api.hyperliquid.xyz/info`.

Save timestamped changes in contract specifications, leverage limits, margin tiers, fees, trading availability and identifiers.

First investigation: compulsory position reductions between a newly announced leverage reduction and its enforcement deadline.

This is more interesting than predicting voluntary purchases. The difficulty is observing the affected outstanding exposure.

### 2. Changes in exchange access

Collect official Binance, Coinbase, Upbit and Robinhood notices, including deposit openings, withdrawals, regional eligibility, delayed launches and trading resumption.

Use the announcement's actual first-observed time, scheduled activation, actual activation and affected networks.

First investigation: an established asset acquires a significant new fiat market while its existing spot supply remains freely transferable.

### 3. Public large orders with remaining execution

Investigate what Hyperliquid exposes for active TWAP orders and associated fills.

A candidate source is the `twapStates` WebSocket subscription for known addresses, where supported, and historical `userTwapSliceFills` information.

Verify accessibility before building anything. I cannot establish offline that a complete market-wide outstanding-order feed is public.

First investigation: does an identifiable order with substantial remaining size relative to normal spot turnover create continuation over the subsequent one to four hours?

**This is my highest-priority feasibility check.** A visible remaining order is much better information than a large completed trade. Cancellation and third-party hedging are serious limitations.

### 4. Labelled transfers and treasury wallets

Track a small, dated registry of disclosed foundation, corporate, custody and exchange addresses. Use public chain logs and finalized blocks.

First investigation: an established treasury's first transfer to an exchange after at least 60 inactive days, subject to materiality against spot turnover.

Transfers between two internal custody addresses do not qualify. A commercial label database might help, but I would spend nothing initially.

### 5. Original ETF publications

Poll the fund issuers and aggregate flow table every 10–15 minutes during the US reporting window.

Store the entire version at each change. Record missing issuers and subsequent corrections.

This resolves the largest weakness of the historical ETF study. Stop collection if the historical result fails even before realistic publication delays.

### 6. Deribit skew and term structure

GET under `https://www.deribit.com/api/v2/public/`:

```text
get_book_summary_by_currency?currency=BTC&kind=option
get_instruments?currency=BTC&kind=option&expired=false
ticker?instrument_name=INSTRUMENT
```

Repeat for ETH. Capture every 15 minutes.

Keep bid/ask IV, mark IV, delta, index, expiry, strike, open interest and receipt time. Construct constant-maturity 7-day and 30-day 25-delta risk reversals.

First investigation: a persistent increase in short-dated downside insurance demand relative to longer-dated insurance before material underlying weakness.

Historical trades and aggregate DVOL exist. They cannot establish a complete historical executable volatility surface. The prior DVOL experiment answers a different question.

### 7. HIP-3 references

Capture the perp book and mark together with the exact deployer's oracle methodology, reference-market session status and an independently timestamped external quote.

First investigation: price discovery when a reference market resumes after an unexpected suspension or a material announcement.

Free historical cash closes cannot establish what the perp could actually hedge against outside cash hours. A delayed free equity quote is insufficient for a live basis claim.

### 8. Prediction markets

Maintain a small registry of unresolved decisions with a direct economic mapping. Record probability, spread, depth, event wording and receipt time.

Use forecast probabilities recorded before resolution. Avoid building a collector for generic election, Fed or crypto sentiment.

---

## 1C. Sources I would deprioritise

| Source | Reason |
|---|---|
| CME FedWatch | Useful consensus. Historical intraday vintages are difficult, reaction is fast. |
| CME futures gaps | A previous close has no contractual obligation to be revisited. |
| Generic crypto exchange netflow | Historical address labels and internal transfers create severe errors. |
| Tokenomist unlock headline | Historical point-in-time schedules and revisions may require paid access. |
| DefiLlama unlock calendar | Useful discovery. Verify recipient, circulating supply and enforceability separately. |
| GitHub activity counts | Commits have ambiguous economic meaning and are easy to manufacture. |
| Social sentiment | Poor historical reproducibility, bot contamination and adverse latency. |
| Whale alerts | A transfer rarely establishes beneficial ownership or intent. |
| Raw stablecoin mint alerts | Treasury inventory is easily confused with deployed capital. |
| General breaking-news feeds | The first repricing belongs to automated participants. |

I would buy **no data subscription** for this account yet. A $50 monthly subscription consumes 5% of starting capital every month.

---

## 1D. The internal data audit

There are several material differences between the apparent dataset and what the implementation actually records.

### 1. The 1,614-wallet feed is not a 1,614-wallet historical panel

**This is the most important correction.**

The rating backup contains 1,614 wallets, generated June 15, 2026.

The current watcher:

- Selects favorites and actively followed leaders.
- Defaults to a 60-second interval, despite the older NAS script comment referring to 30 seconds.
- Establishes an initial baseline without emitting synthetic opens.
- Suppresses same-side position changes below 5%.
- Writes positions on the initial baseline or an action.
- Prunes `leader_actions` after **seven days**.

See `scripts/trader-watch.ts`, `src/lib/trader-watch/leader-watch-service.ts` and `leader-diff-business-logic.ts`.

There is a further subtlety. The rubric decays consensus using `leader_positions.updated_at`, but an unchanged book may not be rewritten. Consequently, a still-open position can appear increasingly stale while the daemon is healthy.

That makes three separate concepts difficult to distinguish:

- Age of the trader's position.
- Age of the latest successful observation.
- Age of the latest material book change.

**Follow-up:** separate these timestamps before interpreting historical leader freshness. The existing comment in `rubric-inputs-service.ts` already acknowledges part of this problem.

The unused information is the distinction between opening an unusual exposure and maintaining habitual exposure. An ordinarily market-neutral wallet suddenly carrying directional risk is more interesting than its absolute notional.

I would first investigate whether that distinction predicts *how long the trader maintains the exposure*. Establishing behavioural predictability precedes testing its profitability.

### 2. Market snapshots are especially valuable for execution research

The NAS runs the rubric scan every five minutes. The snapshot schema covers mark, funding, OI, premium, leader net, de-risking, taker flow, book imbalance and HYPE Assistance Fund balance.

The round 2 archive contained 183,627 observations from June 25 through December 12. It resides outside this repository, so I relied on its documented audit.

Important limitations:

- Supabase market snapshot retention is 60 days.
- Rubric score retention is 30 days.
- Flow and imbalance are point samples.
- Several thousand five-minute intervals were missing across the four coins.
- No historical ladder-sized execution book is established by these snapshots.

**Unused application:** condition the cost of acting on a catalyst on the state of the market at the actual decision time.

For each candidate, estimate overshoot, spread, subsequent adverse excursion, stop slippage and probability of missing entry. Compare these with the cost assumed when the ladder was drafted.

That could eliminate consistently bad executions without requiring another directional predictor.

### 3. Rubric scores contain a useful record of competing decisions

Migration `0009` records both sides, individual pillars, gates, confidence, no-trade reasons, input hashes and configuration versions.

The interesting dataset is the rejected alternative at each decision.

Freeze the following attribution exercise:

- Select actual candidate ladders before their outcome.
- Recover the latest contemporaneous rubric rows for both sides.
- Compare accepted candidates with candidates declined solely because of a specific gate.
- Replay identical execution and exits.
- Group by configuration version, setup family and catalyst.

The GO-crossing strategy was killed. I would not reopen it.

The question is whether a particular veto improves the opportunity set the operator already selects.

### 4. The Assistance Fund is a reconciliation problem

There is a HYPE balance field. It cannot independently establish the time, price or amount of economic purchases.

The unused measurements are:

- Purchase execution relative to eligible protocol revenue.
- Delay between revenue and deployment.
- Abnormal suspension of purchases.
- Transfers and accounting changes.

The interesting event would be a documented change in the purchase policy or a persistent departure from its established implementation schedule.

The balance-change trade already failed to establish enough evidence.

### 5. The desk has the beginnings of a valuable labelled dataset

The December 14 review reports:

| Dataset | Evidence |
|---|---|
| Live closed ladders | 33, net +$35.91, mean +0.02R |
| Paper trades | 124, net −$95.68 across the legacy account |
| Tail decisions | 3 counted attempts, one taken |
| Steward counterfactuals | 22, net −$17.74 if followed |

The paper scorecard also reports 9,280 missing funding hours. Reconcile those before treating the account-level paper net as definitive.

I inspected the older underlying `regime-split-expectancy` extracts:

- 114 hypotheses, of which 101 have an R outcome and are not excluded.
- Those 101 observations occupy only **37 distinct creation dates**.
- **44 of 101** came from trend-follow on August 8–9.
- 75 live ladder outcome records, including **50 never filled**.
- 68 fire records. All 25 open-fire records filled. The 17 failed records concern adds, reductions or stop moves.

The local extracts omit the full text of the theses. Supabase has `hypotheses.statement`, `ladders.thesis` and decision reasons.

Two conclusions follow.

**First, the independent sample is much smaller than the trade count.** A burst of correlated trades is one market experiment.

**Second, entry selection, execution and management can be separated.** The fire records demonstrate why a generic fill-failure rate would be misleading.

### 6. Use the decision ledger as a research instrument

Migration `0054` already provides the right foundation. The `swing4h-v1` counterfactual and probability scoring exist.

I would annotate the existing decisions with a small, fixed vocabulary:

- Catalyst and public source.
- First-public time and known implementation time.
- Economic actor and remaining action.
- Estimated action size relative to daily spot turnover.
- Directional mechanism.
- Expected duration.
- Prior market move.
- Specific invalidation.
- Reason for declining or taking.
- All four independent probability estimates.

Record these before knowing the result. Never reconstruct conviction from a winning thesis.

Measure three separate effects:

1. **Selection:** shadow R on taken candidates minus shadow R on declined candidates.
2. **Execution:** actual initial fill versus the shadow executable fill.
3. **Management:** actual campaign R minus the original shadow campaign R.

The registered shadow cost is 18 bp round trip. Preserve that contract. Also report an independent research comparison under round 3 friction.

I would not fit a machine-learning model to these labels yet.

---

# 2. Catalysts worth preparing for

The central distinction is between knowing **when information arrives** and knowing **when economic activity must occur**.

The second category interests me considerably more.

## Move-size reference

I calculated the following unconditional median absolute moves using the local round 3 in-sample candles, sampled at midnight UTC.

| Instrument | 4h | 24h | 48h |
|---|---:|---:|---:|
| BTC | 0.49% | 1.17% | 1.87% |
| ETH | 0.73% | 1.97% | 2.97% |
| SOL | 0.96% | 2.56% | 3.61% |
| HYPE | 1.64% | 4.21% | 5.35% |

Established smaller native perps had a pooled median absolute daily move around 3.4%. The early HIP-3 equity sample had a weekday 24-hour median around 2.5%.

These are descriptive baselines. The following event move ranges are research planning estimates, **not measured historical event averages**. They refer to potentially interesting 24-hour absolute moves. Frequencies are approximate opportunities across the relevant universe.

## Ranked catalyst list

### 1. New fiat-market access for an established token

- **Notice:** Minutes to days. Upbit market-support notices, Coinbase listings, Robinhood and Binance spot announcements.
- **Move:** 5–25% on meaningful smaller names. Initial upward bias, potentially substantial subsequent reversal.
- **Shape:** Prepare before opening. Require evidence of genuine turnover, a failed sell-off and renewed demand. Continuation only after confirmation.
- **Frequency:** Approximately 1–5 relevant events/month across venues.
- **History:** Partial to good from historical first trading candles, weaker for exact announcement times.

The attractive feature is a second wave of participants entering an existing market.

### 2. Mandatory changes to leverage, collateral or market eligibility

- **Notice:** Hours to weeks. Venue risk announcements, HL contract specifications, governance decisions.
- **Move:** Potentially 3–15% on affected, crowded instruments. Direction depends on whose position must shrink.
- **Shape:** Prepare for reduction in the exposed direction. Require failed recovery and continuing pressure before entry.
- **Frequency:** Irregular, perhaps 0–3 relevant events/month.
- **History:** Scattered announcements. Affected historical positions are the major missing input.

A new lower leverage limit applying only to new trades has much less relevance than one requiring existing exposure to change.

### 3. Binding protocol revenue and supply decisions

- **Notice:** Days to weeks. Snapshot, governance execution queues, official proposals.
- **Move:** 5–20% where the economic change is substantial.
- **Shape:** Prepare before the decisive vote or execution. Continue in the direction implied by the implemented economics after confirmation.
- **Frequency:** Approximately 1–3 material decisions/month across a broad token universe.
- **History:** Public votes and execution transactions. Manual classification required.

Examples include disabling emissions, redirecting material revenue, changing collateral utility and mandatory conversion of existing assets.

### 4. Treasury coupon auctions and fiscal announcements

- **Notice:** Auction calendar known weeks ahead. Details published before auction. Coupon results generally follow the announced competitive deadline.
- **Source:** TreasuryDirect auction schedule and quarterly refunding announcements.
- **Move:** BTC 1–3% over a day in a consequential rates episode. Sign depends on demand and financing response.
- **Shape:** Prepare both scenarios. Prefer continuation after a weak auction, rising yields and a failed BTC recovery.
- **Frequency:** Roughly seven nominal coupon auctions/month, plus quarterly refunding.
- **History:** Excellent for results. Intraday rates and when-issued pricing are less accessible.

This is my preferred addition to the **major-coin preparation calendar**.

### 5. Corporate financing and treasury acquisition programmes

- **Notice:** Scheduled shareholder votes and prospectus effectiveness can be known weeks ahead. Routine 8-K disclosures are semi-scheduled.
- **Source:** SEC EDGAR, investor relations, prospectus supplements.
- **Move:** BTC 1–4% in a significant capital-allocation episode. Treasury equities can move considerably more.
- **Shape:** Continuation following confirmed deployable financing. Avoid chasing retrospective purchase headlines.
- **Frequency:** Approximately 2–5 relevant disclosures/month, with extensive dependence between them.
- **History:** Excellent filing history. HIP-3 execution history remains short.

### 6. Staking withdrawals, redemption queues and conversion windows

- **Notice:** Hours to weeks, depending on protocol rules.
- **Source:** Protocol withdrawal queues, finalized chain state, official redemption contracts and governance decisions.
- **Move:** 2–10%, depending on scale and liquidity.
- **Shape:** Trade a confirmed dislocation between redeemable value and available liquidity, or confirmed selling pressure ahead of a specifically identified conversion.
- **Frequency:** Continuous queues but perhaps 0–2 material changes/month.
- **History:** Protocol-specific. Often reconstructible with archive access.

A holder gaining liquidity does not necessarily intend to sell. The valuable information is the scale, economic incentive and actual route to market.

### 7. Reference-market suspensions and reopenings

- **Notice:** The suspension is often unexpected. Resumption may subsequently be announced minutes or hours ahead.
- **Source:** NasdaqTrader trading halts, exchange bulletins, underlying futures notices and HIP-3 deployer notices.
- **Move:** Individual securities 3–20% in serious cases.
- **Shape:** Prepare for the reopening. Require an independently observable reference, executable spread and confirmation of directional price discovery.
- **Frequency:** Low on the current supported universe.
- **History:** Halt logs generally exist. Joint perp/reference execution history is weak.

This is a stronger question than betting on a routine closed-market premium disappearing.

### 8. Central bank decisions outside the US

- **Notice:** Months. ECB monetary policy calendar, Bank of Japan monetary policy meeting schedule, Bank of England MPC dates.
- **Move:** BTC 1–4% in a genuine global liquidity surprise.
- **Shape:** Follow confirmed cross-asset transmission after the decision. Avoid unconditional breakout orders.
- **Frequency:** Approximately two decisions/month combined.
- **History:** Excellent official decision archives. Free intraday FX and rates coverage is less consistent.

The BoJ is most interesting during periods of substantial yen-funded carry exposure. Its exact decision release time can vary.

### 9. Index additions, removals and benchmark reconstitution

- **Notice:** Days to weeks. S&P DJI announcements, Nasdaq index notices, FTSE Russell calendars and MSCI review notices.
- **Move:** Affected stocks 2–10% around significant surprises. Considerable variation.
- **Shape:** Follow an unexpected admission or removal following confirmation, ending before mechanical closing execution.
- **Frequency:** Quarterly clusters. Few qualifying names/month on the existing 18-stock cache.
- **History:** Public changes and effective dates, incomplete historical constituent expectations and short HIP-3 history.

Distinguish surprise membership changes from fully anticipated rebalancing.

### 10. Legal and regulatory decisions

- **Notice:** Court hearing dates, decision periods, statutory deadlines and scheduled votes. Exact ruling time frequently unknown.
- **Source:** SEC SRO rulemaking notices, Federal Register, CourtListener/RECAP, official court calendars.
- **Move:** A directly exposed token could move 10–40%. Direction entirely conditional on outcome.
- **Shape:** Prepare mutually exclusive scenarios. Require verified decision text, initial move, failed reversal and renewed extreme.
- **Frequency:** Approximately 0–2 meaningful events/month.
- **History:** Public decisions, weak homogeneous samples.

Excellent discretionary preparation candidates. Poor pooled statistical candidates.

### 11. Energy and geopolitical supply decisions

- **Notice:** OPEC+ meetings known in advance. EIA petroleum reports follow published schedules.
- **Source:** OPEC calendar, EIA Weekly Petroleum Status Report.
- **Move:** Oil 1–5% in meaningful surprises. BTC transmission uncertain.
- **Shape:** Prefer the directly affected instrument if the contract and reference are suitable. Require an independent macro transmission mechanism for crypto.
- **Frequency:** Weekly petroleum reports, less frequent consequential policy decisions.
- **History:** Extensive public releases. Relevant local commodity perp history is absent.

### 12. HL-specific market changes

- **Notice:** Variable. Official HIP-3 updates, validator decisions, announced upgrades, fee schedules and auction configurations.
- **Move:** HYPE 3–10% in a consequential episode, potentially much larger for a small associated market.
- **Shape:** Prepare for an actual change in economic rights, market access, compulsory collateral demand or revenue policy.
- **Frequency:** Irregular, perhaps 0–2 economically material episodes/month.
- **History:** Fragmentary. Build a dated manual archive first.

Routine HIP-3 auction outcomes alone provide little reliable directional information about HYPE.

## Calendar items I would reject as standalone opportunities

| Catalyst | Why |
|---|---|
| Routine published token vest | Known schedule, uncertain selling, hedging can occur earlier |
| Predictable software hard fork | Implementation success often expected |
| Regular funding payment | Known mechanism, heavily competed |
| Standard futures expiry | Contractual settlement does not imply directional demand |
| Ordinary index rebalance | Widely anticipated execution, specialist participants |
| Previously announced buyback rate | Existing activity can already be capitalised |
| Widely expected rate decision | Surprise and guidance matter |
| Routine product conference | No binding transaction or reliable directional consequence |

I would avoid describing any category as universally priced in. The desk can reject a proposed trading mechanism without proving perfect market efficiency.

---

# 3. Correlation and lead-lag

A profitable lead-lag requires more than a significant correlation. I want evidence that information at time T predicts an **incremental return beginning after our executable entry**, conditional on the move that has already occurred.

## Ranked candidates

### 1. Persistent ETF allocation → BTC

- **Lead:** Exceptional reported net capital allocation.
- **Lag:** Additional allocations over the following two to five trading days.
- **Reason for persistence:** Mandate implementation and investor flows can be spread over several sessions.
- **History:** Farside tables.
- **Frozen test:** Fetch 3.

If the previous allocation predicts further allocation but fails to predict BTC returns, the market is absorbing it efficiently. Stop there.

### 2. US spot participation → BTC perpetual

- **Lead:** Exceptional Coinbase spot activity relative to Binance derivatives.
- **Lag:** 12–36 hours.
- **Reason for persistence:** A large spot purchaser may execute a programme across multiple sessions.
- **History:** Coinbase candles and local Binance ZIPs.
- **Frozen test:** Fetch 5.

The outright Coinbase price discrepancy is generally too fast. Persistent changes in participation are the research question.

### 3. Treasury inventory → yields and risk appetite → BTC

- **Lead:** Auction dealer allocation.
- **Lag:** 8–48 hours.
- **Reason for persistence:** Balance-sheet distribution and hedging can continue after results are public.
- **History:** Treasury Fiscal Data and optional FRED diagnostics.
- **Frozen test:** Fetch 4.

If the auction statistic cannot predict the intermediate rates response, I would distrust a profitable BTC result.

### 4. Korean demand → global trading in an established asset

- **Lead:** A new KRW trading channel attracts material capital.
- **Lag:** One to three days.
- **Reason for persistence:** Regional segmentation and customer onboarding.
- **History:** Upbit trading candles and HL funding.
- **Frozen test:** Fetches 1–2.

Raw Korean premium arbitrage is a different business requiring local banking, FX and transfer infrastructure.

### 5. Treasury capital formation → BTC

- **Lead:** Disclosed financing and recurring purchase activity.
- **Lag:** Several days.
- **Reason for persistence:** Issuing securities and converting the proceeds into BTC takes time.
- **History:** SEC filings.
- **Frozen test:** Fetch 6.

This is a more credible direction of causality than observing MSTR's share price and extrapolating it into BTC.

### 6. Stablecoin expansion → altcoin risk appetite

- **Lead:** Persistent growth in deployable stablecoin balances.
- **Lag:** Several days to two weeks.
- **Reason for persistence:** Capital may move through exchanges, lending and collateral channels before reaching risk assets.
- **History:** DefiLlama stablecoin history.
- **Frozen test:** Section 1A.6.

Require an intermediate increase in exchange or risk-asset activity. Supply growth by itself is ambiguous.

### 7. Major equity-sector shock → economically connected tokens

- **Lead:** Unexpected changes to AI infrastructure investment, semiconductor supply or regulation.
- **Lag:** One to three days.
- **Reason for persistence:** Retail thematic reallocations and slower interpretation by participants outside equity markets.
- **History:** SEC filings, dated company releases and the HL daily cross-section.
- **Frozen test:** For NVDA earnings with explicitly raised forward revenue guidance, measure the next two trading days of equally weighted TAO, RENDER and FET against BTC. Require each token to be active before the event. Reverse on lowered guidance.

This has too few independent earnings events for graduation. A large NVDA move alone is a poor economic signal for AI tokens.

### 8. Prediction-market odds → directly exposed assets

- **Lead:** A substantial revision in the probability of an economically binding decision.
- **Lag:** Several hours to days when the underlying requires specialist interpretation.
- **Reason for persistence:** The prediction market may have different participants from the token market.
- **History:** Polymarket and Kalshi histories, subject to availability and contract validation.
- **Frozen test:** Section 1A.9.

Restrict the universe to direct exposure. An election probability and a basket of vaguely associated tokens are too easy to rationalize retrospectively.

### 9. Sector-specific news → related HL assets

- **Lead:** A verified development with a shared economic consequence for multiple protocols.
- **Lag:** 4–48 hours.
- **Reason for persistence:** The direct beneficiary is easier to identify than the second-order beneficiaries.
- **History:** Timestamped announcements and `htf-replay` daily OHLC.
- **Frozen test:** Freeze sector membership before each historical announcement. Buy an equal-weight basket of exposed peers excluding the announcing asset, beginning at the second UTC midnight after publication. Hold 48 hours, 8% individual stops, obtain actual hourly funding.

Use exposure defined before reading the market reaction. A token rising first is insufficient to designate it a sector leader.

## Relations I would treat as context or reject

| Relationship | Assessment |
|---|---|
| Nasdaq futures → BTC seconds later | Real common information, predominantly too fast |
| US overnight session → subsequent BTC catch-up | Weak unconditional premise |
| BTC → MSTR, COIN, miners at cash open | Real valuation relationship, opening auction incorporates it |
| MSTR price → BTC | Substantial reverse causality |
| Spot and perpetual price discrepancies | Real, usually competed away before our entry |
| Dollar up → BTC down | Regime dependent, useful context |
| Gold up → BTC follows | Unstable monetary narrative |
| Oil spike → BTC down | Depends on inflation, growth and policy response |
| BTC dominance turning → automatic alt season | Largely circular measurement |
| Leader meme token → remaining memes | High selection bias and unstable membership |
| CME gap must fill | Folklore |
| Prediction probabilities → BTC direction | Usually too indirect without a specific decision |
| Closed-market HIP-3 premium → certain convergence | Missing reference value and hedge availability |

The most useful question to ask of a correlation is **what intervention would break it?** If the answer is just a change in market sentiment, I would give it little capital.

---

# 4. Fetch tonight

I recommend **six pulls supporting five frozen hypotheses**. The first two constitute one complete market-access experiment.

If engineering time is limited, run Fetches 3, 4 and 5 first. Their execution inputs are already present.

## Common protocol

### Local inputs verified

Under `data/backups/hyperliquid-study/`:

- `htf-entry-delay/{BTC,ETH,SOL}_4h.json` each contain 4,981 uninterrupted positive-volume bars.
- `spot-perp-carry/funding-{COIN}.json` has complete hourly coverage for the round 3 major-coin partitions.
- `catalyst-classes/binance-klines/` has 98,784 distinct contiguous 15-minute bars each for BTCUSDT and ETHUSDT, January 1 2024 through October 25 2026.
- The 235-name `listing-drift/manifest.json` includes 56 delisted contracts. By October 24, 228 non-major names had reached 90 days from first funding, including names subsequently delisted.

These are coverage checks. I did not evaluate any proposed signal's subsequent return.

### Execution and inference

Apply round 3 execution throughout:

- Independent $1,000 account per hypothesis, $10 nominal R, no compounding.
- Notional `min(400, 10 / stopFraction)`. Reject below $10.
- One campaign at a time. Earliest signal wins, alphabetical ties.
- Only completed observations available at decision time.
- Signal from a completed 4h candle waits one full additional 4h bar. External releases require at least 15 minutes and the stated delay.
- Native stop from actual slipped fill, adverse high/low touch, worse open for gaps.
- Fixed time exit, no target, no adds.
- Actual signed hourly HL funding, using contemporaneous 4h open proxies for settlement marks where necessary.
- Reject missing signal inputs. Missing execution or funding during an active campaign invalidates that replay until repaired.

| Market | Fee per fill | Adverse base | Adverse stress |
|---|---:|---:|---:|
| BTC, ETH, SOL, HYPE | 4.5 bp | 16 bp | 32 bp |
| Other native perps | 4.5 bp | 30 bp | 75 bp |
| HIP-3 cash hours | Higher applicable fee | 16 bp | 40 bp |
| HIP-3 outside cash | Higher applicable fee | 40 bp | 100 bp |

Use higher actual applicable fees wherever required.

At a 3% stop, a major-coin trade needs approximately **1.16% favourable movement** to earn +0.25R after base execution costs, before funding. The stress equivalent is approximately 1.48%.

That is already a substantial part of BTC's ordinary daily move.

### Split and pass bar

All times UTC, end exclusive.

- IS September 1 2024–July 1 2025.
- OOS July 8 2025–October 24 2026.
- Market-access study starts October 1 2024 to accommodate historical candle limits.
- No crossing partitions. Save IS results before calculating OOS.
- Five hypotheses × two costs = ten looks. One-sided corrected alpha **0.005**.
- 100,000 whole-calendar 28-day block bootstrap draws, seed `20261214`, including idle blocks. Group common economic events together.

Require:

1. At least eight IS campaigns and **30 OOS campaigns**, occupying at least 12 OOS blocks.
2. Positive IS and OOS means at both costs.
3. OOS base mean above the individual threshold below.
4. Positive OOS base mean in both chronological halves and after removing the best total-P&L block.
5. Positive corrected lower bound and adjusted null tail ≤0.05.
6. Positive incremental performance against the specified descriptive control.

Report net dollars/month over elapsed calendar time, marked drawdown, costs, funding, missingness and trade counts.

A pass earns a prospective experiment. A small sample earns **INSUFFICIENT**. Historical dates already used in previous rounds cannot provide a pristine independent holdout.

---

## Fetch 1 — Upbit historical KRW market openings

For each supported underlying in the HL manifest, normalize token identifiers. Handle `kPEPE`, `kSHIB`, `kBONK` and other multiplier contracts explicitly. Reject ambiguous mappings.

```text
GET https://api.upbit.com/v1/candles/days
    ?market=KRW-{SYMBOL}
    &to=2026-10-24T00:00:00Z
    &count=200
```

Also fetch `KRW-BTC`.

Page backwards using the oldest returned `candle_date_time_utc` as the next exclusive `to`.

Continue until the earliest available record, or until 2024-06-01 for an already established KRW pair.

Keep:

```text
market, candle_date_time_utc, timestamp,
opening_price, high_price, low_price, trade_price,
candle_acc_trade_price, candle_acc_trade_volume
```

Store failed symbols separately. An unavailable pair does not establish that it never traded.

For launches meeting the age requirement, corroborate actual market opening with dated notices. Flag relistings, migrations and scope limitations.

## Fetch 2 — Matching historical HL execution

POST JSON to `https://api.hyperliquid.xyz/info`.

For each eligible event from Fetch 1, obtain the interval from seven days before the opening through seven days afterwards.

```json
{"type":"candleSnapshot","req":{"coin":"COIN","interval":"4h","startTime":A,"endTime":B}}
```

```json
{"type":"fundingHistory","coin":"COIN","startTime":A,"endTime":B}
```

Use integer UTC milliseconds. Request funding in seven-day slices. Deduplicate and check the hourly grid.

Retain candle `t,T,o,h,l,c,v,n`; funding `coin,time,fundingRate,premium`.

HL's latest-5,000-candle limit applies regardless of the requested start. Verify that each window actually exists.

### Frozen test A — New Korean capital access

- **Universe:** Native HL tokens excluding BTC, ETH, SOL, HYPE, with at least 90 days of prior HL funding.
- **Signal:** First KRW trading day completes. Require KRW turnover at least 5% of simultaneous Upbit BTC turnover.
- **Entry:** Long at 04:00 UTC following that completed UTC day.
- **Exit:** 48 hours.
- **Stop:** 8%.
- **Control:** Same token and hour exactly 28 days earlier, subject to the same historical eligibility.
- **Pass:** +0.40R.
- **Sample outlook:** Uncertain. Count events before implementing the return replay. Thirty OOS campaigns may be difficult.

If archived notices cannot adequately account for removed markets, this remains a selection-biased screen regardless of its return.

---

## Fetch 3 — BTC ETF flow history

```text
GET https://farside.co.uk/bitcoin-etf-flow-all-data/
```

Parse the historical daily table from January 11 2024 through October 23 2026. No pagination expected on the all-data table.

Keep trading date, each individual fund's net flow, reported aggregate, missing indicators and raw source text. Normalize units to USD millions. Preserve outflow parentheses.

Reconcile individual funds against the reported total. Do not treat blank fund entries as zero without establishing their meaning.

### Frozen test B — Persistent institutional allocation

- **Universe:** BTC.
- **Signal:** On report day D, the last three complete reported daily flows have the same nonzero sign. Absolute three-day sum is at or above the previous 60 complete three-day sums' absolute 80th percentile.
- **Availability:** D + 3 calendar days at 12:00 UTC, deliberately conservative.
- **Entry:** 16:00 UTC that day, following the flow direction.
- **Exit:** 48 hours.
- **Stop:** 3%.
- **Control:** Same direction and decision time seven days earlier. Descriptive only.
- **Pass:** +0.25R.
- **Sample outlook:** Hundreds of report dates. Thirty campaigns across the entire sample are plausible. Thirty OOS remain uncertain.

Also report whether the next three reported trading days have greater same-direction flows than their unconditional baseline.

A profitable price result without flow persistence deserves particular scepticism. Revised history can still contaminate this test despite the delay.

---

## Fetch 4 — Treasury auction allocation history

```text
GET https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query
    ?filter=auction_date:gte:2023-01-01,auction_date:lte:2026-10-23
    &sort=auction_date
    &page[size]=1000
    &page[number]=1
```

Follow pagination metadata or increment page number until exhausted. URL-encode the query.

Retrieve full rows initially. Normalize the returned agency field names for:

```text
CUSIP, auction date, original security term,
security type, issue date, reopening,
offering amount, total accepted, primary dealer accepted,
indirect accepted, direct accepted, bid-to-cover,
high yield, inflation-indexed and floating-rate indicators
```

Use TreasuryDirect historical announcements to establish the competitive deadline for each auction. Do not assume a single UTC hour throughout daylight saving changes.

### Frozen test C — Dealer inventory shock

- **Universe:** BTC.
- **Events:** Nominal 2-, 3-, 5-, 7-, 10-, 20- and 30-year coupon auctions. Include reopenings by original term. Exclude TIPS and floating-rate notes.
- **Signal:** Dealer share of competitive awards is at or above the 75th percentile of the prior 12 auctions of the same original term.
- **Definition:** Dealer accepted divided by dealer, direct and indirect accepted combined.
- **Entry:** Short at the first 4h boundary at least four hours after the scheduled competitive deadline.
- **Exit:** 36 hours.
- **Stop:** 3%.
- **Control:** Same direction and local clock seven days earlier.
- **Pass:** +0.25R.
- **Sample outlook:** Approximately 180 eligible auction occasions across the research dates before filtering. Roughly 45 upper-quartile observations expected before conflicts.

For attribution, report subsequent yield changes separately. Do not change the BTC rule after seeing them.

This is the cheapest test of a genuinely external scheduled inventory mechanism.

---

## Fetch 5 — Coinbase institutional participation

```text
GET https://api.exchange.coinbase.com/products/BTC-USD/candles
    ?granularity=3600
    &start=2024-06-01T00:00:00Z
    &end=2024-06-11T00:00:00Z
```

Advance in ten-day UTC windows through October 24 2026. The request stays below 300 hourly candles.

Sort and deduplicate by timestamp. Keep `[time,low,high,open,close,volume]`. Reject incomplete observation windows.

Join the local Binance `BTCUSDT-15m-*` files. If needed, the archived URL format is:

```text
https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/15m/BTCUSDT-15m-YYYY-MM.zip
```

Use base BTC volume from both venues. Binance's contract volume must be verified as underlying units.

### Frozen test D — Spot-led institutional activity

- **Universe:** BTC.
- **Decision:** Weekdays at 20:00 UTC.
- **Signal:** Coinbase BTC volume divided by Binance USD-M BTC volume over 12:00–20:00 exceeds the 80th percentile of the preceding 60 weekday windows.
- **Price confirmation:** Absolute Coinbase return across the same eight hours ≥0.75%.
- **Entry:** Follow the Coinbase return direction at next 00:00 UTC.
- **Exit:** 36 hours.
- **Stop:** 3%.
- **Control:** Same price confirmation and entry, with participation between its previous 40th and 60th percentiles.
- **Pass:** +0.25R.
- **Sample outlook:** Approximately 550 weekday observations before filtering. A reasonable chance of obtaining 30 or more campaigns.

The key result is whether external spot participation adds information beyond the same underlying move.

This is my first choice for a quick historical falsification.

---

## Fetch 6 — Strategy financing and purchases

```text
GET https://data.sec.gov/submissions/CIK0001050446.json
```

Provide an appropriate identifying SEC User-Agent and respect the published access limits.

Read `filings.recent`. Follow entries in `filings.files` where required:

```text
GET https://data.sec.gov/submissions/{name}
```

For every 8-K, 8-K/A, 424B5 and relevant registration statement from January 1 2024 through October 23 2026:

```text
GET https://www.sec.gov/Archives/edgar/data/1050446/{ACCESSION_NO_DASHES}/{PRIMARY_DOCUMENT}
```

Use the accession directory's `index.json` for additional exhibits.

Keep:

```text
accessionNumber, acceptanceDateTime, filingDate,
form, primaryDocument, item numbers,
purchase period, BTC acquired, aggregate purchase cost,
financing proceeds, unused disclosed programme capacity
```

Manually verify extracted values against the original filing. Repeated disclosures covering the same acquisition period constitute one event.

### Frozen test E — Continuing funded accumulation

- **Universe:** BTC.
- **Signal:** First publicly filed disclosure of a positive BTC acquisition during the preceding seven days, with an associated active financing programme whose disclosed remaining capacity exceeds the reported acquisition cost.
- **Entry:** Long at the first 4h boundary at least eight hours after SEC acceptance.
- **Exit:** 96 hours.
- **Stop:** 4%.
- **Control:** Identical weekday, direction and time 14 days earlier.
- **Pass:** +0.30R.
- **Sample outlook:** Potentially adequate during the frequent reporting period. Financing extraction and overlapping events may reduce it considerably.

Report subsequent acquisition activity as the intermediate outcome.

This study may show that the buyer is predictable yet too small relative to BTC liquidity to create tradeable excess return. That is a useful negative result.

---

## Fetch order and budget

| Order | Experiment | Estimated implementation | Main limitation |
|---:|---|---|---|
| 1 | Coinbase participation | Low | May simply identify volatility |
| 2 | Treasury awards | Low | Indirect BTC transmission |
| 3 | ETF allocation | Low | Historical report timing |
| 4 | Korean access | Medium | Listing completeness |
| 5 | Corporate acquisition | Medium/high | Filing interpretation |

I would cap this batch at five hypotheses, with no threshold sweeps and no replacement hypothesis for an insufficient sample.

If all five fail, close the systematic search for now.

---

# 5. Where I would put the operator's attention

## Build a discretionary book of identifiable economic events

**Recommendation 9/10.** Use the existing tail-campaign infrastructure to establish whether the operator can select better opportunities than the mechanical benchmark.

The account has three unusual properties:

- Its size permits participation in relatively small opportunities.
- The operator can research the economics of a specific event.
- The engine can wait patiently for a prepared price condition.

Those advantages matter most for uncommon situations where a generic automated participant would struggle to classify the event correctly.

The desk should aim to know considerably more about ten consequential events than it knows about hundreds of minor technical setups.

### The weekly preparation list

Maintain at most five active event dossiers.

For each, answer seven questions before drafting anything.

1. **Who acts?** Identify the buyer, seller, issuer, protocol, exchange or class of position holders.
2. **What remains to be done?** Separate completed activity from outstanding activity.
3. **How material is it?** Express the plausible flow against normal executable spot turnover and available liquidity.
4. **When does it happen?** Record announcement, decision, implementation and settlement separately.
5. **What is already expected?** Estimate consensus and measure the price move since first disclosure.
6. **What would contradict the thesis?** Specify an observable economic disconfirmation and a structural price invalidation.
7. **How much time do we have?** Establish why the opportunity could remain after a delayed entry.

An event without a credible answer to questions 1–3 stays observation-only.

### The ladder shape

**Before the event**

- Draft conditional scenarios hours or days in advance.
- Define the relevant price structure, acceptable entry area and latest valid entry time.
- Establish the outcome that would invalidate each direction.
- Leave the draft inactive where interpreting the event requires human judgement.

**After the event**

- Confirm the economic outcome against its primary source.
- Wait for the first reaction and an attempted counter-move.
- Require the counter-move to fail.
- Arm continuation beyond the renewed extreme, provided the trigger has not already been passed.
- Cancel the opportunity if the relevant economic transaction is already complete.

**After entry**

Use the existing tail contract where eligible. Preserve its position limits, protective stop, funded-add requirements, structural trailing exit, event exclusion and maximum holding period.

The existing contract permits BTC, ETH and SOL only. Other instruments belong in a separately registered shadow study until the operator deliberately changes that scope.

The engine's actual completed-candle behaviour matters. Size from the executable mark, anticipate overshoot, and arrange the explicit time exit. An expired entry ladder does not close an open position.

### Give the four sceptics a precise job

| Reviewer | Primary challenge |
|---|---|
| Economic | Does the identified actor actually have remaining activity? |
| Market | Has the market already incorporated its consequence? |
| Quantitative | What happens in comparable events and what is the base rate? |
| Execution | Can this particular ladder survive latency, gaps and costs? |

Each records a probability of reaching +2R before the others' reasoning influences it.

Preserve the existing contract. The panel identifies defects and records forecasts. A majority vote has no independent trading authority.

### The experiment that matters

For the next 30 registered tail attempts, retain the existing stop criteria and add the three attribution comparisons from the internal audit.

The central research question becomes:

**Does having a researched, economically specific catalyst improve the outcome of the same executable ladder relative to taking the mechanical opportunity without that information?**

That is falsifiable. It measures the operator's contribution directly. The database and most of the necessary machinery already exist.

## The 10x reality

At the current listing frequency, even a respectable additional small systematic edge would have limited effect on the time needed to reach $10,000.

A 10x in three years requires approximately 6.61% compounded monthly. At 5% all-in risk per campaign, the difference between repeatedly paying execution costs and occasionally capturing a sustained multi-R move is substantial.

Accepting total loss changes the permissible risk budget. It provides no evidence of positive expectancy.

I would leave all existing live registrations unchanged, spend no money on commercial data, run the five historical experiments, and concentrate subsequent operator effort on the quality of catalyst selection.

**My strongest conclusion from four rounds is that the desk should research outstanding economic activity and the quality of its own decisions. Those are the two information sources it has investigated least thoroughly.**