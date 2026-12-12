# Astra round 2, 12 December 2026

**One forward paper test. No historical pass.** Shorting a new perp
from day 1 to day 7 earned $1,016.89 after costs over the 613-day
holdout. The corrected tail was 0.067 and the corrected lower bound
was -0.167R. The second half made only $109.11. No result establishes
a path from $1,000 to $10,000.

[Plan](ASTRA_ALPHA_PLAN_2026-12-12_round2.md) |
[Reproduce](../../scripts/analysis/astra-round2/README.md) |
[Forward registration](PREREGISTRATION_listing-distribution.md)

## Decision and economics

The [paper drafter](../../scripts/scout-listing-drafts.ts) defaults off.
The rule qualified for data collection at both costs. It missed the
stronger historical bar. The nominal $30 risk per ticket is 3% of the
account. Three simultaneous stops risk 9% before gaps, fees and funding.
The entry is a $250 short on the first 4h boundary strictly after the
first funding hour plus 24h. Cover on a 12% stop or six days later.

- Base IS earned $717.61. January 2025 alone contributed $627. Removing
  the best fixed block left +0.272R. OOS had 16 occupied blocks. Removing
  its best left +0.635R. One OOS entry was blocked by the cap. Of 46
  entries, 22 stopped. Four later delistings contributed $143.16.
- OOS gross $1,123.73 less fees $9.87, adverse fills $54.83 and funding
  $42.14. The harsh case stopped 23 and earned $838.86. The forward
  scorer matched all 180 ticket outcomes across costs and splits.
- Historical monthly means on $1,000 were $50.49 base and $41.65 harsh.
  Ordinary 95% block intervals for those means were $11.02 to $91.62
  and $2.96 to $82.63. They ignore selection. They do not bound future
  months. Actual OOS months by entry ranged from -$127 to +$286 rounded.
  The first half earned $907.78 and the second $109.11, about $10.84
  per month in the latter. Only 11 listings arrived in 2026. At one
  trade a month, the OOS average ticket gives about $22 base or $18 harsh.
  Treat that as a frequency scenario. A month without entries earns zero.
- The main risk is a common decline in a cohort of newly listed tokens.
  This is unhedged. The test cannot distinguish selling by early holders
  from a broad altcoin drawdown. Marked DD uses 4h opens and stop fills
  for listings. It can miss intrabar losses. Funding uses proxy marks.
  A squeeze, trading halt or missing book could lose much more than 1R.

## All results

Ranked by OOS base net R per trade. R is $30 on listings and $10 on
snapshots. Compare dollars for account impact. Each row has its own
$1,000 account. IS and OOS each show n, mean R, USD per month and
maximum marked drawdown in USD. Idle time counts. The two rows
marked control are descriptive.
The adjusted tail is one-sided. Tiny samples can give degenerate tails.

