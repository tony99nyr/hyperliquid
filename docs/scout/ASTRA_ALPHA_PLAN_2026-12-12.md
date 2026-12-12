# Astra offline study, 12 December 2026

This replaces an uncommitted plan. Its ignored IS and OOS files already
existed. Its README disclosed failure. Treat the first six rules as
replications. Freeze four new tests here before measuring their returns.
The holdout is chronological. The desk has used these dates before.
Never tune on either partition. No trading, credentials or network.

## What the data can support

Under /home/tony/gitrepos/hyperliquid/data/backups/ the study folders are
in hyperliquid-study unless stated otherwise.

- htf-replay has daily bars for 234 names including 56 marked delisted.
  Funding spans were chosen around old trend trades. None of the 234 has
  all first seven full days of funding in those chunks. Use only daily
  closes and first funding times for breadth. No trading the tail.
- htf-entry-delay has raw 4h OHLCV for BTC, ETH and SOL from August 2024
  and HYPE from December. spot-perp-carry supplies continuous hourly funding
  for the test dates. Ignore partial bars and all pre-listing history.
- catalyst-classes holds short HL close series and Binance archives.
  hip3 has candles but no matching funding. dvol-straddle-filter and
  regime-split-expectancy are narrow event and position extracts.
- Only 22 of 1,844 oi-direction-filter and 12 of 922 cross-venue-funding
  proxy files have rows. No continuous OI, liquidation tape or funding
  premium panel. The separate funding-reversion-study has daily majors
  and rates. wallet-rating is a snapshot. No point-in-time leader test.

The August playbook and execution guard supersede the old reversion
summary. Exclude that range fade, single-name trend signals, simple winner
ranks, funding fades, carry, leader copying, compression and event retests.
Leave every registered lane unchanged.

## Rules fixed before replay

All times UTC. Evaluate each rule separately. One campaign means two
simultaneous legs. Ignore signals during a hold. A new decision may be
made at an exit. Price and volume signals wait one full 4h bar after
the signal close. Scheduled entries need no observation.

1. Replicate ETH/BTC and SOL/BTC relative value. At midnight take the log
   close ratio against its prior 20 daily observations. Use sample standard
   deviation. At absolute z of at least 2 sell the expensive leg and buy
   the cheap one for 72h. Start armed. Require absolute z below 1 to rearm.
   Temporary dislocations could unwind across correlated contracts.
2. Replicate weekend inventory recovery. Buy BTC and ETH on Sunday or
   Monday at 00 and exit Tuesday at 00 as weekday liquidity returns.
3. Replicate regional demand. Buy BTC and ETH on weekdays for 8h from
   12 or 00. Fixed clocks include a control and ignore daylight saving.
4. Test broad rotation into or out of risky assets. A sustained shift in
   appetite across small names could reach liquid alt perps with a lag.
   At midnight measure the share of names beating BTC over seven days.
   Exclude BTC, ETH, SOL and HYPE. Include all other names with eight
   contiguous closes starting after first funding. Require 50 votes.
   At 60% or more buy ETH and sell BTC. At 40% or less reverse. Hold 72h.
   Repeat with SOL in place of ETH. No leg is selected by its own return.
5. Test fee demand. Greater activity could increase fee-funded buying
   relative to ETH. At midnight sum BTC, ETH and SOL volume times close
   across the last six 4h bars. Compare to the median of the prior 20
   complete days. At 1.5 times or more buy HYPE and sell ETH for 48h.
   No HYPE data enters the signal. Turnover proxies activity only.
6. Test sell pressure absorption. Synchronous high turnover with a strong
   recovery from the low could mark exhausted sellers. On the same 4h
   bar require both BTC and ETH to trade at least twice the median base
   volume of their prior 42 bars, fall at least 1% from open to low and
   close in the upper half of the range. Buy both for 24h. This does
   not identify liquidations or assume a range regime.

## Split, execution and risk

- IS [2024-09-01, 2025-07-01). Start the HYPE trade test on 2025-01-01
  after listing. OOS [2025-07-08, 2026-10-24). Reset flat after a seven
  day embargo. Warm indicators on prior observations. Require a signal
  in the partition and a scheduled exit strictly before its end. Save IS
  before OOS. Report every variant. No optimisation or added candidates.
- Each separate $1,000 account buys or sells $125 per leg at slipped
  prices. No compounding. One nominal R is $10. At a 4h close with
  combined price P&L from fills at or below -$10 exit at the next open.
  No target. Risk can exceed 1R. Measure peak to trough equity in dollars
  on entry, 4h closes and exit after estimated closing costs. Also stress
  both adverse extremes together against prior observed peaks.
- Taker fees 4.5 bp per side plus 16 bp adverse per side on both legs.
  This extends the desk's trigger overshoot to all fills. Also report
  5 bp slippage as sensitivity only. Use actual signed hourly rates on
  quantity times the latest 4h open as a mark proxy. Group settlement
  jitter by UTC hour. Exclude entry hour and include exit hour. Reject
  missing settlements, conflicting rates and gaps in execution history.
- Report by entry year. Monthly dollars use elapsed days divided by
  30.4375 including idle time. No combined portfolio claim.

## Decision

Ten strategies at two costs give 20 looks. Use Bonferroni across all
20, including replications. IS is a screen only. Use 20,000 seeded
draws (20261212) of whole 28-day entry blocks including idle and final
partial blocks. Keep both legs together. Resample counts for mean R and
days for monthly dollars. Report a centred one-sided null tail, adjusted
tail, percentile lower bound at 0.05/20 and ordinary 95% intervals.
These are approximate with few blocks and unknown prior search debt.

A paper candidate needs positive base IS, base OOS mean at least +0.10R,
40 OOS campaigns, 12 occupied OOS blocks, positive corrected lower bound,
adjusted tail at most 0.05, positive mean without the best total block
and positive OOS means in both 2025 and 2026. Cheap fills cannot rescue
a failure. This is a research screen only. A pass requires a separate
paper registration and default-off guard.
