# Astra round 3 — frozen research plan

**My call is to keep listing-short live at $30, leave HTF live off for now, and concentrate the next research round on forced transactions with predictable timing.** Confidence 8/10. The desk has exhausted a substantial part of the obvious price-signal search space.

The most interesting new question is whether we can identify someone who will *have to trade later*, before their execution begins.

I would give the existing book roughly a **1% chance of reaching $10,000 within three years**. There is substantial uncertainty around that estimate. Finding another genuine edge matters considerably more than increasing leverage today.

This is an offline preregistration. I inspected the repo and computed coverage and signal-frequency statistics only. No hypothesis forward returns, network requests, file changes or repo validation commands.

---

## 1. Ranked shortlist

Dollar figures assume a separate $1,000 account for each test, $10 nominal risk per campaign, and exactly the minimum passing expectancy after costs.

| Rank | Hypothesis | Trades/mo | Pass R | $/mo at bar |
|---:|---|---:|---:|---:|
| 1 | Weekend single-stock inventory unwind | 1.5 | 0.35 | 5.25 |
| 2 | Leveraged equity ETF closing rebalance | 5.0 | 0.20 | 10.00 |
| 3 | Volatility-window expiry buying | 1.2 | 0.25 | 3.00 |
| 4 | Binance spot delisting displacement | 0.7 | 0.50 | 3.50 |
| 5 | Observable margin distress before liquidation | 2.0 | 0.30 | 6.00 |
| 6 | Token distribution actually reaching recipients | 1.0 | 0.40 | 4.00 |
| 7 | Options expiry dealer hedge unwind | 1.5 | 0.25 | 3.75 |
| 8 | HLP redemption-driven inventory reduction | 0.6 | 0.40 | 2.40 |

The first three frequency estimates have local feature-scale evidence. The remaining five are planning estimates with considerable uncertainty.

These are deliberately demanding bars. A statistically positive rule earning $1 per month at research size is generally a poor use of operator attention.

**Do not add the dollar estimates together.** They are conditional on passing, ignore portfolio conflicts and assume fills on every eligible signal.

## 2. What the data actually covers

I inspected the underlying cache files, including their timestamps, schemas and empty responses.

| Dataset | Actual usable coverage |
|---|---|
| `htf-replay` | 234 daily OHLC series, 56 delisted, 219,968 bars through Oct 24 2026 |
| `listing-drift` | 235-name manifest, 94 listings with daily and 4h OHLCV and ~45 days of funding |
| `hip3` | 18 `xyz` US equities, 1h from Apr/May 2026, 15m from Sep 4, through Oct 26 |
| `catalyst-classes` | HL BTC, ETH, HYPE closes at three resolutions, Binance BTC/ETH 15m ZIPs |
| `spot-perp-carry` | Four majors, 4h spot/perp OHLC and 105,828 funding observations |
| `cross-venue-funding` | 14 Binance monthly ZIPs in Jun–Sep 2026, 12 populated HL proxy files |
| `oi-direction-filter` | 22 populated files of 1,844, four majors, 1,463 rows Jun–Sep 2026 |
| `dvol-straddle-filter` | Five BTC/ETH DVOL extracts and 16 chart extracts around selected dates |
| `htf-entry-delay` | Four majors, daily, 4h and 1h OHLCV through Nov 14 2026 |
| `regime-split-expectancy` | 11 candle extracts, 114 hypotheses, 75 ladder outcomes, 68 fires |
| `wallet-rating` | 1,614 wallets scored as of Jun 15 2026, four rating philosophies |

Important qualifications:

- `htf-replay` has some candles before 2022, including synthetic pre-trading history. Its 4,488 funding chunks were selected around earlier HTF trades. They cannot support arbitrary strategies without refetching.
- `listing-drift` contains considerably more candle history than the brief suggests. It has 294,276 four-hour bars. Funding is much shorter.
- HIP-3 has **no commodity, FX or index contracts**, matching funding, cash-market quotes or historical depth in this cache.
- The Binance candle ZIPs span January 2024 through October 25 2026. The HL 15m catalyst files cover only September–October 2026.
- In `htf-entry-delay`, BTC, ETH and SOL have uninterrupted positive-volume 4h bars from August 6 2024. HYPE starts December 5. The carry cache supplies complete hourly funding for the proposed four-coin test dates.
- The round 2 snapshot archive is referenced outside this repo. I did not access it. Its documented 5½ months would be inadequate for establishing a new structural effect anyway.