| Rule | IS n | R | $/mo | DD | OOS n | R | $/mo | DD | Adj p | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Short days 7 to 28 | 28 | +0.739 | +89.13 | 370.55 | 41 | +0.828 | +50.58 | 191.17 | 0.721 | fail |
| Short days 1 to 7 | 44 | +0.544 | +103.03 | 244.52 | 46 | +0.737 | +50.49 | 182.80 | 0.067 | register |
| Fund HYPE | 3 | +2.603 | +24.50 | 19.82 | 8 | +0.517 | +18.24 | 32.43 | 1.000 | thin |
| Crowding 48h | 26 | -0.070 | -5.73 | 43.39 | 31 | +0.198 | +27.13 | 72.77 | 1.000 | fail |
| Fund HYPE/ETH | 3 | +0.262 | +2.46 | 15.62 | 8 | +0.060 | +2.12 | 20.76 | 1.000 | thin |
| Crowding 4h | 144 | -0.007 | -3.26 | 44.14 | 169 | +0.002 | +1.15 | 51.79 | 1.000 | fail |
| Premium shock | 190 | -0.043 | -25.69 | 103.54 | 194 | -0.028 | -24.31 | 116.65 | 1.000 | fail |
| Retreat 5m | 283 | -0.029 | -25.50 | 82.87 | 335 | -0.029 | -42.32 | 96.08 | 1.000 | fail |
| Fade OI flush | 61 | +0.021 | +3.93 | 26.17 | 84 | -0.031 | -11.40 | 71.38 | 1.000 | fail |
| Crowding 5m | 2363 | -0.033 | -242.86 | 773.96 | 2321 | -0.033 | -337.56 | 768.07 | 1.000 | fail |
| Flow and book | 1828 | -0.034 | -193.70 | 620.17 | 1903 | -0.035 | -296.19 | 671.60 | 1.000 | fail |
| Retreat 4h | 51 | -0.009 | -1.44 | 42.97 | 62 | -0.039 | -10.65 | 50.21 | 1.000 | fail |
| Follow OI flush | 63 | -0.145 | -28.72 | 96.78 | 83 | -0.042 | -15.49 | 59.79 | 1.000 | fail |
| Busy + other fund | 1 | -0.312 | -0.98 | 4.92 | 2 | -0.105 | -0.93 | 7.01 | 1.000 | control |
| Busy + high fund | 3 | +0.145 | +1.37 | 10.76 | 3 | -0.110 | -1.45 | 10.53 | 1.000 | control |
| OI build, flat price | 47 | +0.081 | +11.91 | 49.42 | 37 | -0.121 | -19.71 | 52.94 | 1.000 | fail |
| Fade first day | 45 | -0.303 | -58.68 | 478.81 | 47 | -0.177 | -12.37 | 587.11 | 1.000 | fail |
| Short launch day | 46 | -0.153 | -30.26 | 255.40 | 47 | -0.262 | -18.35 | 381.85 | 1.000 | fail |
| Retreat 48h | 25 | +0.554 | +43.48 | 44.83 | 23 | -0.335 | -34.03 | 78.23 | 1.000 | fail |

### Harsh fills

| Rule | IS n | R | $/mo | DD | OOS n | R | $/mo | DD | Adj p | Ex best R |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Short days 7 to 28 | 28 | +0.690 | +83.20 | 383.34 | 41 | +0.682 | +41.63 | 190.25 | 1.000 | +0.349 |
| Short days 1 to 7 | 44 | +0.487 | +92.27 | 264.47 | 46 | +0.608 | +41.65 | 192.91 | 0.419 | +0.498 |
| Fund HYPE | 3 | +2.581 | +24.29 | 19.81 | 8 | +0.496 | +17.52 | 33.01 | 1.000 | +0.185 |
| Crowding 48h | 26 | -0.076 | -6.23 | 46.42 | 31 | +0.194 | +26.55 | 70.94 | 1.000 | +0.086 |
| Fund HYPE/ETH | 3 | +0.240 | +2.26 | 15.83 | 8 | +0.043 | +1.53 | 21.02 | 1.000 | -0.064 |
| Crowding 4h | 144 | -0.027 | -12.31 | 61.82 | 169 | -0.019 | -14.27 | 65.14 | 1.000 | -0.033 |
| Premium shock | 190 | -0.063 | -37.64 | 137.83 | 194 | -0.047 | -40.60 | 141.62 | 1.000 | -0.069 |
| Retreat 5m | 283 | -0.049 | -43.27 | 138.73 | 335 | -0.049 | -71.86 | 163.04 | 1.000 | -0.048 |
| Fade OI flush | 61 | +0.001 | +0.10 | 28.08 | 84 | -0.049 | -18.12 | 78.41 | 1.000 | -0.067 |
| Crowding 5m | 2363 | -0.053 | -391.17 | 1246.61 | 2321 | -0.053 | -542.33 | 1232.08 | 1.000 | -0.053 |
| Flow and book | 1828 | -0.054 | -308.43 | 984.53 | 1903 | -0.055 | -464.05 | 1051.98 | 1.000 | -0.057 |
| Retreat 4h | 51 | -0.029 | -4.65 | 46.97 | 62 | -0.059 | -16.13 | 58.02 | 1.000 | -0.080 |
| Follow OI flush | 63 | -0.165 | -32.69 | 109.03 | 83 | -0.066 | -24.03 | 74.37 | 1.000 | -0.120 |
| Busy + other fund | 1 | -0.332 | -1.04 | 5.12 | 2 | -0.125 | -1.10 | 7.20 | 1.000 | -0.435 |
| Busy + high fund | 3 | +0.125 | +1.17 | 10.76 | 3 | -0.130 | -1.72 | 10.53 | 1.000 | -0.231 |
| OI build, flat price | 47 | +0.061 | +8.95 | 52.43 | 37 | -0.141 | -22.95 | 57.78 | 1.000 | -0.179 |
| Fade first day | 45 | -0.351 | -68.12 | 533.55 | 47 | -0.230 | -16.10 | 622.19 | 1.000 | -0.337 |
| Short launch day | 46 | -0.379 | -75.19 | 544.18 | 47 | -0.416 | -29.12 | 586.53 | 1.000 | -0.608 |
| Retreat 48h | 25 | +0.534 | +41.88 | 46.02 | 23 | -0.355 | -36.03 | 82.58 | 1.000 | -0.461 |

