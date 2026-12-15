# Astra round 3, 14 December 2026

**No candidate.** Astra (`gpt-6.3-astra`) froze eight new hypotheses in the
[plan](ASTRA_ALPHA_PLAN_2026-12-14_round3.md). The desk ran the three that
local data can test. All three lost money after costs. No flag, registration
or execution change follows.

Reproduce: `python3 -I scripts/analysis/astra-round3/vol_window.py` and
`python3 -I scripts/analysis/astra-round3/hip3.py`. Both read
`data/backups/hyperliquid-study/` only. One R is $10.

## Results

| Rule | Split | n | Mean R base | Mean R stress | Verdict |
|---|---|---:|---:|---:|---|
| Volatility-window expiry buying | IS | 14 | -0.424 | -0.474 | fail |
| Volatility-window expiry buying | OOS | 22 | -0.290 | -0.364 | fail |
| Leveraged ETF closing rebalance | IS only | 28 | -0.069 | -0.224 | fail |
| Weekend single-stock unwind | IS only | 6 | -0.672 | -0.869 | fail, thin |

- Volatility window: BTC, ETH, SOL and HYPE, plan split A, hourly funding
  included. The rule lost in both splits and in both halves of each split.
  The whole-block bootstrap null tail was 0.99.
- ETF rebalance: TSLA, NVDA, MSTR, AMD and PLTR, 5 May to 24 October 2026.
  The gross mean with no slippage was +0.045R, and it was negative without
  the best month. The final hour has no room for a 41 bp round trip.
- Weekend unwind: 18 `xyz` stocks. Three of six trades stopped. The gross
  mean was -0.573R. Six trades cannot prove a negative, but nothing argues
  for a collector.

## Limits

- The two HIP-3 screens use hourly bars and no funding. Funding over a
  one-hour hold is small. The HIP-3 fee was set to the native 4.5 bp, which
  is not higher than the real fee, so the real result is not better.
- The plan's fresh holdout for the HIP-3 rules starts in 2027. The desk does
  not start that collection, because the in-sample screens failed.

## Not run

Hypotheses 4 to 8 (Binance spot delisting, margin distress of watched
wallets, token distributions, options expiry hedges, HLP redemptions) need
new collectors and at least a year of forward data. None is built.

## Astra's other calls

- Keep the listing short live at $30. Keep the htf-trend live drafter off
  until the cluster-robust graduation bar passes and the pre-print close
  difference between paper and live is reconciled.
- Its estimate of the chance of $10,000 within three years on the current
  book is about 1% (range below 0.1% to 5%).