The underlying data supports one complete new historical test immediately and two interesting HIP-3 screens with missing execution inputs.

## 3. Common frozen test protocol

These rules apply to all eight hypotheses unless explicitly superseded below.

### Execution

- One independent $1,000 account per rule. No compounding during research.
- $10 nominal R. Notional = $10 / stop fraction, capped at $400. Reject orders below $10.
- One campaign at a time per rule. Earliest eligible signal wins. Alphabetical ties unless a ranking is specified.
- Completed observations only. Allow at least 15 minutes for drafting and manual arming. Historical hourly decisions fill at the following hourly boundary. Four-hour decisions wait one full 4h bar.
- A scheduled trade known sufficiently early can be armed in advance.
- Native protective stop from actual entry. Stop on adverse high/low, gap at worse opening price. No target, trailing stop or discretionary exit.
- A time exit uses the first executable observation at or after its deadline. Ladder expiry alone does not close a position.
- Skip signals with missing inputs. Missing execution history during a position invalidates that replay until repaired. Never silently drop the position.
- Actual signed hourly funding. Never assume zero funding.

### Costs

Adverse execution per fill, **in addition to** 4.5 bp taker fees per side or the actual higher applicable venue fee.

| Market | Base | Stress |
|---|---:|---:|
| BTC, ETH, SOL, HYPE | 16 bp | 32 bp |
| Other native perps | 30 bp | 75 bp |
| HIP-3 during cash session | 16 bp | 40 bp |
| HIP-3 outside cash session | 40 bp | 100 bp |
| Announced delisting | 50 bp | 150 bp |

These are assumptions. Record actual executable depth prospectively. A stress failure rejects the hypothesis.

### Splits

All boundaries UTC, end exclusive. Reset flat between partitions. No campaign may cross a boundary.

- **A — local majors:** IS Sep 1 2024–Jul 1 2025. OOS Jul 8 2025–Oct 24 2026. HYPE begins Jan 1 2025.
- **B — HIP-3:** IS May 5–Oct 24 2026. Fresh OOS Jan 1 2027–Jan 1 2029.
- **C — new collection:** IS Jan 1 2027–Jan 1 2028. Fresh OOS Jan 8 2028–Jan 8 2031.

Use early data only to calibrate input availability and identify implementation errors. No parameter changes after reading results.

### Statistical decision

Freeze eight hypotheses and two cost scenarios. Bonferroni correction over **16 looks**, one-sided alpha `0.05/16 = 0.003125`.

For a pass, require all of the following:

1. Positive IS and OOS expectancy at both costs.
2. At least eight IS and 20 OOS campaigns, with 12 occupied OOS 28-day blocks.
3. Base OOS mean at or above the individual table threshold.
4. Positive base OOS mean after deleting the best total-P&L block, and separately in both chronological halves.
5. Positive corrected lower confidence bound and adjusted null tail ≤0.05, using 100,000 seeded whole-calendar-block bootstrap draws, seed `20261214`.

Include idle blocks. Keep all contemporaneous signals from a common event together. Report marked drawdown and monthly dollars over elapsed calendar time.

Insufficient observations mean **INSUFFICIENT**. Several of these ideas will probably die on sample size. A pass earns prospective paper collection only.

---

## 4. The eight hypotheses

### 1. Weekend single-stock inventory unwind

**Mechanism.** Crypto-native customers build individual equity exposure while the underlying US cash market is inaccessible. Dealers carrying the opposite inventory can hedge much more effectively when cash trading returns. An outsized company-specific weekend premium may therefore unwind on Monday.

This differs from the failed Sunday and Monday BTC/ETH directional trades. The instrument, dislocation and external liquidity event are different.

**Frozen rule**

- Universe restricted to the 18 cached `xyz` stocks.
- Use New York local time and the XNYS calendar. Require a full Friday and Monday session.
- At Sunday 18:00 calculate each perp's return from Friday 16:00. Subtract the contemporaneous median across eligible stocks. Require 12 names.
- Select the largest absolute residual. Require ≥3%. Fade its sign.
- Enter Sunday 19:00. Exit Monday 11:00. Stop 5%.
- Split B. Pass +0.35R. Estimate 1.5 trades/month, **$5.25/month**.

