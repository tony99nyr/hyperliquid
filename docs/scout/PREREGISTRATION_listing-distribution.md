# Pre-registration for listing-distribution

Registered 12 December 2026. First eligible funding hour 13 December
2026 at 00:00 UTC. Start at zero. No historical close counts. The
[screen](ASTRA_ALPHA_FINDINGS_2026-12-12_round2.md) qualified for paper
only. Selling by early holders might persist once opening demand fades.
The historical data do not identify sellers.

## Frozen trade

1. Observe every new native perp in the local manifest. First funding
   hour is the proxy. Round down to the hour. Anchor at the next strictly
   later UTC 4h boundary. Schedule one short at anchor + 24h. Draft in
   the preceding four hours. Never backfill. The first eligible observation
   per symbol wins. Do not select on eventual delisting.
2. Independent $1,000 paper account. Fixed $250 notional at the slipped
   open. No compounding. Maximum three open at once. Reserve capacity on
   draft, in entry order then alphabetically. A scheduled exit at entry
   frees capacity. Assume no other early exit until observed. Log misses
   and cap refusals. No resubmission.
3. Stop at 1.12 times the execution price. One R is $30. Cover at the
   first touched stop or worse opening gap. Otherwise cover at anchor +
   168h. No target or discretion. Use completed 4h highs. The opening
   print alone can establish a gap or a scheduled fill.
4. Fee 4.5 bp on both executed notionals. Adverse slippage 25 bp on
   both sides. Score the same drafts again at 75 bp per side with their
   own stops. Include all signed hourly funding after entry through exit
   on fixed quantity times the opening price of the preceding 4h interval.
   Within a stop bar charge all adverse settlements and forgo credits.
   A gap exit pays no extra hours. Stops can lose more than 1R.
5. A missing bar, zero-volume bar or missing required rate blocks scoring
   and new decisions until supplied. Preserve the record for review if
   coverage cannot be recovered. Never drop the position. An unresolved
   delisting blocks a pass. Flag modelling error if archived books show
   the frozen prices were unavailable.

## Decision

Use [lane bars v1.2.0](../../data/scout/lane-bars-v1.2.0.json). Score
closed tickets in base exit order. Batch equal timestamps. Preserve a
kill even if a later win recovers the loss.

- Kill on cumulative base net below zero from 15 closes onwards, or
  from day 365 with at least six closes. Finish pending tickets only.
- Stop issuing drafts at 30 accepted or 730 days from start, whichever
  comes first. Settle existing drafts. Below 30 closes at expiry is
  insufficient unless already killed. No automatic extension.
- At 30 closes require mean base net at least +0.20R and positive total
  harsh net. Remove the highest total R in any 28-day window starting
  at an entry. Require the remaining mean times 0.7 to reach +0.20R
  too. An empty remainder fails. Kill on failure. A pass means review
  only. No live promotion.

## Local operation

The independent scout drafter defaults off. It has no executor or service
client. Provide a fresh local folder in the format written by
`scripts/analysis/listing-drift/fetch.ts`. Include the whole manifest
and refresh `bars4h-COIN.json` and `funding-COIN.json` for outstanding
drafts. Preserve bar `timestamp`, OHLCV, rate `time`, `fundingHourly`
and file `savedAt` in Unix ms where applicable. Replace stale cached
extracts with new exports. The original one-off fetch caches files and
does not keep them current. The folder stays outside git.

Run after each four-hour boundary, once the latest complete bars and
settlements have arrived, with one writer. This example reads local
files only. It does not schedule a job.

```sh
SCOUT_LISTING_DRAFTS=true pnpm scout:listing-drafts /absolute/path/to/listing-drift
```

Live mode throws. A manifest older than four hours fails. Results and
changes print as JSON. Keep the numbered snapshots under the working
tree's ignored `data/backups/hyperliquid-study/listing-distribution/`.
Each change writes a new file. Repeated scans do not create new trades.
Protect this folder and continue scanning through final settlement.
This journal is separate from the main scout scorecard. No deployment,
automatic capture or wallet access is part of this registration.

## Known differences between the replay and the forward drafter

The cross-review of 12 December 2026 found two places where the historical replay is
looser than the frozen forward rule. The frozen rule and the drafter are right. The
replay stays as it ran, so that its result hashes still reproduce.

- Capacity. The replay checks the three-position cap at entry. The drafter reserves the
  slot four hours earlier, at draft time. The replay can admit a ticket that the drafter
  refuses. A separate replay by the desk with no cap at all (94 listings, mean +6.7% net
  a trade) gives the same sign and size, so the cap does not make the result.
- Zero-volume bars. The replay scores a bar with zero volume. The drafter blocks on it.
  The cached data holds no zero-volume bar in any distribution window (0 of 3,478).

Forward evidence comes only from the drafter journal. Do not add replay trades to it.

## Live test (12 December 2026)

The operator chose to forward-test the rule live at small size and not to wait for this
paper count. The live terms and bars are in
[PREREGISTRATION_listing-short-live.md](PREREGISTRATION_listing-short-live.md). This paper
registration stays as written. Its drafter stays off and has no scheduler.