### Base entry cohorts

Cells show n and mean net R. No entry is shown as a dot.

| Rule | IS 2024 | IS 2025 | OOS 2025 | OOS 2026 |
|---|---:|---:|---:|---:|
| Short days 7 to 28 | 14 / +0.35 | 14 / +1.13 | 30 / +1.11 | 11 / +0.05 |
| Short days 1 to 7 | 24 / +0.05 | 20 / +1.14 | 35 / +0.66 | 11 / +0.99 |
| Fade first day | 24 / -0.31 | 21 / -0.30 | 36 / -0.29 | 11 / +0.18 |
| Short launch day | 25 / -0.20 | 21 / -0.10 | 36 / -0.20 | 11 / -0.48 |

| Rule | IS 2026-06 | IS 2026-07 | IS 2026-08 | IS 2026-09 | OOS 2026-10 | OOS 2026-11 | OOS 2026-12 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Fund HYPE | . | . | 3 / +2.60 | . | 4 / +0.07 | 3 / +0.39 | 1 / +2.70 |
| Crowding 48h | . | 12 / -0.14 | 11 / -0.09 | 3 / +0.28 | 16 / -0.29 | 12 / +0.42 | 3 / +1.93 |
| Fund HYPE/ETH | . | . | 3 / +0.26 | . | 4 / +0.00 | 3 / -0.11 | 1 / +0.81 |
| Crowding 4h | . | 76 / -0.00 | 57 / -0.04 | 11 / +0.15 | 83 / -0.03 | 65 / +0.01 | 21 / +0.09 |
| Premium shock | . | 90 / -0.05 | 88 / -0.05 | 12 / +0.10 | 81 / -0.03 | 79 / -0.08 | 34 / +0.11 |
| Retreat 5m | 18 / -0.00 | 123 / -0.03 | 79 / -0.03 | 63 / -0.03 | 61 / -0.03 | 168 / -0.03 | 106 / -0.03 |
| Fade OI flush | 6 / +0.06 | 16 / +0.09 | 23 / -0.05 | 16 / +0.04 | 16 / +0.15 | 36 / -0.03 | 32 / -0.12 |
| Crowding 5m | . | 1345 / -0.03 | 884 / -0.03 | 134 / -0.04 | 1332 / -0.03 | 742 / -0.03 | 247 / -0.03 |
| Flow and book | . | 547 / -0.03 | 792 / -0.03 | 489 / -0.04 | 754 / -0.03 | 794 / -0.03 | 355 / -0.05 |
| Retreat 4h | 3 / +0.30 | 20 / +0.05 | 15 / -0.02 | 13 / -0.16 | 16 / -0.06 | 29 / -0.11 | 17 / +0.10 |
| Follow OI flush | 6 / -0.12 | 16 / -0.16 | 25 / -0.17 | 16 / -0.11 | 16 / -0.21 | 36 / -0.04 | 31 / +0.04 |
| Busy + other fund | . | . | . | 1 / -0.31 | 1 / -0.42 | 1 / +0.20 | . |
| Busy + high fund | . | . | 3 / +0.15 | . | 2 / -0.21 | 1 / +0.09 | . |
| OI build, flat price | 3 / +0.24 | 16 / +0.22 | 18 / +0.08 | 10 / -0.19 | 12 / +0.02 | 20 / -0.15 | 5 / -0.35 |
| Retreat 48h | 2 / +0.60 | 9 / +0.87 | 7 / +0.85 | 7 / -0.15 | 8 / -0.38 | 11 / -0.16 | 4 / -0.74 |