**Scale check.** Over the May–July exploratory window, five of 12 sampled weekends had a maximum absolute residual of at least 3%. No subsequent price behaviour was measured.

The risk is genuine company news. Do not retrospectively remove news weekends. Record them as a diagnostic.

**Data:** local candles support the preliminary screen. Obtain HIP-3 funding and forward books using Fetch 1 below. Use the raw calendar, including holidays and early closes.

### 2. Leveraged equity ETF closing rebalance

**Mechanism.** Daily-reset leveraged and inverse funds have to adjust exposure after an underlying move. Both structures can generate same-direction underlying demand into the close. A sufficiently large move may leave a predictable final-hour transaction.

This is a test of an external mechanical buyer or seller. Ordinary intraday momentum is the main competing explanation.

**Frozen rule**

- `xyz:TSLA`, `xyz:NVDA`, `xyz:MSTR`, `xyz:AMD`, `xyz:PLTR`.
- Tuesday–Friday full cash sessions, with a full preceding trading day.
- At 14:00 New York calculate the return from the preceding cash close.
- Pick the largest absolute move, minimum 7%. Trade in its direction.
- Enter 15:00. Exit 16:00. Stop 3%.
- Split B. Pass +0.20R. Estimate five trades/month, **$10/month**.
- Nonbinding diagnostic: apply the same threshold to AAPL, MSFT, AMZN, GOOGL and META. Report whether the proposed effect is distinguishable from general late-day continuation.

**Scale check.** Seventeen of 51 sampled May–July weekday observations reached 7% before calendar exclusions.

This is the highest-frequency promising idea. It also has the highest probability of being competed away. A 3% stop and +0.20R bar require about 60 bp net in the final hour. That is a substantial hurdle.

**Data:** local candles plus Fetch 1. Before interpreting a positive result causally, obtain historical daily fund assets and leverage objectives for the relevant single-stock funds from issuer holdings files.

### 3. Volatility-window expiry buying

**Mechanism.** Long-biased volatility-targeting funds and risk-controlled investment vehicles can increase positions when an unusually large historical observation rolls out of their variance estimate. The date of removal is predictable days in advance.

The signal comes from the age of a volatility observation. It does not require a breakout, directional reversal or low-volatility squeeze.

**Frozen rule**

- BTC, ETH, SOL and HYPE.
- At daily close form the previous 20 squared daily log returns.
- Require the oldest observation to explain ≥30% of their sum.
- Require absolute cumulative log return over the latest three days ≤4%.
- Rank by oldest observation's variance share. Buy the highest.
- Enter at 04:00 UTC after the decision. Hold 48h. Stop 5%.
- Split A. Pass +0.25R. Estimate 1.2 trades/month, **$3/month**.

**Scale check.** The IS feature window produced 23 qualifying coin observations across 18 distinct dates before overlap exclusions.

The weak link is whether enough real allocators use a discrete 20-day volatility window. Exponentially weighted sizing would largely erase the predicted discontinuity.

**Data: local data is enough.** Use `htf-entry-delay` daily and 4h bars with `spot-perp-carry` funding.

This is the cheapest complete falsification available.

### 4. Binance spot delisting displacement

**Mechanism.** Holders lose a major route to spot liquidity. Custodians, market makers and holders unable to transfer elsewhere need to sell or hedge before the deadline. This can create multi-day supply after an announcement.

The trade concerns established assets losing access to a market. It is independent of the new-perp listing-short rule.

**Frozen rule**

- Native HL perps at least 90 days old.
- First public Binance announcement removing **all spot trading** for an asset, with a scheduled deadline 48h–14 days away.
- Exclude pair-only removals, token swaps, migrations, mergers and redenominations. Require the HL perp to remain tradable at decision time.
- Short at the first 4h boundary at least four hours after publication.
- Cover 24h before removal or after five days, whichever comes first. Stop 12%.
- For a batch announcement, take the eligible coin with highest trailing 24h HL dollar volume. One trade per announcement.
- Split C. Pass +0.50R. Estimate 0.7/month, **$3.50/month**.

