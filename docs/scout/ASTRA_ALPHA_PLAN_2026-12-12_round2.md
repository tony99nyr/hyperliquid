# Astra round 2, offline plan

Frozen after reading coverage, field definitions, IS feature scales and
the two BTC spread samples. No forward returns computed. Round 1 and other
desk studies used overlapping dates. This holdout is internal to this round.
All dates UTC, ends exclusive. Save IS before OOS. Match input, plan and
source hashes. Report all rules. No tuning, orders or network.

## Listing supply

Use first funding floored to an hour as the listing proxy. Anchor day 0
at the next strictly later 4h open. Use all contracts including delistings.
IS listings from 2024-09-01 to 2025-04-01, OOS from 2025-04-08 to 2026-12-12.
Require the scheduled exit within the partition. No signal uses later status.
Four alternatives, one trade per name per alternative.

- Early demand may exhaust quickly. Short from day 0 to 1.
- Initial holders may sell into liquidity. Short from day 1 to 7.
- Supply pressure may persist. Short from day 7 to 28.
- Inventory shocks may unwind in either direction. Fade the first day's
  open-to-open return. Decide at day 1, enter one 4h bar later, exit day 7.
  Skip an exact zero.

One $1,000 account per rule. No compounding. Up to three $250 tickets,
first come, alphabetical tie. Hard stop 12% from executable entry ($30 R).
Use 4h high/low, adverse open on a gap, charge the full touched bar's
adverse funding and discard favourable funding in that bar. Time exits
at open. Historical signed hourly rates on quantity times the 4h open.
Exclude entry hour, include exit hour. Fail on missing coverage.
Fees 4.5 bp per side throughout. Listing slippage per fill 50 bp base,
150 harsh on the first day, 25 and 75 thereafter. No books to validate it.

## Snapshot panel

IS 2026-06-26 to 2026-10-01. OOS 2026-10-04 to 2026-12-12.
Use prior data for features. Round to nearest five minutes within two
minutes, first capture wins. Use synchronised rows for pairs. A decision
requires its own inputs. Enter at the next slot only. Time exit at first
available slot at or after horizon from entry. One open campaign per rule,
$250 gross split equally, alphabetical ties. Skip decisions already held
or with a scheduled exit outside the sample. Stop on sampled combined
gross loss of $10 (one R), exit next observation. Mark and settle even
across gaps. Slippage 2 bp base or 6 harsh each side on top of fees.
Use mark proxies. Use historical settlements when available. Else use last
observed hourly quote strictly before the hour on the last mark. If over
20 minutes stale charge at least 1 bp adverse per hour and count it.
Use actual timestamps for hour crossings. No carry assumed from the future.

- Assistance Fund (2). At midnight buy HYPE outright or against ETH for
  48h if the past day's balance gain is at least 1.5 times the median of
  the preceding seven valid days in the past 14. Use first available
  balance within 15 minutes from midnight, decide once known. Require
  positive median, reject declines, single increments over 5,000 HYPE
  and gaps over 30 minutes. A balance increase need not be a purchase.
  Compare the spread within the round 1 high-turnover stratum to the
  same trade after high turnover without high accumulation. Descriptive
  controls only, same fill timing. Require complete turnover through
  14 November, using BTC/ETH/SOL 4h volume times close, prior 20-day
  median and 1.5 threshold. No stand-alone retest of the old signal.
- Forced exits (2). At each slot, if OI fell at least 2% and absolute
  price move reached 1% in one hour, fade for 4h (exhaustion) or follow
  for 4h (more exits). These are proxies.
- Trapped inventory (1). If OI rose at least 3% over 4h and absolute
  return is at most 0.4%, fade the sign of premium for 24h. Skip zero.
- Premium shock (1). Fade a premium dislocation of at least 3 sample
  standard deviations from its own previous 168 hourly readings for
  4h. This tests immediate basis pressure, not funding direction.
- Leader crowding (3). Fade aggregate weighted net at absolute z of 2
  against the same hourly history for 5m, 4h or 48h. No wallet copying.
- Leader retreat (3). With two-hour de-risk share at least 0.8 and net
  magnitude down by at least half over 2h from at least 0.5, trade
  against the prior net for 5m, 4h or 48h. Exits may predict further
  pressure. For both z scores require 140 observations and positive SD.
- Tape and book (1). Trade in the common direction for 30 minutes
  if absolute point flow and imbalance both reach 0.5. No null votes.

## Inference and decision

17 rules plus two descriptive controls at two costs. Bonferroni 38 looks.
Separate IS and OOS. Resample whole calendar entry blocks including idle
and partial blocks (28 days listings, 7 snapshots), 30,000 draws seeded
20261212. Use a centred one-sided null tail and lower percentile 0.05/38.
Report monthly USD over elapsed days / 30.4375, marked peak-to-trough DD
and entry cohorts. Blocks are few and dependence may extend across them.

Paper shortlist requires positive IS and OOS at both costs, OOS base
mean at least +0.10R, 15 trades each split, six occupied OOS blocks,
positive base after removing the best total block in each split, positive
base in each OOS half by calendar time, and raw OOS tail at most 0.10.
A shortlist pass buys a fresh forward test only. A stronger historical
pass also needs 30 OOS trades, adjusted tail at most 0.05 and positive
corrected OOS lower bound. Controls never qualify. No override.