## What failed

- Days 7 to 28 made $1,097.58 then lost $78.92 across calendar
  halves. In 2026 they made only $16.03. The adjusted tail was 0.721.
  The launch-day short lost in both splits. Fading the first day
  also lost in both. There is no reason to buy listing-day execution.
- The Assistance Fund balance was first observed on 13 July. Looking
  back across the scored dates gave 40 usable IS days and 55 OOS.
  High accumulation occurred on 5 and 11. After overlaps and the end
  cut there were just 3 and 8 trades. The spread lost its positive
  mean after removing the best OOS week. Among days with round 1
  turnover at least 1.5 times normal, high accumulation gave -0.110R
  versus -0.105R otherwise. Three trades versus two. These groups
  were matched only on the turnover threshold. The comparison cannot
  separate transfers, fee demand and market beta. Turnover decisions
  end on 14 November. The control dollar rates include the idle tail.
- An OI drop and price move lost in both directions OOS. The flat-price
  build failed after a positive IS. There are no forced-fill labels.
  Premium shocks lost at both costs. Hourly funding was never the signal.
- Retreat at 48h went from +0.554R to -0.335R. Aggregate crowding at
  48h flipped the other way, with a loss in October. The 4h crowding
  mean left $1.15 per month and failed harsh costs. Leader net is a
  signed weighted score. De-risk is the trailing two-hour USD share
  of exits, reductions and flips. Neither identifies which wallet left.
- Agreement of flow and book lost $51.62 before fees and
  slippage OOS. Thousands of highly dependent observations cannot save
  that trade. Five-minute crowding and flow/book together illustrate
  the cost problem. Their separate OOS harsh losses exceeded the entire
  $1,000. Those are fixed-ticket diagnostics continued through ruin.
  A real account would stop sooner. No leverage or liquidation model.

## Audit and inference

The manifest contains 235 native perps including 56 marked delisted.
All have first funding times. The 94 since September 2024 include 16
delisted. All 94 have 35 days of 4h bars and funding hours. The 5,000
bar cap did not truncate those windows. Pre-funding zero-volume history
is present on 39 names more than four hours before first funding.
It never sets the anchor. Two SCR bars on day 11 have zero volume
inside a longer hold. Neither is an entry or exit. All selected day 1
tickets passed the positive-volume cross-check. A current manifest can
omit failed or renamed markets. The direction of this bias is unknown.
Older daily names lack matched early funding. No extension backwards.

The archive has 183,627 raw observations from 25 June 11:40 to 12
December 19:25 UTC. Each coin had a five-minute median interval,
12 gaps above an hour and a maximum gap of 4,312 minutes. First capture
within two minutes of a grid point wins. Same-ms repeats occurred once
each on BTC, SOL and HYPE. Percentages below are missing values.
Marks, quotes, OI, premiums and leader net had no nulls.

| Coin | Rows | Gaps over 10m | De-risk % | Flow % | Book % | Fund % |
|---|---:|---:|---:|---:|---:|---:|
| BTC | 45,911 | 1,333 | 7.02 | 11.10 | 10.85 | 100 |
| ETH | 45,868 | 1,352 | 18.11 | 10.93 | 10.86 | 100 |
| SOL | 45,926 | 1,325 | 17.38 | 11.35 | 10.84 | 100 |
| HYPE | 45,922 | 1,329 | 10.75 | 11.29 | 10.85 | 11.43 |

Flow is a point sample. Nulls never vote. The 5.5 months cover one
regime. The panel can expose friction and sign changes. It cannot
establish stability across regimes, independent leader skill, buyback
causality or available execution depth. Stops and DD can miss moves
between observations. Snapshot exits waited through outages. Across
base rows including controls, 23 IS and 24 OOS exits were past their
scheduled horizon. Historical settlements run through 26 October 12:00.
OOS used 5,517 estimated leg-hours across rules, including repeats.
Prior marks were over 20 minutes old on 894 IS and 238 OOS leg-hours.
When both mark and estimated rate were stale the charge was at least
1 bp per hour adverse. Actual settlements keep their sign.