This requires a second wave of selling after the immediate announcement collapse. If that wave does not exist, the class has no edge at this latency.

**Data:** Fetch 1 and Fetch 2. Never infer announcement time from the last candle or present-day delisting flag.

### 5. Observable margin distress before liquidation

**Mechanism.** A specific leveraged account approaching its liquidation price has a limited ability to wait. Its voluntary reduction, liquidation or hedge may overwhelm the available local book.

Round 2 traded after aggregate OI had already declined. This test identifies the threatened inventory before it exits.

**Frozen rule**

- Freeze the 1,614 wallet-rating addresses at their existing snapshot. Ignore ratings, grades and historical profitability.
- Native perps other than BTC, ETH, SOL and HYPE, listed ≥90 days.
- Every 30 minutes identify isolated positions with value ≥$100,000 and liquidation distance between 2% and 5%.
- Require position value ≥10 times same-side executable exit depth within 1% of mark.
- Require distance to have narrowed by ≥2 percentage points over the preceding two hours, with position size declining less than 10%.
- Require the same wallet still distressed 30 minutes later.
- Trade in the direction of its prospective forced exit at the next 15m boundary following a 15-minute arm allowance.
- Hold eight hours. Stop 6%. One signal per wallet/coin in seven days. Rank by position/depth.
- Split C. Pass +0.30R. Estimate two/month, **$6/month**.

The wallet can deposit collateral. A reported liquidation price can move. A first-stage failure on coverage or frequency is entirely plausible.

**Data:** local addresses plus Fetch 1 and Fetch 3. The existing snapshot archive cannot reconstruct individual historic margin states.

### 6. Token distribution actually reaching recipients

**Mechanism.** A large distribution to many previously inactive holders creates potential sellers with a low cost basis. The useful information is actual distribution, including its size relative to liquidity.

Scheduled unlock headlines alone have too many classification errors.

**Frozen rule**

- Ethereum-mainnet tokens with unambiguous native HL perp mappings, traded ≥90 days.
- Observe ERC-20 transfers in completed six-hour windows.
- Require one contract to distribute to ≥100 distinct externally owned addresses that held less than 1% of their received quantity immediately before distribution.
- Require total distributed value ≥$1m and ≥10% of prior seven-day median HL daily dollar volume.
- Exclude zero-address burns, exchange hot-wallet senders, bridge contracts and token migrations. Freeze the exclusion registry before each partition.
- Short the highest distribution/volume ratio at the next 4h boundary at least four hours after detection.
- Hold 72h. Stop 10%. One signal per token per 30 days.
- Split C. Pass +0.40R. Estimate one/month, **$4/month**.

This deliberately includes airdrop and incentive distributions. One large vested insider retaining tokens is insufficient evidence.

**Data:** Fetch 1 and Fetch 4. The local listing data supplies neither recipient identities nor unlocked balances.

### 7. Options expiry dealer hedge unwind

**Mechanism.** Dealers hedging options acquired by customers can carry substantial delta into cash settlement. Expiry removes that hedge requirement. A concentrated near-expiry position can produce directional underlying flow around settlement.

The observable trade direction is an imperfect proxy for dealer inventory. This is the main reason for ranking it seventh.

**Frozen rule**

- BTC and ETH Deribit Friday expiries, 08:00 UTC.
- At Thursday 20:00 measure signed customer option delta traded over the preceding seven days in the expiring series, using taker direction and contemporaneous delta.
- Include strikes within 5% of current index. Require absolute signed delta ≥10% of the underlying's trailing median hourly HL dollar volume, both converted to dollars.
- Require the signed delta to represent ≥20% of absolute delta traded. Rank by delta/volume.
- Short positive customer delta, buy negative customer delta. Enter Friday 06:00, exit Friday 12:00. Stop 3%.
- Split C. Pass +0.25R. Estimate 1.5/month, **$3.75/month**.

This is independent of the previous DVOL straddle filter. It predicts signed hedge liquidation at contract expiry.

**Data:** Fetch 1 and Fetch 5. The local DVOL extracts cannot measure the mechanism.

### 8. HLP redemption-driven inventory reduction

