# Astra findings, 12 December 2026

**No paper candidate.** Eight of ten rules lost money after costs in the
holdout. Both positive means turned negative without their best 28 days.
Every adjusted one-sided tail was 1.00. This sample cannot establish a
repeatable edge. No scout flag, registration or execution change follows.

## Base results

Ranked by OOS mean net R per two-leg campaign. Each row is one strategy,
tested twice for cost. Each has a separate $1,000 account and $250 gross
entry exposure. One nominal R is $10. DD is maximum marked drawdown in USD.
Monthly dollars include idle days. Brackets give unadjusted 95% intervals
for the OOS monthly mean. They are not future trading ranges.

| Rule | IS n | IS R | IS $/mo | IS DD | OOS n | OOS R | OOS $/mo [95%] | OOS DD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| HYPE/ETH activity | 23 | +0.2122 | +8.21 | 33.93 | 43 | +0.1108 | +3.07 [-3.69, 11.79] | 41.16 |
| Sunday recovery | 43 | -0.2103 | -9.08 | 140.14 | 67 | +0.0233 | +1.01 [-8.02, 10.20] | 91.20 |
| Monday recovery | 43 | -0.0704 | -3.04 | 104.88 | 67 | -0.0350 | -1.51 [-8.75, 5.84] | 76.26 |
| ETH/BTC dislocation | 16 | +0.0057 | +0.09 | 32.09 | 20 | -0.0681 | -0.88 [-3.86, 2.00] | 28.45 |
| ETH/BTC breadth | 71 | -0.0503 | -3.59 | 47.58 | 110 | -0.0817 | -5.78 [-9.60, -1.29] | 114.57 |
| SOL/BTC breadth | 74 | -0.2394 | -17.79 | 184.74 | 109 | -0.0902 | -6.33 [-11.99, -0.51] | 118.57 |
| Asia session | 216 | -0.0753 | -16.34 | 171.67 | 339 | -0.1135 | -24.76 [-30.68, -19.04] | 393.51 |
| SOL/BTC dislocation | 18 | +0.1725 | +3.12 | 20.06 | 23 | -0.1202 | -1.78 [-4.33, 1.14] | 35.20 |
| US session | 216 | -0.1127 | -24.46 | 247.60 | 339 | -0.1253 | -27.33 [-40.17, -16.72] | 443.61 |
| Sell absorption | 27 | -0.0761 | -2.06 | 57.22 | 32 | -0.1329 | -2.74 [-7.41, 1.60] | 65.06 |

## Robustness

Entry year means are in R. The last two columns show the 5 bp sensitivity.
The corrected lower bound uses the 0.25th percentile. The deletion test
drops the block with the largest total R. It is a diagnostic only.

| Rule | 2025 OOS n / R | 2026 OOS n / R | Occupied blocks | Ex best R | Corrected low R | 5 bp IS R | 5 bp OOS R |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| HYPE/ETH activity | 20 / -0.1427 | 23 / +0.3313 | 13 | -0.0164 | -0.2092 | +0.2681 | +0.1662 |
| Sunday recovery | 25 / +0.0001 | 42 / +0.0372 | 17 | -0.0378 | -0.2749 | -0.1556 | +0.0898 |
| Monday recovery | 25 / -0.2654 | 42 / +0.1022 | 17 | -0.0811 | -0.2732 | -0.0233 | +0.0200 |
| ETH/BTC dislocation | 6 / -0.2121 | 14 / -0.0064 | 17 | -0.1225 | -0.3935 | +0.0614 | -0.0185 |
| ETH/BTC breadth | 44 / -0.0148 | 66 / -0.1263 | 17 | -0.1020 | -0.1605 | +0.0048 | -0.0266 |
| SOL/BTC breadth | 43 / -0.0176 | 66 / -0.1375 | 17 | -0.1107 | -0.2117 | -0.1842 | -0.0361 |
| Asia session | 127 / -0.1111 | 212 / -0.1149 | 17 | -0.1187 | -0.1529 | -0.0204 | -0.0587 |
| SOL/BTC dislocation | 9 / +0.0176 | 14 / -0.2088 | 16 | -0.1841 | -0.3384 | +0.2285 | -0.0173 |
| US session | 127 / -0.1753 | 212 / -0.0953 | 17 | -0.1355 | -0.2128 | -0.0579 | -0.0713 |
| Sell absorption | 10 / -0.2525 | 22 / -0.0785 | 14 | -0.1738 | -0.4348 | -0.0211 | -0.0781 |

## Why they failed

- HYPE/ETH had $93.41 gross less $9.71 fees, $34.53 slippage and $1.51
  funding. Net was $47.65. Four campaigns from 20 January to 16 February
  2026 contributed $54.05. The other 39 lost $6.40. The raw null tail
  was 0.212. A single HYPE rally can mimic fee demand. Equal dollars
  leave market beta. The signal never observed purchases.
- Sunday made $15.64 OOS after losing $90.41 IS. Monday lost in both.
  Both weekday sessions lost even before friction in the holdout.
