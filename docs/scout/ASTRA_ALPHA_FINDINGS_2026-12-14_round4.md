# Astra round 4, 14 December 2026

**No candidate.** Round 4 asked a different question: which outside
information, catalysts and cross-market relations could give alpha. Astra
(`gpt-6.3-astra`) froze five tests on free public history in the
[plan](ASTRA_ALPHA_PLAN_2026-12-14_round4.md). The desk fetched the data and
ran four. All four failed. No flag, registration or execution change follows.

Reproduce: `python3 -I scripts/analysis/astra-round4/run.py` (tests B, C, D)
and `python3 -I scripts/analysis/astra-round4/upbit.py` (test A). The fetched
inputs are in `data/backups/hyperliquid-study/astra-round4/` (not in git).
One R is $10. IS is 1 September 2024 to 1 July 2025. OOS is 8 July 2025 to
24 October 2026.

## Results (mean net R, base costs / stress costs)

| Test | IS n | IS R | OOS n | OOS R | Verdict |
|---|---:|---:|---:|---:|---|
| A Long after first Upbit KRW day | 10 | +0.02 / -0.08 | 25 | -0.33 / -0.41 | fail |
| B Follow 3-day ETF flow, BTC | 31 | -0.28 / -0.36 | 36 | +0.01 / -0.09 | fail |
| C Short BTC after high dealer share | 9 | -0.54 / -0.61 | 18 | +0.05 / -0.09 | fail |
| D Follow Coinbase-led move, BTC | 28 | -0.08 / -0.17 | 40 | -0.29 / -0.38 | fail |

- A: 39 KRW openings of Hyperliquid perps that were 90 or more days old.
  The control (same coin, 28 days earlier) did better than the signal. A
  short after the first KRW day was also checked as a description only: it
  lost in IS and made +0.15R in OOS at 48 hours, and nothing at six days.
- B: the flow itself persists. After a signal, the next three days of flow
  had the same sign 79% of the time. The BTC price did not follow. The
  market absorbs a known flow.
- C: the low-dealer-share control had the same result as the signal.
- D: the middle-participation control did better than the signal in OOS.

## Not run

Test E (Strategy financing filings) needs manual reading of each filing.
The desk did not run it.

## Limits

- The bootstrap used 20,000 draws, not the 100,000 of the plan. No test
  came near the bar, so the count does not change a verdict.
- Test B uses the Farside table as it reads today. Revised history can
  differ from what was public on the day.
- Test A cannot see KRW markets that Upbit later removed.

## Astra's main advice

- Stop unrestricted rule discovery after this round, unless new
  information arrives.
- Put the operator's attention on a small book of researched catalysts
  (at most five dossiers), traded through the tail-lane contract, and
  measure selection, execution and management separately in the decision
  ledger.
- Internal faults it named: `leader_positions.updated_at` mixes the age of
  a position with the age of the last change, and `leader_actions` keeps
  only seven days, so the wallet feed is not a usable history.