**Mechanism.** Meaningful vault withdrawals can force a liquidity provider to shrink existing inventory. A concentrated position relative to the market's available liquidity creates a plausible temporary execution footprint.

**Frozen rule**

- HLP and its identifiable trading sub-vaults. Native perps only, excluding the four majors.
- Sample matching NAV and cumulative P&L observations hourly.
- Six-hour net external flow = change in NAV minus change in cumulative P&L.
- Require outflow ≥2% of starting NAV, and a surviving net coin position ≥$250,000 and ≥10 times exit-side 1% depth.
- Require inventory to have declined less than 20% over the measurement window.
- Trade against the largest qualifying inventory/depth ratio. Enter at the next hourly boundary after observation and arming.
- Hold 12h. Stop 6%. Refractory period 48h per flow episode.
- Split C. Pass +0.40R. Estimate 0.6/month, **$2.40/month**.

Kill the data collection early if the public interfaces cannot establish synchronized flows and consolidated inventory. A withdrawal may be met from cash reserves without any forced trade.

**Data:** Fetch 1 and Fetch 6.

---

## 5. Exact missing-data requests

These are specifications for a later collector. No requests were made. External endpoints and response availability require a preflight because this round is offline.

### Fetch 1 — Hyperliquid market data

POST `https://api.hyperliquid.xyz/info`, JSON. `A` and `B` are integer Unix milliseconds, inclusive, with `B` one millisecond before the next slice.

```json
{"type":"meta"}
{"type":"meta","dex":"xyz"}
{"type":"metaAndAssetCtxs"}
{"type":"metaAndAssetCtxs","dex":"xyz"}
{"type":"fundingHistory","coin":"COIN","startTime":A,"endTime":B}
{"type":"candleSnapshot","req":{"coin":"COIN","interval":"15m","startTime":A,"endTime":B}}
{"type":"l2Book","coin":"COIN"}
```

- For HIP-3 use `xyz:TICKER`. Retrieve funding May 1–Oct 27 2026 in seven-day slices. Use cached hourly OHLCV for IS.
- Capture HIP-3 Dec 15 2026–Jan 1 2029. Other forward rules Dec 15 2026–Jan 8 2031, with the preceding warm-up history where required.
- Metadata hourly, contexts every 15 minutes, settled funding and completed candles daily. Capture executable books at decision, intended entry and exit, and every minute during holds.
- Record spread, both sides and cumulative depth. If returned levels do not reach 1%, treat depth as incomplete.
- Preserve raw timestamps, receipt times, contract identities, fee schedules, trading interruptions and settlement records.

Old capped candle and book history needs a separate archive. A current book cannot fill a historical gap.

### Fetch 2 — Binance delisting announcements

Poll every 15 minutes, Dec 15 2026–Jan 8 2031.

```text
GET https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=161&pageNo=1&pageSize=50
GET https://www.binance.com/bapi/composite/v1/public/cms/article/detail/query?articleCode=CODE
```

Archive article code, first observation, publication time, original body and revisions. Use the later of publication and first observation. Verify catalog and response schema before starting the clock.

### Fetch 3 — Individual margin states

POST HL `/info` for each frozen address, staggered over each 30-minute interval.

```json
{"type":"clearinghouseState","user":"ADDRESS"}
```

Retain position coin, signed size, leverage type, entry price, liquidation price, account value, margin used and observation time. Capture qualifying addresses again at decision time. Respect API rate limits and reject stale observations.

### Fetch 4 — Ethereum distributions

Use an Ethereum archive RPC endpoint from Dec 15 2026 through Jan 8 2031. Freeze the contract map from `https://tokens.coingecko.com/ethereum/all.json` after resolving ambiguous symbols.

```json
{"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"address":"TOKEN","fromBlock":"A","toBlock":"B","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
{"jsonrpc":"2.0","id":2,"method":"eth_getCode","params":["ADDRESS","BLOCK"]}
{"jsonrpc":"2.0","id":3,"method":"eth_call","params":[{"to":"TOKEN","data":"0x70a08231PADDED_ADDRESS"},"BLOCK"]}
```

Use hexadecimal block numbers, historical `balanceOf` immediately before distribution, contract decimals and finalized blocks only. Archive the address-classification registry with its effective dates.