- Breadth produced $23.50 and $17.29 gross for ETH and SOL respectively.
  Fees alone were $24.78 and $24.56. The signal used 128 to 169 other
  names per day IS and 165 to 187 OOS. The cache includes delistings but
  cannot establish a complete point-in-time universe.
- Both dislocations reversed sign and had fewer than 25 OOS campaigns.
  Sell absorption also fell short of 40 and lost before costs OOS.

## Evidence and limits

See the [frozen plan](ASTRA_ALPHA_PLAN_2026-12-12.md) and
[reproduction steps](../../scripts/analysis/calendar-alpha/README.md).
The earlier draft had saved results. Its six strategies reproduced all 24
trade-ledger hashes across both costs and partitions. Only the two breadth
rules, fee demand and sell absorption were new. Corrections cover all ten
at both costs. Prior desk searches are additional unknown selection risk.

IS ran from 1 September 2024 to 30 June 2025, starting 1 January 2025 for
HYPE. OOS ran from 8 July 2025 to 23 October 2026. No campaign crosses
partitions. We saved IS first and used the same code, plan and source hashes.
The independent Python audit matched counts and cash flows for all 40 cells.
The result files include yearly cohorts, blocks and friction components.

Base costs are 4.5 bp taker and 16 bp adverse per side. The latter is a
desk overshoot proxy. Both legs fill together. Rates are historical and
signed. Settlement marks use 4h opens. The risk exit observes closes and
can gap. Drawdowns can miss intrabar peaks. The additional extreme-price
stress combines lows and highs that may occur at different times. Only 17
OOS blocks exist, including the partial final block. Bootstrap tails based
on so few blocks are imprecise even with 20,000 draws.

## Data requests for a fresh test

No requests were sent. Times below are UTC. Use half-open intervals and
integer Unix milliseconds for API times. Store exchange and receipt times.
Never backfill an observation with a later snapshot.

1. Test actual Assistance Fund accumulation against the turnover proxy on
   new dates. Export the following from the desk archive before retention
   removes it. Balance changes include transfers. Reconcile them to spot
   purchases before calling the signal buy pressure. The next hypothesis
   is that confirmed net spot buying predicts HYPE/ETH returns beyond
   turnover alone. Freeze a comparison against matched high-turnover
   windows without fund buying before opening the new holdout.

   ```sql
   select captured_at, coin, af_hype_balance, open_interest, funding_hourly
   from market_snapshots
   where coin in ('BTC','ETH','SOL','HYPE')
     and captured_at >= '2026-10-24T00:00:00Z'
     and captured_at < '2027-12-13T00:00:00Z'
   order by captured_at, coin;
   ```

   From 13 December 2026 through 12 December 2027 capture every five
   minutes via POST https://api.hyperliquid.xyz/info with JSON bodies
   below. Retain HYPE total, symbol-indexed markPx and openInterest.
   For verified buy flow request the desk's fill archive for the same fund
   and dates with time, coin, side, px, sz, fee and trade ID. Deduplicate
   by trade ID. Exclude transfers. Record gaps and require a fresh split.
   For a rolling capture use this request every five minutes. Set A to
   the start of the prior five minutes in Unix ms. Overlap one minute
   on retries and reconcile capped responses against the archive.

   ```text
   {"type":"userFillsByTime","user":"0xfefefefefefefefefefefefefefefefefefefefe","startTime":A}
   ```

   ```json
   {"type":"spotClearinghouseState","user":"0xfefefefefefefefefefefefefefefefefefefefe"}
   ```
   ```json
   {"type":"metaAndAssetCtxs"}
   ```

2. For BTC, ETH, SOL and HYPE over the same forward year, POST each
   body below to that endpoint. Replace COIN with the symbol, A with
   each UTC day start and B with the next midnight minus 1 ms. Collect
   both histories daily. Retain full OHLCV, fundingRate and time.
   Capture both sides of the book at each 4h boundary and again five
   seconds later. Keep price, size, sequence if available and latency.
   Walk $125 per leg and record partial fills. Historical depth requires
   an archive. Current snapshots cannot reconstruct it.

   ```text
   {"type":"candleSnapshot","req":{"coin":"COIN","interval":"4h","startTime":A,"endTime":B}}
   {"type":"fundingHistory","coin":"COIN","startTime":A,"endTime":B}
   {"type":"l2Book","coin":"COIN"}
   ```

3. Before testing post-listing drift, obtain the historical contract
   manifest including delistings, symbol changes, first tradable time and
   final settlement. For each listing from 1 September 2024 through
   23 October 2026 request the same candle and funding bodies in daily
   slices from listing through day 37 or settlement. Require matching
   archived books and hourly marks. Use archived bars if capped. No
   funding coverage means no trade claim. For a liquidation study obtain
   exchange-wide forced fills over those dates with millisecond time,
   symbol, liquidated side, price, size and event ID, plus synchronised
   five-minute OI and marks. Candles alone cannot identify forced exits.