All fees were 4.5 bp per fill. Majors used 2 or 6 bp adverse each way.
The BTC CPI and FOMC samples had 579 and 2,208 valid quotes. Median
full spreads were 0.21 and 0.20 bp. Maxima were 6.05 and 10.47 bp.
The smallest depth on either side across ten levels was $573 and $621.
Aggregated depth cannot price a walk. These samples say nothing about
thin listings. Assume 50 or 150 bp slippage per launch-day fill and
25 or 75 bp thereafter. At $250 that first fill alone costs about
$1.36 or $3.86 including the fee. A day 1 round trip at flat marks
costs about $1.48 or $4 before funding. Actual impact is unknown.

Listing cohorts split at 1 April 2025. Restart flat 8 April. Snapshots
split at 1 October 2026 and restart 4 October. Both end before 12
December. The [plan](ASTRA_ALPHA_PLAN_2026-12-12_round2.md) preceded
outcomes. IS ran first. No rule was revised. Use 38 comparisons for
17 strategies and two controls at two costs. IS screens only. The
30,000-draw bootstrap resamples 28-day listing or seven-day snapshot
entry blocks. A fixed calendar block can split one economic event.
Ten OOS snapshot blocks and 16 occupied listing blocks give imprecise
tails. The corrected results do not account for unknown desk searches.
Prior work used overlapping dates. Only future paper observations are fresh.

After formatting the code, all 76 ledger hashes and all summaries matched
the original run. Replay SHA-256 digests for both partitions follow.

```text
original code and plan   ae85669153b24dacc1228032eea7ecf07fa5b3bfe5b9ec13be1430430061ae04
formatted code and plan  a20ca80a73509384ba4c4cf449fa1158d208d3fc02f9b08ca2dd5ddd13e0a8d7
input data               ed624db0c9ee2b55fa08c1cad45be6589f6849fbc6aa63576ad5aaaf711035d5
```

## Exact missing fetches

None sent. For the following read-only info bodies use POST to
`https://api.hyperliquid.xyz/info`. A and B are UTC Unix milliseconds.
Use daily slices, A inclusive and B the next boundary minus 1 ms.
Save exchange time, receipt time, symbol and raw response. Retry overlaps
with deduplication. Obtain missing past depth and capped bars from archives.

```text
{"type":"meta"}
{"type":"fundingHistory","coin":"COIN","startTime":A,"endTime":B}
{"type":"candleSnapshot","req":{"coin":"COIN","interval":"4h","startTime":A,"endTime":B}}
{"type":"l2Book","coin":"COIN"}
{"type":"metaAndAssetCtxs"}
{"type":"userFillsByTime","user":"0xfefefefefefefefefefefefefefefefefefefefe","startTime":A,"endTime":B}
```

1. Recover the exchange listing and settlement log from 1 September
   2024 through 12 December 2026. Include immutable ID, renames,
   delistings, first and last executable times and settlement price.
   From 13 December 2026 for 730 days take meta hourly. Query each new
   symbol's funding from inception, then refresh funding and 4h bars
   through day 8 or settlement. Keep capturing through the last exit.
   Retain hourly marks and sequence-stamped depth around entry, stop
   and exit. Capture full sides at every 4h boundary and five seconds
   later, plus a continuous book stream during holds. Walk $250 at
   entry and actual cover size on exit. Count rejected and partial fills.
2. BTC, ETH, SOL and HYPE need settled rates from 26 October 2026
   13:00 to 13 December 00:00 exclusive. Fetch BTC, ETH and SOL 4h bars
   from 14 November 00:00 to the same end. Extend both daily through
   12 December 2027. Retain the full four-coin five-minute snapshot schema
   in the brief over that next year, plus wallet membership, action time,
   signed size and observation time. Archive five-minute asset contexts
   and fill-level liquidations with event ID, side, price, size and time.
3. Obtain fund fills for 13 July 2026 through 12 December 2027. Use the
   fills body in five-minute slices and reconcile capped history with
   the operator archive. Deduplicate by trade ID. Retain spot symbol,
   side, size, price and fee. Match spot balances against transfers and
   burns separately. A cleaned balance series alone cannot do this.