### Fetch 5 — Deribit options

GET under `https://www.deribit.com/api/v2/public/`, Dec 15 2026–Jan 8 2031.

```text
get_instruments?currency=BTC&kind=option&expired=false
get_last_trades_by_currency_and_time?currency=BTC&kind=option&start_timestamp=A&end_timestamp=B&count=1000&sorting=asc
ticker?instrument_name=INSTRUMENT
get_index_price?index_name=btc_usd
```

Repeat for ETH. Paginate or subdivide time windows until complete. Record instruments, expiry, strike, option type, trade ID, direction, quantity, timestamp, index and contemporaneous ticker Greeks. Sample Greeks every minute for active near-expiry strikes. Reject trades without a prior delta observation within two minutes.

### Fetch 6 — HLP

POST HL `/info` every five minutes, Dec 15 2026–Jan 8 2031.

```json
{"type":"vaultDetails","vaultAddress":"0xdfc24b077bc1425ad1dea75bcb6f8158e10df303"}
{"type":"clearinghouseState","user":"0xdfc24b077bc1425ad1dea75bcb6f8158e10df303"}
```

Repeat for identified trading children. Reconcile their accounts to aggregate NAV. Retain matched `accountValueHistory` and `pnlHistory` points at their original resolution. Do not interpolate apparent withdrawals.

---

## 6. The 10x account

### What deserves risk today

| Lane | My allocation now | Rule |
|---|---:|---|
| Listing-short | $30 | Keep registered size and two-position limit |
| HTF | $0 live | $10 when the graduation condition passes |
| Event straddle | $12/leg | Existing collection only, no increase |
| Tail campaign | Up to 5% all-in | Only qualified campaigns under existing contract |
| New research | $0 live | Independent paper tests first |

Listing-short has the strongest historical economics. Its OOS result was +0.737R across 46 tickets, although the corrected tail was 0.067. The second half earned only $109 versus $908 in the first. There were just 11 eligible listings in 2026.

I would underwrite **+0.20R per listing at approximately one trade per month** until fresh closes justify more. That is $6/month at the current size. Underwriting the full historical $50/month would materially distort the 10x calculation.

### Compounding after evidence

Once the existing registration reviews permit a new size rule, my proposed fractions are:

- Listing-short **4% of equity** per ticket after passing the 15-close review.
- HTF **2%** per signal after passing both paper graduation and live review.
- Tail **5% all-in** per campaign, unchanged.
- Event risk remains fixed until its own registered verdict.

Recalculate from marked equity at each new campaign. Round down. Keep the existing heat, gross, collateral, liquidation and daily-loss guards. Do not turn the percentage targets into minimum order sizes.

Every increase requires the corresponding new registration. The current listing and HTF contracts explicitly freeze dollar risk.

### Pyramiding

Keep adds exclusively in the tail lane. Listing and HTF have fixed exit contracts.

My proposed tail implementation:

1. Start with the existing catalyst, failed counter-move and structural invalidation requirements.
2. Size for at most 5% loss including execution costs. With a 3% stop, the desk's example implies approximately $36 nominal starter risk on $1,000.
3. At +1.5 initial price-risk units, following a failed pullback and renewed extreme, tighten the resting stop to entry or better.
4. Add at most 25% of original notional, with a stop distance no greater than 75% of the starter's.
5. At +3 initial units, after a separate pullback and renewed extreme, lock at least +1 initial unit on the original exposure. Add at most another 15% of original notional, tightening again.
6. Both adds must pass the actual profit-coverage and aggregate-loss checks. A skipped add stays skipped.
7. No fixed profit bank. Trail completed 4h structure, maximum 14 days, respecting the event exclusion.

The house add check assumes a stop fill 10% beyond the stop. That makes large adds surprisingly difficult to fund from unrealized profits. Model that exact check before attributing any convexity to this structure.

The existing playbook also records an unresolved overlapping-add race, `p42`. I would permit only one live add until that is resolved.

### Whole-account stop

- Retain the existing daily breakers.
- Pause at **$500 equity** for an attribution review.
- Resume only if a remaining lane has credible positive expectancy and its registration still permits trading.
- **End the experiment at $100 equity**, without depositing fresh capital.
- Freeze new entries once marked equity reaches $10,000 and reconcile executable closing value.

The $100 floor is practical. At that level the order minimum, fixed-ticket rules and slippage limits consume too much of the account.

### How likely is 10x?

A three-year 10x requires **6.61% compounded monthly**, equivalent to roughly 115% annually.

For scale, an illustrative continuous log-equity model gives the following probabilities of touching 10x within 36 months. This is account arithmetic using assumed growth and volatility, with no hypothesis returns computed.

| Monthly log growth | Monthly volatility | Approx. chance |
|---:|---:|---:|
| 1.0% | 10% | 0.1% |
| 1.0% | 12% | 0.6% |
| 2.0% | 12% | 2.2% |
| 2.5% | 12% | 3.9% |
| 3.0% | 14% | 10.5% |

These scenarios ignore lower stopping barriers, trading interruptions and changing opportunity counts. Real crypto P&L is also much more discontinuous than this model.

**My subjective estimate is approximately 1% within three years, with a plausible range below 0.1% to 5%.** A genuinely successful positive-skew tail lane could change that considerably.

The December 14 ledger has one actual tail campaign, approximately flat before costs. There is currently no evidence for assigning it positive expectancy.

The familiar 7–8% zero-edge estimate in the tail contract is broadly an eventual barrier-hitting argument. It does not establish the probability of getting there in three years.

---

## 7. Should HTF live be enabled now?

**No. Confidence 8/10. Keep the drafter off and retain the $10 launch size.**

The strongest argument for enabling it is legitimate. The four-coin replay earned +0.108R over 145 trades, its delayed-entry study still showed approximately +0.080R per signal at four hours, and the forward paper ledger has 25 closes at +0.42R.

Three facts determine my decision.

1. **The registered robustness test still matters.** The last published numerical cluster check showed +0.06R after removing the largest five-day entry cluster, +0.04R after the haircut, against +0.25R required. The December 14 scorecard still says CONTINUE. The updated numerical cluster result was not published there.
2. **The forward and live strategies differ.** Paper permits pre-print closes. The live registration specifies the daily channel exit or hard stop. The latest two BTC and ETH paper wins were closed inside the pre-FOMC window. That difference could account for meaningful expectancy.
3. **The wider prior is weak.** The all-coin result of −0.065R across 8,275 trades makes universe selection a serious concern.

At four trades per month and $10 risk, even the positive delayed replay prior implies approximately **$3.20/month**. The opportunity cost of waiting is modest. A live BTC position can also block a tail entry or event campaign.

My enable condition is the existing cluster-robust graduation bar, plus explicit reconciliation of the pre-print exit difference. Then use the frozen `min($10, $400 × stopFrac)` rule, kill on negative mean after 12 fired closes, and review at 20.

No increase based on the 68% win rate.

---

## 8. Run these three tests first

1. **Volatility-window expiry buying.** Complete local data, cheap implementation, distinct mechanism, immediate falsification possible. Run the frozen historical test first.
2. **Leveraged ETF closing rebalance.** Best estimated opportunity frequency. Fetch actual HIP-3 funding and establish whether final-hour friction leaves enough room. Start forward book capture immediately alongside the historical work.
3. **Weekend stock inventory unwind.** Strongest structural rationale and an especially good fit for pre-armed, minute-latency execution. It shares infrastructure with test two.

I would postpone the wallet, on-chain and options collectors until the first three produce results. They carry substantially greater data-engineering costs.

### Classes I would drop outright

- Unconditional commodity or FX trend. Insufficient distinction from the existing trend search.
- Cross-venue basis on a $1,000 account. Fragmented collateral, execution asymmetry and capital requirements overwhelm the likely dollar opportunity.
- Another liquidation proxy built from candle wicks, aggregate OI or unusual volume. Round 2 already supplied a sufficiently discouraging result.
- HL spot-auction sniping. The information and execution horizons are too short for this operator.
- Leverage optimization over the existing ledger. Thirty-three closed live ladder episodes and one actual tail campaign cannot support it.

**The priority is another source of positive expectancy.** The current account already has enough permission to take risk. It lacks enough demonstrated profitable opportunities to compound that risk into $10,000.