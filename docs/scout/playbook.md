# Scout Playbook — curated trading heuristics

The scout reads this file at the start of **every** cycle and applies its rules.
The `scout-review` skill curates it from the resolved-hypothesis track record —
add a rule when the data supports it, remove one when it stops paying. Keep it
short and concrete; this is operating memory, not a journal.

> Seeded from this project's hard-won lessons (the rejected capital lanes + the
> rubric's documented chop-bleed weakness). Treat these as priors to be
> confirmed or overturned by the paper track record.

## Stand down by default

- **Chop is a trap.** A tight multi-hour range + low ATR percentile is the
  chop-bleed regime that bled the rubric in backtests (~30 stop-out cycles in the
  April 2026 range). A 0.5% intraday flush inside a range is NOT a setup — skip it.
- **No confluence, no trade.** Want regime + leaders + (carry OR micro) pointing
  the same way. A lone signal is noise.
- **Thin edge loses to fees.** ~9bps round-trip taker. If the realistic move to
  target isn't several × that after funding, pass.

## Funding is a real cost, not a footnote

- A position pays/earns funding every hour it's held. **Don't short into negative
  funding** (shorts pay) without a strong directional thesis — the carry bleeds you.
- A large negative funding rate is a *carry* reason to be biased long (you get
  paid to hold), but never the sole reason — direction still has to be right.

## Sizing + risk

- Size by risk (`--risk` + `--stop-frac`), never raw notional.
- One thesis per position; write it down honestly. If the thesis breaks, exit —
  don't rationalize a round-trip.
- Manage open positions BEFORE hunting new ones (risk before opportunity).

## Reading the advisory context (snapshot `tape` / `leaders` / `percentiles` / `afHypePerDay`)

These are CONTEXT, not signals — none of them alone justifies a trade (the roadmap rule:
signals graduate into gates only after a backtest). How to read them honestly:

- `tape.takerFlow` (−1..+1, notional-weighted aggressor skew) is a POINT sample of the
  last-trades window — `null` means NOT MEASURED, never "0/neutral". Flow opposing price
  (heavy selling into a flat/rising mark) = absorption; note which side is absorbing.
- `tape.bookImbalance` (+ = bid-heavy near mid) goes stale FAST on breakdown days — if a
  thesis leans on the book, re-check it at decision time, not scan time.
- `leaders`: DECOMPOSE before trusting (the 0x418aa6 martingale lesson). `topWalletUsd`
  vs the total tells you one-whale vs consensus; 2 wallets is not a crowd. Whales holding
  a green position is weak signal (holding-when-green is free).
- `percentiles`: funding/OI framed against the coin's OWN recorded series. `null` = the
  series is too thin — say so, don't guess. An OI percentile >90th with price divergence
  is squeeze fuel worth flagging in the thesis; mid-percentile readings mean NOTHING.
- `afHypePerDay` (HYPE only): procyclical fee-funded buyback — context for HYPE carry
  theses, NEVER a floor argument.

## Lane: leader-follow (opened 2026-07-13 — paper, expectancy-gated like every lane)

> **KILLED (2026-09-03).** `leader-follow` is on `KILLED_LANES`; the executor refuses it.
> Do not open on a `leader-action` trigger. The rules below are kept as history.

Wakes: `leader-action` triggers (a RATED whale opened / flipped / added ≥ $1M notional;
reduces/closes never wake). Rules of engagement:

- **Follow conviction, not existence.** An open/flip by a whale with a clean grade is a
  candidate; an add-to-loser is a martingale tell (check `leaders` context: is the add
  above or below their avg entry?). The 0x418aa6 lesson applies IN this lane most of all.
- **Never mirror size or leverage.** Scout floor risk only (`--risk` per the sizing rules),
  `--lane leader-follow` on every entry so the scorecard isolates the lane.
- **The whale's stop is not visible — you still need your own.** Stop-frac per ATR rules;
  no "they're still in it" as a reason to hold a broken thesis.
- **Exit triggers**: the leader closing/flipping the position kills the thesis (check the
  feed before every manage cycle); so does your own stop/health, whichever first.
- **Tag hypotheses with the leader address** so the weekly review can attribute per-wallet
  hit rates — the lane's kill/keep verdict may end up per-LEADER, not per-lane.
- Pre-registered bar: same as every lane (COLLECT until n≥10 closed; kill at ≤−0.05R).

## Lane: steward (opened 2026-07-14 — PROPOSE-ONLY, no ledger)

The scout reads the LIVE book (snapshot `liveBook`, read-only) and may emit
`{action:'propose', ...}` — a Discord page + log, never an execution. Ground rules:
- Propose LADDER language: a specific rung change (stop_move to X, bank N% at Y,
  disarm across the Wed 12:30-16:00 binary window, re-arm the OCO sibling), with the
  2-3 numbers that justify it. See docs/LADDER_BUILDER_GUIDE.md.
- Momentum/stall/tape claims must cite the snapshot fields (tape/percentiles/leaders).
- Never propose loosening a stop, adding to a loser, or removing protection.
- Rate-limit yourself: repeat a proposal only if the evidence STRENGTHENED.

## Lane: trend-follow (pre-registered 2026-07-28 — paper; verifies the trend-alert edge)

The paper twin of the trend-alert. When the REGIME section flags a coin as a
CONFIDENT TREND (regime bullish/bearish, conf ≥ 55%):
- ENTER WITH the trend (bullish → long, bearish → short), ONE position per coin,
  only if you hold none on it. Risk floor, `--stop-frac 0.04`,
  `--lane trend-follow --setup-type trend-follow`. Thesis = "confident 4h <regime>
  trend, riding it".
- EXIT (MECHANICAL — not a judgment call): CLOSE the FULL position the cycle the
  coin's 4h regime is NO LONGER a confident trend in your direction (→ neutral or
  flips), OR the 4% stop. No target, no trail. See PREREGISTRATION_trend-follow.md.
- Empty when the tape is ranging (the reversion lane's mirror) — that's correct.

## Lane: rubric-crossing (pre-registered 2026-07-28 — paper; RETIRES 'directional')

> **KILLED (2026-12-14).** The pre-registered bar fired: net below zero past 21 days with
> 3 or more closed (4 closed, 0% win, −0.62R). `breakdown-short` and `reclaim-long` are on
> `KILLED_LANES`; the executor refuses them. The text below is history.

Mechanizes the desk-review breakdown-short / reclaim-long shapes. When the RUBRIC
section shows a side at GO:
- SHORT-GO → short, `--lane breakdown-short`; LONG-GO → long, `--lane reclaim-long`.
  `--setup-type rubric-crossing`, ONE position per coin×side, only if none open on
  it. Risk floor, `--stop-frac 0.025`. Thesis = "rubric <coin> <side> crossed GO
  (opp=X)".
- EXIT (MECHANICAL): CLOSE when that side drops OUT of GO (→ WATCH/NO-EDGE) OR the
  2.5% stop. See PREREGISTRATION_rubric-crossing.md.
- **`directional` is RETIRED** (0/6, unfalsifiable): take NO untagged directional
  bet. A rubric-driven entry is ONLY one of these two tagged crossings; otherwise
  STAND DOWN.

## Learned rules (curated by scout-review — append below)

### reversion-extreme (PRE-REGISTERED FORWARD TEST — Jul-20, not yet proven)
A day of honest backtesting found MOMENTUM/BREAKOUT has negative expectancy on
15m majors, but fading a STATISTICALLY EXTREME stretch in a RANGE regime edged
positive. This lane forward-tests it. When the REVERSION SCAN section lists a
candidate (|z| ≥ 2.5 stretch, efficiency ratio ≤ 0.35 = range), it is a valid
paper entry to FADE it: open the given side, risk small (floor), stop at the
listed level, thesis = "extreme <coin> stretch (z=X) in a range regime, fading
to the mean". TAG IT: lane 'reversion', setupType 'reversion-extreme', regime
'range'. Do NOT fade a stretch the scan did NOT list (a trend-regime stretch is
skipped by design — fading a trend loses). One reversion position per coin.
Empty scan in a trending tape = correct, take nothing. See
PREREGISTRATION_reversion-extreme.md for the kill/graduate bar.

**EXIT — pre-registered 2026-07-23 (NON-DISCRETIONARY rule; model-executed).** The
registered reversion exit is a FIXED TARGET take-profit at the scan's `target` (the
50%-retrace of the stretch), NOT a trail and NOT "hold for more". Pass `--target
<targetPx>` (the scan's exact `target`, no other level) on the open so it persists
(positions.target_px, migration 0042). When the snapshot's position shows
`atTarget: true` (mark reached/crossed the target) OR a `position-at-target` trigger
fires, you MUST close the FULL position that cycle — `scout:trade --exit`. This is
not a judgment call. NOTE the honest limit: nothing auto-fires the close — it is a
deterministic SIGNAL (the atTarget flag + act trigger) plus this hard rule, but the
close still executes through YOUR `scout:trade --exit` call, so compliance is on the
model. (A scout-side auto-close mirroring risk-exit is the future hardening if
compliance slips.) Rationale: taking the registered target is the strategy being
measured; holding a winner past target turns the forward test into "fade and hold
until something breaks", making planned-R vs realized-R meaningless. The stop stays
the pre-registered invalidation level — no break-even move, no trail (those are
SEPARATE strategies to pre-register + A/B only IF the lane graduates).
Why the rule exists: the first SOL reversion short (07-22) blew ~4× past its target
and sat open ~24h because no target-close rule existed — a +4R paper windfall, but
zero clean measurement of the registered exit. That hypothesis has been marked
`excluded=true` (transitional — the rule wasn't live at its target-hit), so its
fat-tail R never enters the sample in EITHER direction; every close after 07-23
follows this rule and counts.


<!-- scout-review appends/edits dated, evidence-backed rules here, e.g.:
- 2026-07-01: negative-funding shorts into a flush lost 4/5 (avg -$X). Require
  confirmed 8h+1d bearish regime before shorting against funding. -->

### 2026-07-28 review — reversion-extreme is FAILING (n=12, −0.55R); account KILL
Scorecard: account NET **−$32.58** over 19 trades / 35d (13% win) → deterministic **KILL**.
The one active edge, reversion-extreme: **−0.55R expectancy over 12 closed (2 wins), net
−$5.7** — below breakeven, far below the +0.15R graduation bar.
- **Failure mode (evidence):** fades of dislocations that **keep trending** drive the losses —
  BTC z=3.94 (−1.07R), SOL/BTC down-fades z=−3.16/−3.04/−2.58 that extended (−0.5..−0.6R each),
  BTC z=2.74 tagged regime=bullish/50% (−1.76R). The ER≤0.35 + 4h-regime range gate is admitting
  **fast directional legs**, not just range dislocations. The 2 wins were tiny (+0.38R, +0.03R)
  while losers ran full stops — the asymmetry of a negative edge.
- **Discipline (do NOT p-hack):** the pre-registered decision point is **n=15 (≈3 trades away)**
  or 21 days — NOT yet reached, so the frozen rule stays frozen: no loosening, no tightening, no
  new gate mid-test (that resets the clock). Let it reach n=15 → KILL (near-certain) or the rare
  reprieve. Any redesign (e.g. a fresh-move / short-TF-trend-alignment filter) is a **NEW
  pre-registration**, not an edit to this one.
- **Separation:** the operator-facing Discord-alert / ladder-draft lane is NOT this frozen
  paper ledger — its filtering (e.g. don't draft a fade against an aligned short-TF trend) may
  be tightened freely without touching the forward test.

### 2026-07-31 review — worse (NET −$105); trend-follow bleeding; the "both lanes lose" tell
Account NET **−$105.38** over 23 trades / 39d (10% win) → **KILL**, and the paper breaker is in a
**drawdown HALT** (−18% from peak). Down ~$73 in 3 days — the driver is the NEW **trend-follow**
lane: **−$69.30 over 4 trades, 0% win, −0.37R.** It entered 4 confident-4h trends and all
**reversed and stopped out** (~full 4% stop each) — trend-following whipsawed by a choppy tape.
- **THE TELL (the real finding):** the FADE lane (reversion, −0.55R) and the FOLLOW lane
  (trend-follow, −0.37R) are losing **simultaneously**. That's the paradox that resolves to one
  answer: at the scout's **15m-entry / 4h-regime timescale**, BTC/majors are **choppy noise** —
  neither clean persistence (trend) nor clean mean-reversion (fade) survives the ~9bps round-trip.
  Strong evidence there is **no mechanical edge at this timescale/instrument** for this account —
  which is exactly what the falsification engine exists to surface.
- **Discipline:** both reversion (n=12) and trend-follow (n=4) are BELOW their n=15 pre-registered
  kill points — let them run to n=15 (the paper bleed IS the honest cost of the test; don't kill
  early or p-hack). Near-certain KILL for both at n=15. `directional` (0/6, no frozen rule) should
  be **retired** now. Only the passive benchmarks (carry +$3, vault +$0.3) are non-negative.
- **Implication:** if both graduate to KILL, the honest next step is NOT another 15m mechanical
  lane — it's a different timescale (HTF/daily) or a structural/behavioral edge, pre-registered fresh.

### 2026-08-06 review — reversion KILL bar FIRED (clean); scout dormant 6 days; HTF pre-registered
Account NET **−$113.52** over 23 trades / **44.2 days** (10% win) → **KILL**; monthly run-rate
−$77/mo. Zero new trades since the 07-31 review (still 23 total / reversion 12 / trend-follow 4) —
the neutral chop of early August surfaced no candidates (and the operator-facing reversion
alert lane was muted 08-01, [[reversion-alert-muted]]). Verify the scout daemon is alive, not
just quiet ([[scout-repair-jul-2026]] — the consumer has died silently before).
- **reversion-extreme → KILL (pre-registered, NOT early).** The frozen bar is "net < 0 past **21
  days** with ≥3 closed." We are at **44 days, n=12, −0.55R, net −$14** → the TIME criterion has
  fired cleanly. This is the pre-registered decision point arriving, not a p-hack. **Retire the
  lane.** Any redesign (fresh-move filter, short-TF-alignment gate) is a NEW pre-registration.
- **directional → RETIRE.** 0/6, no frozen rule — flagged for retirement 07-31, do it now.
- **trend-follow → HOLD THE FROZEN BAR (do not KILL early).** n=4, ~9 days since it registered —
  BELOW both its criteria (n≥15 OR 21 days). It is the worst bleeder (−$72.59, 0/4, −0.37R) and
  near-certain to KILL at its ≈Aug-18 time bar, but killing at n=4 is exactly the loss-driven
  premature judgment the pre-reg guards against (trend-follow is DESIGNED low-win + lumpy). Let
  the frozen bar arrive; it is dormant meanwhile, so this costs nothing.
- **leader-follow / vault:HLP / carry → CONTINUE** as controls only (n=1 and two passive
  benchmarks; not edges under test).
- **THE PIVOT (the actual forward work):** the only test worth BUILDING now is the pre-registered
  **`htf-trend`** daily Donchian-breakout lane (c710516, [[PREREGISTRATION_htf-trend]]) — a
  different timescale + mechanism, the honest response to the confirmed "no mechanical edge at
  15m/4h" finding. It needs its signal-surfacing built into the scout cycle before it trades;
  that build — not another 15m lane — is where effort goes next.

### 2026-08-13 review — trend-follow churned 42 trades PAST its fired kill bar (process failure)
Account NET **−$174.98** over 68 trades / 52.3 days (8% win) → **KILL**; run-rate −$100/mo.
- **What happened:** when the daemon was revived (08-07), the cycle's REGIME section still
  carried an ACTIVE "enter trend-follow" directive — so the scout churned **42 more trend-follow
  trades in ~6 days** (mostly HYPE 4h flip-flops, −$38 incremental; lane totals n=46, 4% win,
  −$141.39, −0.10R), sailing far past the n=15 kill bar with no review in between. The bar had
  effectively FIRED at n=15; everything after was untracked bleed. **trend-follow is now KILLED**
  (this was already near-certain on 08-06; it is now decisive and overdue).
- **The process rules this adds (both applied in scripts/scout-cycle.ts, 08-13):**
  1. **A killed/held lane's entry directive must be REMOVED from the cycle the moment its status
     changes** — the model trades what the snapshot invites; playbook prose alone does not stop
     it. REGIME + REVERSION sections are now CONTEXT-ONLY (no entry language).
  2. **Kill bars need enforcement between reviews:** a lane at/past its pre-registered n with
     negative expectancy must stop being tradeable without waiting for the next human review.
     (Deterministic bar-check in the cycle = future hardening if this recurs.)
- **Open position:** one BTC short (lane trend-follow) opened 08-13 — the cycle now instructs
  closing any open killed-lane position; verify it's flat by next review.
- **htf-trend: 0 trades** — correct, not broken: no major has closed a daily bar through its
  20-day channel in this chop. The lane is live and waiting; its clock starts on the first breakout.
- **Active roster after this review:** htf-trend (the ONE live experiment) + rubric-crossing
  (n≈0, within bar) + passive controls (vault, carry). Killed: directional, reversion,
  trend-follow. Queued: [[PREREGISTRATION_compression-straddle]] (after htf-trend resolves).

### 2026-08-29 review — htf-trend's first real read: +9.7R unrealized; the steward scores NET-NEGATIVE
Account NET **−$180.53** / 83 trades / 67.4d → deterministic **KILL**, but the number is
legacy graveyard (killed lanes −$168 of it). The LIVE experiment set reads differently:
- **htf-trend — the first genuinely promising interim signal this desk has produced.** Four
  entries (Aug 19-20, the treasury-rally breakouts), ZERO closed, aggregate **+9.7R
  unrealized** (ETH +1.38R, HYPE +1.77R, BTC +2.60R, SOL +3.92R) after riding through the
  Warsh −3% dump without any stop/channel exit. This is the fat-right-tail shape the
  pre-reg predicted. DISCIPLINE: unrealized R is NOT the ledger — the lane's R exists only
  when the 10d-channel/stop exits (daemon-enforced) close it. No graduation talk at n=0.
- **leader-follow (post-registration)**: 11 closed, **net −$15.76**, whale-conviction
  −0.14R (n=6). Trending toward its bar (KILL at n=15 or 30d/Sep-14 with net<0). Let the
  frozen bar arrive; no early kill.
- **compression-straddle**: n=0 — the Aug-19 squeeze resolutions were consumed by htf
  entries (one-directive-per-cycle + the 2-major portfolio cap crowded it out). Not a
  failure; a sampling reality. Its 45d clock only kills on ≥6 closed — patience.
- **STEWARD COUNTERFACTUAL VERDICT (new, actionable): 2 helped / 10 hurt, net-if-followed
  −$27.49.** Every stop-tighten it proposed during winning trends scored hurt/no-effect —
  the twitchy-override pattern, now measured. RULE: steward proposals carry NEAR-ZERO
  authority until this ratio inverts; the desk's default answer to a stop-tighten proposal
  on a mechanically-managed position is NO (the 08-19/08-28 rejections were both correct).
- **Event note (live desk, for the record):** the Warsh straddle banked +$18.13 (+0.67R on
  $27 risk), the template's full rung choreography firing correctly — the event lane and
  the htf lane profited from OPPOSITE sides of the same week (breakout longs into it,
  event short through it). Diversification across mechanism, working as designed.

### 2026-09-03 review — leader-follow KILLED at its bar; htf-trend's first LEDGER R is real
- **leader-follow: KILLED, mechanically, at the frozen bar** — n=15 closed post-registration,
  net **−$18.54** (< 0), whale-conviction −0.12R (n=10). The registered hypothesis (rated-whale
  ≥$1M adds carry short-horizon information) is falsified at this sample: even with the 24h
  cooldown, real stops, and the martingale filter, following size did not pay. Enforcement:
  added to KILLED_LANES (executor-refused), removed from the allowlist + prompt. Third
  mechanism to die at 15m-to-3d horizons (persistence, reversion, now imitation) — the
  surviving edges remain DAILY-timescale (htf-trend) and EVENT-window (straddle).
- **htf-trend: first two LEDGER closes, both daemon-enforced 10d-channel exits (Sep 2):**
  ETH +$51.28, BTC +$20.24 → per-setup expectancy **+1.78R at n=2** (100% win — meaningless
  rate at this n, the R is what counts). The lane banked the rally mechanically on the
  pullback and still holds SOL + HYPE. n=2 of the ≥20 graduation bar — a long way to go,
  but the first positive-expectancy ledger entry any active lane has produced.
- Steward counterfactuals unchanged (2 helped / 10 hurt) — the near-zero-authority rule stands.

### 2026-10-03 review (day 103, adversarial retro)
- **htf-trend: HOLD, and stop the graduation talk.** n=8, +0.90R nominal, but four
  of eight entries were ONE correlated cluster (Aug 19-20, all four majors on the
  same breakout). Effective n ≈ 5, t ≈ 1.1. Under a 6-lane search, the chance that
  at least one lane shows +0.90R at n=8 by luck is ~37%. The lane earned its
  CONTINUE, nothing more. The "surviving set is green" framing is retired: the
  honest statement is "search cost -$189; one unproven candidate remains".
- **Graduation bar amended (stricter only, 2026-10-03):** at n>=20 the >=+0.25R must
  ALSO hold with the largest 5-day entry cluster removed, and the live-decay
  haircut is now a number: multiply paper expectancy by 0.7. Both changes tighten
  the bar; neither can rescue a failing lane.
- **compression-straddle: HOLD by the letter of its bar.** 0/4 is a 24% event at
  the design win rate. The lane auto-dies at its 6th close unless trades 5+6 net
  more than +$5.30. No early kill; check the four stops for same-episode re-entry
  violations at the next review.
- **Blind-day policy:** outages (~6 days) are missing-at-random; expectancy is
  unbiased but n shrinks and time-based bars overcount. TODO: replay daily candles
  for blind windows and log SHADOW trades (off-ledger) so sample loss is visible.

### 2026-10-04 shadow replay (the blind-day TODO, built)
- **Tool:** `pnpm scout:shadow-replay [--days 60] [--coins ETH,BTC,HYPE,SOL]
  [--lanes htf-trend,compression-straddle] [--json]`. READ-ONLY. It replays the two
  mechanical lanes' frozen rules over every completed bar (windows clamped to each
  lane's registration date), groups signals into entry EPISODES (consecutive
  breakout bars = one opportunity), and diffs them against the hypotheses ledger.
  A missed episode = the rule fired but nothing reached the ledger. The miss count
  is an UPPER bound on daemon-attributable loss: the live cycle only scans the
  top-6 rubric coins, so a ranked-out coin's episode counts as missed too.
- **First run (60d, 2026-10-04):** htf-trend 26 episodes, 9 matched, 17 missed
  (65%). compression-straddle 24 episodes, 5 matched, 19 missed (79%).
- **Consequence for the bars:** the ledger's n is a FLOOR on the lanes' signal
  population. The tool CANNOT attribute a miss (heartbeats keep no history): a
  missed episode may be an outage, the rubric ranking the coin out of the top-6,
  a concurrency cap, or an open position — attribute only after cross-checking a
  specific date. The n=20 graduation checkpoint must quote the shadow-replay miss
  count beside the ledger n, and a time-based kill bar (compression's "6th
  close") counts LEDGER closes only — it must not be read as "the lane only
  found 6 setups". Re-run the replay at every weekly review.
- Economics: live break-even needs ~+0.5R at 1% risk; a clean n=20 pass justifies
  only $5-10 risk per trade (quarter-Kelly on the haircut expectancy). The
  programme's value is option value on a proven edge, not its paper run-rate.

### 2026-10-13 review (day 113)
- Account NET **−$73.99** over 105 trades → the deterministic account verdict stays
  **KILL**, but ALL of the bleed sits in lanes already killed at their own bars
  (trend-follow −$135, leader-follow −$26, directional −$22, reversion −$7). The two
  active lanes are both net positive: **htf-trend +$81, compression +$35**. The 10-03
  framing stands: search cost ≈ −$189; what remains is option value on two candidates.
- **htf-trend: CONTINUE.** n=11 (7 confirmed / 4 invalidated), donchian-20-10
  **+0.70R, 64% win, net +7.7R**. Expectancy drifted down from +0.90R at n=8, as the
  10-03 cluster caution predicted. After the 0.7 live-decay haircut it is ~+0.49R —
  sitting exactly at the ~+0.5R live break-even. No graduation talk before n=20 plus
  the cluster-robust check.
- **compression-straddle: CONTINUE — it survived its 6th-close kill condition.** The
  Oct 7-8 squeeze gave the lane its first two confirms (BTC and ETH shorts, both
  entered 10-07, resolved 10-08). Record 2/7, net **+$34.51**. The coded bar returns
  CONTINUE; the next checkpoint is simply more closes.
- **Shadow replay re-run (60d to 10-13):** htf-trend 32 episodes, 11 matched (66%
  missed); compression 29, 7 matched (76% missed) — stable vs the 10-04 run. NEW:
  recent misses are now attributable via `scout_decisions` — the 10-12 htf-trend
  shorts (ETH/HYPE/SOL) were refused by the 48h CPI event blackout (logged
  stand-downs), and ETH/HYPE also had open lane positions. So the miss count mixes
  DISCIPLINE refusals with outages and rubric ranking; it remains an upper bound on
  attributable sample loss, never a defect count on its own.
- **Steward counterfactuals: 5 helped / 11 hurt, net if-followed −$17.74** — the
  near-zero-authority rule stands and hardened slightly.
- No frozen-rule changes. Cadence repair: reviews slipped to 10-day gaps twice; a
  weekly reminder now fires (Mondays) bundling scout-review + shadow-replay +
  ladder-expectancy + a discard vet of archived drafts.

### 2026-10-13 addendum — htf-trend miss attribution (all 21 misses cross-checked)
- Full attribution of the replay's 21 htf-trend misses against `hypotheses` open
  intervals, `scout_decisions`, event windows and decision-cadence gaps:
  **14 position-blocks** (the Donchian re-signals while the lane already holds that
  coin — by design, one position per lane+coin), **4 logged stand-downs** (one
  feed-degraded, one rubric NO-EDGE, one single-bet concurrency choice while the
  ETH breakout was live, one no-active-directive), **2 event blackouts**, and only
  **1 daemon gap** (2026-09-21, ~10.5h).
- **Consequence: the "66% missed" headline is NOT sample loss.** True
  infrastructure-attributable loss is ~1-3 episodes (~5-15%); the rest is the
  lane's own entry guards working. The n=20 checkpoint should quote THIS
  attribution, not the raw miss count, and no capture-widening work is justified
  by the replay. Consecutive-episode re-signals while holding are a PYRAMIDING
  question — a separate strategy that would need its own pre-registration, not a
  "recovered" sample.
- Live-account cost audit (113d, all 156 fills): **100% taker, $39.32 fees on
  $87.4k notional (4.5 bps/side)**; mean entry overshoot on price-triggered
  opens/adds ≈ **+16 bps adverse** (median ~+10, worst +143 — the documented
  fill-at-candle-close design, dollar risk unaffected). Maker entries would save
  ~3 bps/side (≈ $2-3/mo at current size) — not worth the build until size
  scales post-graduation; a max-overshoot fire guard is a candidate rung field,
  to be pre-registered, not slipped in.

### 2026-10-19 review (day 118)
- **Verdicts unchanged** (deterministic scorecard): account headline **KILL**
  (net −$56/105 trades, all bleed in already-killed lanes), **htf-trend CONTINUE**
  (donchian-20-10: 11 closed, +0.70R, 64% win; lane net $99.46 with the ETH and
  SOL shorts opened 2026-10-15 still open, daemon-managed on the 10d channel or
  the stop), **compression-straddle CONTINUE** (7 trades, +$34.51).
- **Shadow replay, all 30 htf-trend misses attributed** (same method as the
  2026-10-13 addendum): **20 position-blocks · 5 stand-downs · 4 event
  blackouts · 1 daemon gap (2026-09-21) · 0 unexplained.** The Oct-14 misses were
  the CPI blackout; the Oct-17 misses were position-blocks on the open ETH/SOL
  shorts. Infrastructure loss stays ~3% (1/30). Still no capture multiplier.
- **Observation, not a rule change:** the 2026-10-16 BTC and HYPE misses were the
  2-short portfolio cap — the scout ranked BTC its strongest signal (12.7 risk)
  and correctly refused a third same-direction short. Lifting the cap is a
  concurrency redesign = a NEW pre-registration; at n=11 nothing changes.
- **Desk ledger (live):** the CPI (Sep) BTC straddle short leg **won +0.09R
  (+$8.68 net)**; the long leg was a costless OCO pass. The SOL runaway short
  resolved **scratch +0.03R** on the operator's weekend flat. Ledger: 27 closed,
  +0.19R, every setup family still COLLECT (below the 10-close sample bar).
  That is the desk's 2nd live event-straddle win of 2 fired (Retail Sales
  +0.82R, CPI +0.09R) — evidence for the event lane, no pre-registered verdict
  moved.
- **Discard vet (3d window, 2026-10-16 sub-weekly rows not re-counted):** nothing
  missed — the weekend-cleared ETH runaway draft never triggered, 0 missed
  targets. The 2026-10-16 interim vet also replayed the Oct-13 HYPE prune as
  dodged-stop (−1R avoided).
- **Steward:** unchanged (5 helped / 11 hurt) — near-zero authority stands.
- No frozen-rule changes. `docs/DESK_PROFITABILITY.md` untouched: no lever
  verdict moved (htf-trend checkpoint still pends ~9 closes; 2 are open now).
# 2026-10-24 retro note: kill rule measure

The pre-registered wording says to kill a lane when net expectancy is below zero.
The current scorecard applies the kill bar to net realised dollars. Keep this
behaviour during the active sample. At the next retro, decide whether to align
the implementation with expectancy or amend the registered rule.

### 2026-10-26 review (day 125)
- **CORRECTION of the 2026-10-19 entry:** "2nd live event-straddle win of 2
  fired" was wrong. The fire history (ladder_fires ⋈ open rungs) shows **6
  straddle legs fired: 4W/2L, net +$25.80** (PPI ETH long lost, Retail Sales
  ETH short won, FOMC-Jul v3 BTC short −$26.87, Jackson Hole BTC short won,
  CPI-Aug BTC long won, CPI-Sep BTC short +$8.68). The Oct-19 count came from
  ladder_outcomes resolution coverage, not fire history — resolution coverage
  is NOT the population. The event-lane evidence base is 6 legs, not 2.
- **compression-straddle: KILL recorded** (fixed scorecard, `scout:review
  --write`): net **−$12.39 over 7 closes, win 29%** (the pre-fix scorecard's
  +$34.51 double-counted overlapping windows). The pre-registered bar fired;
  the lane stops. This is an operational stopping rule at n=7, not proof of
  negative expectancy. The LIVE event-straddle setup (above) is a separate,
  operator-armed lane and is unaffected.
- **Kill-bar measure decided (the 2026-10-24 note):** for compression-straddle
  both readings agree (net dollars −$12.39, setup expectancy −0.19R), so the
  KILL is unambiguous. Going forward the scorecard's realised-dollars
  implementation IS the operative bar for currently-registered lanes — the code
  thresholds are the pre-registration; the prose word "expectancy" was drift.
  Any move to an R-based bar is a change for the NEXT lane registration, never
  retroactive.
- **htf-trend: CONTINUE** (12 closed, 67% win, net +$100.45, run-rate +$35/mo).
  Honesty caveat for the n=20 checkpoint: the profit-review cluster test shows
  removing the single largest 5-day cluster flips mean R from +0.66 to −0.08
  (n=8) — the edge is cluster-concentrated, exactly why the registered
  checkpoint demands the cluster-robust test + 0.7 haircut before any verdict.
- **Perf report (step 0, first run):** htf-trend 12/20 to bar, mean +0.17R per
  trade; live fade-short-pyramid +$1.54 (n=1). Forecast P50 $0.00 / P95 $1.54,
  P(net>0) 29% — quoted with the caveat that whole-episode resampling makes the
  downside optimistic. Four change markers proposed (scorecard fix fc64b05,
  lot attribution 530b0b5, live-path fixes 3e325a9, compression KILL) —
  pending OPERATOR confirmation in the Lanes tab; none treated as confirmed.
- **Shadow replay: 23 misses (19 htf-trend, 4 compression-straddle now moot),
  all 19 attributed, 0 unexplained:** 8 position-blocks · 7 logged stand-downs
  · 3 event blackouts (FOMC-Sep, CPI-Sep ×2) · 1 daemon gap (the known
  2026-09-21). Infrastructure loss still ~1 episode; no capture work justified.
- **Ladder ledger (backfilled, lot-based):** 25 closed, +0.03R, net +$53.49;
  every family COLLECT (all under the 10-close bar). Event-straddle is the
  deepest family at 6 closes. Discard vet (7d): 2 never-triggered runaway
  drafts, nothing missed, nothing dodged — clean.
- **Calendar curated (new step 5):** pruned the 4 printed events; verified
  entries through FOMC-Dec (Oct 24-25 source checks); NVIDIA stays
  "date unconfirmed". Week ahead: **FOMC Wed 2026-10-28 18:00Z** — straddle
  BTC at the T−30 ping; scout blackout covers Oct 26 18:00Z → Oct 30 07:00Z
  (FOMC + ECB + earnings cluster + BoJ); misses there are discipline, not loss.
- **Steward:** 27 resolved, 5 helped / 11 hurt, net if-followed −$17.74 —
  near-zero authority stands.

### 2026-11-02 review (day 132, first retro of November)

- **Scorecard:** 109 trades, win 18%, NET −$94.71, run-rate −$21/mo → account
  verdict KILL (the dead legacy lanes dominate; they are already stopped).
  **htf-trend: CONTINUE** — 14 closed, win 64%, net +$101.61, run-rate +$33/mo,
  expectancy +0.58R (donchian-20-10). 14/20 to the checkpoint; 3 positions open
  (SOL short, ETH short, HYPE long, all opened 2026-10-30 after the BoJ
  blackout lifted). The cluster-concentration caveat from 2026-10-26 stands.
- **Week's resolutions (3):** HYPE breakdown-short (rubric-crossing) stopped
  −1.27R — the lane's first close, CONTINUE at n=1; two htf-trend closes into
  the FOMC blackout (ETH −0.13R, SOL +0.32R) — the 24h-to-print close rule
  working as registered.
- **FOMC Oct 28 straddle resolved:** long leg fired at 20:01Z on the MSFT/GOOGL
  earnings pop (NOT the print), stall-exit + stop, −1.0R (−$11.76 planned ≈
  realised). Ledger: event-straddle 7 closed, 4W/3L, net +$14.04. Post-
  registration count: 1/10 episodes. **Proposal (operator decision, a NEW
  pre-registration amendment, not an edit):** an open-gate entry deadline at
  print+2-3h while expiry stays print+24h — the gate outlived its catalyst and
  caught the next one. Applies to the migration-0050 template too.
- **Shadow replay:** htf-trend 38 episodes, 13 matched, 25 missed (66%);
  compression 26/7/19 (moot, KILLed). New misses this week: BTC short Oct 29
  (2-per-direction cap; ETH+SOL shorts open) and SOL short Oct 31 (same-coin
  position already open) — discipline, not outage. The BoJ blackout ghost-
  refused the SOL entry 10 cycles, then it opened at 07:09Z: correct order.
- **Discard vet (3):** archived duplicate FOMC long leg would have fired and
  lost −1.00R (dodged-stop — archiving the duplicate pair saved a second 1R);
  2 never-triggered. 0 missed targets. Clean week.
- **Ledger expectancy:** 26 closed, +0.03R, net +$41.73; every family COLLECT
  (all under the 10-close bar). **Gap-past-stop is n=0 on every family** — the
  capital rule fails check 4 on missing gap evidence, so November cannot
  qualify unless gap recording starts. Flagged to the operator.
- **First-of-month:** November forecast FROZEN (snapshot 7b63676d, hash
  3a9b4727): P5 $0 / P50 $17 / P95 $49.09, expected $22.33/mo, P(net>0) 0.86.
  October: no result (pre-rule, nothing frozen). Capital-rule count: 0.
- **Benchmarks:** HLP buy-hold −$0.79/mo; funding-carry **−$1.79/mo** on the
  scorecard card after the funding-flip fix (5379ac2) while scout:review's 30d
  window shows +$4/mo — windows differ; both are noise against the $50 bar.
  Wording question for the operator stands.
- **Cross-venue funding-veto capture is MISSING:** hl-observations.json was
  never written (registered 2026-10-24; nas-watch.sh should write 3 rows/day).
  Count did not move when it should — NAS-side fix needed, flagged to the
  operator (local box does not rescue NAS jobs).
- **Calendar curated:** NVIDIA CONFIRMED **Tue 2026-11-17** 21:20Z (announced
  Oct 28 — the Nov 18 inference was wrong, fixed). Added CPI (Nov data)
  Dec 10 (straddle), PPI (Oct data) Nov 13, NFP (Dec data) Jan 8 2027,
  PCE (Jan 2027 data) Feb 25 2027 — all verified against BLS/BEA 2026-11-02.
  Printed Oct 28-30 events (FOMC, ECB, earnings cluster, BoJ) prune next retro.
  Week ahead: BoE Thu Nov 5, NFP Fri Nov 6 (both awareness-only),
  **CPI Tue Nov 10 13:30Z — straddle BTC at the T−30 ping.**
- **Steward:** no new counterfactual shift; near-zero authority stands.
- **Markers:** 7 proposed rows (4 distinct changes) still pending OPERATOR
  confirmation in the Lanes tab; none treated as confirmed.

### 2026-11-09 review (day 139, weekly retro)

- **Scorecard (deterministic):** account-level KILL stands (legacy lanes,
  stopped). **htf-trend CONTINUE**: 18 closed / 61% win / net +$97.70 /
  run-rate $29/mo; donchian-20-10 expectancy +0.41R. **18/20 — the n=20
  graduation checkpoint is likely NEXT week**; read it with the shadow-replay
  sample loss beside it (the ledger is a floor, not the population).
- **The week's 4 resolutions (all htf-trend, all rule-driven):** HYPE long
  −1.07R and ETH short −1.03R (Nov 4, daemon auto-exit stop-hits); then the
  scout closed both remaining shorts inside the CPI 24h window — SOL short
  **+1.23R** and BTC short +0.17R (Nov 9) — banking the winners rather than
  holding naked risk through the print. Event discipline worked end-to-end.
- **Shadow replay:** htf-trend 44 episodes / 13 matched / 31 missed (70%).
  Every new miss attributed from scout_decisions: the 2-per-direction cap
  (the BTC short directive was refused ~2 days while ETH+SOL shorts were
  open), same-coin-open (SOL), and the BoE/NFP/CPI blackouts. The BTC short
  then opened Nov 6 17:33Z — three minutes after the NFP blackout lifted —
  and closed +0.17R: refusal then correct entry, same pattern as BoJ last
  week. Zero unexplained misses; no capture work justified.
  compression-straddle misses are moot (lane KILLed Oct 26).
- **Perf report (since last retro):** event-straddle shows 1 episode −$11.76 —
  that is the FOMC residual whose ledger row landed during the Nov 2 retro
  itself (window-edge artefact; NO ladder fired this week, the book was flat
  throughout). htf-trend window −$4.27 across the two stop episodes.
- **Discard vet (3):** HYPE runaway long (archived Nov 5) dodged −1.00R;
  2 never triggered; 0 missed targets. Clean week.
- **Ledger expectancy:** every family COLLECT (all under the 10-close bar);
  event-straddle 7 closed +$14.04. **Gap-past-stop is STILL n=0 on every
  family** (second retro running) — November WILL fail capital-rule check 4
  unless gap recording starts before its episodes resolve.
- **Open pre-registration counts (4b):** event-straddle 1/10 episodes (no
  event this week; CPI tomorrow is episode 2's chance). Entry-overshoot: no
  new event legs, unchanged. Cross-venue funding-veto capture:
  hl-observations.json STILL missing on the NAS — count stalled a second
  week; NAS-side fix needed (local box does not rescue NAS jobs).
  Capital-rule: monthly count 0 (not a first-of-month retro).
- **Steward counterfactuals:** 22 scorable — helped 5 / hurt 11, net −$17.74
  if followed. Advisory-only status is earning its keep; no authority change.
- **Benchmarks (cards fresh 18:05Z):** HLP buy-hold +$11.42 over 27d;
  funding-carry card +$4.02/30d (now agrees in sign with scout-review's
  window after the funding-flip fix). Both noise against the $50 bar.
- **CPI prep (tomorrow 13:30Z):** EVENT_PREP_CRON_ENABLED flipped ON in prod
  Nov 5 (operator decision: "arm the rec every time" made ping-only
  pointless), redeploy Ready, endpoint alive. First auto-draft fires ~13:00Z
  tomorrow: the cron drafts the BTC OCO pair off a fresh reference and pings
  the draft ids; the operator arms in the cockpit. The entry-deadline
  amendment (open gate closes print+2-3h) is STILL awaiting the operator —
  without a yes the +24h window stands for this CPI.
- **Calendar:** pruned the printed Oct 28-30 events (FOMC, ECB, earnings
  cluster, BoJ). BoE Nov 5 + NFP Nov 6 printed this window and prune next
  retro. Horizon safe past Nov 16: CPI Nov 10 (straddle), PPI Nov 13,
  NVIDIA Nov 17, PCE Nov 25, FOMC Dec 9 + CPI Dec 10 (straddles).
- **Markers:** 7 proposed rows (4 distinct changes) still pending OPERATOR
  confirmation in the Lanes tab; none treated as confirmed.
- **No rule changes.** The record supports the standing rules; nothing added
  or softened. DESK_PROFITABILITY untouched (no lever's verdict moved).

### 2026-11-10 operator decisions (not a retro; no bundle was run)

- **CPI (Oct data) result:** the short leg fired at 15:45Z (print + 136 min)
  with $4 risk. The stall rung closed half at 16:10Z and the stop filled the
  rest at 21:02Z. Net −$2.77 (−0.69R, from exchange fills). The long leg
  disarmed by OCO. The ledger row resolves at the Nov 16 retro.
- **Draft size:** the cron now drafts each straddle leg at $12 risk. The cron
  path used $4 for this CPI because it passed no risk value.
- **Entry deadline:** the open rung may enter only before print + 120 min.
  The ladder still expires at print + 24h, so a leg that fired in time keeps
  its management rungs. The 120 minutes are frozen for the test.
- **New pre-registration:**
  [PREREGISTRATION_event-straddle-entry-deadline.md](PREREGISTRATION_event-straddle-entry-deadline.md)
  succeeds the Oct 24 registration from the FOMC of Dec 9. The count restarts
  at zero. The old registration closes at two losing episodes with no verdict;
  both stay in the ledger. FOMC stays a straddle class with a descriptive
  sub-count beside CPI, and no bar of its own.
- **Gap-past-stop:** each open fire now records its planned stop, and the
  expectancy report reads each ladder's own fills from the owner attribution.
  Older fires use a stop derived from the entry fill (marked in the report).
  A ladder that shared a coin with another owner while it closed has an
  ambiguous exit; the report counts it as missing evidence.
- **No scout rule changed.** DESK_PROFITABILITY untouched (no lever's verdict
  moved).

### 2026-11-16 review (day 146, weekly retro)

- **Scorecard (deterministic):** the account-level KILL stands (legacy lanes,
  stopped): net −$97.37 over 113 trades. **htf-trend CONTINUE**: 18 closed,
  61% win, net +$97.67, run-rate $27/mo; donchian-20-10 expectancy +0.41R.
  **The count did not move: 18/20.** No htf-trend trade closed this week. Two
  shorts are open (SOL from Nov 11 00:21Z at 83.308, ETH from Nov 11 00:53Z at
  2052.5). The n=20 graduation checkpoint arrives when both close.
- **Shadow replay:** htf-trend 46 episodes, 13 matched, 33 missed (72%). Every
  new miss has a cause in scout_decisions. The four Nov 8 shorts fell inside
  the CPI blackout. BTC and HYPE shorts (Nov 10 to Nov 14) hit the
  2-per-direction cap while the SOL and ETH shorts were open. The ETH Nov 12
  episode hit same-coin-open. Zero unexplained misses. The cap kept the paper
  lane in 2 of the 4 coins during the Nov 12-14 selloff. That is the frozen
  rule working, not an outage. compression-straddle misses are moot (KILLed
  Oct 26).
- **Perf report (since last retro), quoted:** the Lanes table has no rows,
  "Per-episode mean R: n/a", "Realised live net/month (last 90d): $0.00",
  forecast P5 / P50 / P95 "n/a / n/a / n/a" (inputs hash 3e96a6). Cause: the
  report ran before the ledger resolved the CPI leg, the same window-edge
  artefact as Nov 9. With the window set to 2026-11-09 the report shows
  "event-straddle | live | COLLECT | 1 trade | 1 episode | $-2.77 | -0.08
  r_slip | 1/10". Follow-up: resolve the ledger before the perf report, or the
  report misses each week's ladder rows.
- **Ledger expectancy:** 27 closed, net $38.96, expectancy +0.02R. Every family
  COLLECT. New rows: CPI short leg 37e56328 LOST −0.08R on planned risk (−$2.77,
  −0.69R nominal), CPI long leg e44f1df3 never filled (OCO), SOL runaway short
  5bec6dd2 never filled. event-straddle: 8 closed, net +$11.27, expectancy
  −0.00R, 8/10 toward a verdict. **Gap-past-stop now records**: n=8 of 8 on
  event-straddle (+0.01R, 0.9 bps) and on every family with a close. The
  capital-rule check 4 risk from Nov 9 is cleared.
- **Discard vet (6):** 5 never triggered, 1 dodged stop (HYPE runaway long
  b9071d0a, archived Nov 14, one path −1.00R), 0 missed targets. Clean week.
- **Open pre-registration counts (4b):** htf-trend paper 18/20, +0 (two open).
  event-straddle: the first registration closed at two episodes with no
  verdict; the entry-deadline registration is at 0 and starts with the FOMC of
  Dec 9. Entry overshoot: one new event leg (CPI short), row not computed (no
  entrypoint exists for it). Cross-venue funding-veto capture: NAS-only,
  baseline 55 captures at Nov 13 15:55Z. The operator's nas-doctor run later
  on Nov 16 shows 64 captures (15,033 rows, last Nov 16 15:55Z): +9, which is
  every scheduled capture, so the count moves on schedule. Capital-rule: not a first-of-month retro. htf-trend-live:
  DRAFTED, not in effect; the operator chose on Nov 15 to decide the enable
  after this retro.
- **Steward counterfactuals:** 22 scorable, helped 5 / hurt 11, net −$17.74 if
  followed. Unchanged. Advisory-only status stays.
- **Benchmarks (cards written 13:35Z, fresh):** HLP buy-hold +$11.37 over 20d;
  funding-carry card +$4.73 over 30d. Both are noise against the $50 bar.
- **Calendar:** pruned BoE Nov 5 and NFP Nov 6. Added retail sales Nov 17
  13:30Z (Census schedule), awareness-only; it sits inside the NVIDIA blackout
  and adds no dark time. Verified: NVIDIA Nov 17 21:20Z (NVIDIA IR), PCE Nov 25
  (BEA), NFP Dec 4, CPI Dec 10 and PPI Dec 15 (BLS). FOMC Dec 9 and PCE Dec 23
  agree across secondary calendars; the official pages were not read this
  week. CPI Nov 10 and PPI Nov 13 prune next retro.
- **Markers:** unchanged, 2 confirmed and 2 proposed. The proposals wait for the
  operator in the Lanes tab.
- **Feed notes:** one scout cycle on Nov 12 02:36Z stood down on "feed degraded
  (marks empty)". HL returned 429 on candle reads during this retro; the
  closed-trade figures do not depend on them.
- **No rule changes.** DESK_PROFITABILITY untouched (no lever's verdict moved).

### 2026-11-23 review (day 153, weekly retro)

- **Scorecard (deterministic):** the account-level KILL stands (legacy lanes,
  stopped): net −$92.55 over 117 trades. **htf-trend reached n=20:** 20 closed,
  65% win, net +$113.51, run-rate $30/mo; donchian-20-10 expectancy +0.49R.
  The two closes are the SOL short (+1.29R) and the ETH short (+1.16R), both
  from Nov 11, both closed Nov 16. Two shorts are open (BTC from Nov 19, ETH
  from Nov 20). The local card printed INCOMPLETE because HL returned 429 and
  the funding estimate missed 203 hours. The NAS card (18:00Z) has zero missing
  hours and prints GRADUATE.
- **htf-trend n=20 checkpoint: NOT graduated.** The bar amended on 2026-10-03
  needs +0.25R or more with the largest 5-day entry cluster removed, after the
  0.7 haircut. `pnpm analysis:profit-review`: all 20 closes mean +0.49R (sum
  +9.82R, +0.34R after the haircut). With the Aug 20 cluster removed (4
  closes): n=16, mean +0.08R, sum +1.30R, net $8.47 (+0.06R after the
  haircut). The lane fails the cluster-robust test. The kill bar is not met, so
  the lane CONTINUES on paper under its frozen rules. The card's GRADUATE did
  not apply the amended test. Lane bars v1.1.0 (same day) add the check to the
  card: htf-trend carries a 5-day window and the 0.7 multiplier. The
  card applies the haircut to the mean without the cluster (the stricter reading
  of the amendment). Side coverage: 6 longs sum
  +4.16R, 14 shorts sum +5.66R. `HTF_TREND_ALERT_ENABLED` stays OFF unless the
  operator decides otherwise.
- **Shadow replay:** htf-trend 43 episodes, 13 matched, 30 missed (70%; two
  runs, because HL 429 made the HYPE and SOL candles stale on the first run).
  New this week: BTC short Nov 18 and ETH short Nov 19 matched. HYPE short and
  SOL short of Nov 20 missed: the 2-per-direction cap was full from 00:07Z (BTC
  and ETH shorts open). Zero unexplained misses.
- **Killed-lane trade (fault):** the scout opened a compression-straddle BTC
  short on Nov 18 16:47Z. The lane was KILLed on Oct 26, but the decision
  snapshot still showed its directive as live. The scout closed the position
  before the BTC htf-trend entry of Nov 19 00:06Z. Paper only. Fixed the same
  day: the lane is on `KILLED_LANES` and the snapshot gives it no entry
  directive.
- **Perf report (since last retro), quoted:** "fade-short-pyramid | live |
  COLLECT | n/a | 2 | 1 | $9.69 | +0.10 r_slip | 2/10", "dip-long-pyramid |
  live | COLLECT | n/a | 1 | 1 | $0.74 | +0.02 r_slip | 1/10", "htf-trend |
  scout | GRADUATE | ... | 20 | 1 | $16.01 | +1.23 r | 20/20". Forecast to
  2026-12-23: "P5 / P50 / P95: $0.00 / $0.74 / $11.91", "P(net>0): 51.3% |
  Expected monthly: $3.48 | Realised live net/month (last 90d): $3.48" (inputs
  hash 7069baaf). The ledger resolved before the report this week, so the
  window-edge artefact of Nov 9 and Nov 16 did not recur.
- **Ledger expectancy:** 30 closed, net $49.39, expectancy +0.03R. Every family
  COLLECT. New rows, all runaway auto-drafts: HYPE short 2ac1a598 WON +0.43R,
  ETH short 6f4ddfed LOST −0.22R (the size of its stop at 1770.1), SOL long bd867d12 SCRATCH
  +0.02R; HYPE short 62887f99 and SOL short a3354503 never filled. The stale
  FOMC long leg 82a31710 resolved as never filled. fade-short-pyramid: 3
  closed, +0.08R. event-straddle unchanged: 8/10.
- **Discard vet:** 2 new discards, both never triggered (HYPE runaway short
  62887f99 expired; SOL runaway short a3354503 disarmed Nov 21 by desk-review).
  0 missed targets. The run also re-listed older rows (5bec6dd2, the two CPI
  legs and 82a31710); the earlier retros counted them, so this retro does not.
- **Open pre-registration counts (4b):** htf-trend paper 20/20, +2, checkpoint
  failed on the cluster test (above). event-straddle entry-deadline: 0, starts
  with the FOMC of Dec 9. Entry overshoot: no new event leg this week.
  Cross-venue funding-veto capture: NAS-only; baseline 64 captures at Nov 16
  15:55Z, 85 expected by Nov 23 15:55Z; the operator's nas-doctor run confirms
  it. Capital-rule: not a first-of-month retro. htf-trend-live: DRAFTED, not in
  effect.
- **Steward counterfactuals:** 22 scorable, helped 5 / hurt 11, net −$17.74 if
  followed. Unchanged. Advisory-only status stays.
- **Benchmarks (cards written 18:00Z, fresh):** HLP buy-hold +$12.42 over 27d;
  funding-carry card +$0.98 over 30d. Both are noise against the $50 bar.
- **Calendar:** pruned CPI Nov 10 and PPI Nov 13. Added CPI (Dec data) Jan 13
  2027 13:30Z (BLS schedule), a straddle class. Verified on the official pages:
  FOMC Dec 8-9 (Fed calendar), PCE Nov 25 and Dec 23 (BEA), CPI Dec 10 (BLS).
  Retail sales Nov 17 and NVIDIA Nov 17 prune next retro. The January FOMC
  (Jan 26-27 2027, tentative on the Fed page) is not in yet: add it after a
  second read.
- **Agent actions:** the take-profit action shipped (0b55cce) and placed its
  first live order on Nov 23 at about 02:08Z (ETH 1519). The ETH short closed
  later for a loss the size of its stop; the venue shows no position and no
  resting order.
- **Markers:** unchanged, 2 confirmed and 2 proposed. The proposals wait for the
  operator in the Lanes tab.
- **No rule changes.** DESK_PROFITABILITY gains a dated entry: lever 1 reached
  its n=20 checkpoint and did not pass.

### 2026-11-30 review (day 160, weekly retro)

- **Scorecard (deterministic):** the account-level KILL stands (legacy lanes,
  stopped): net −$86.62 over 120 trades. htf-trend: 23 closed, 65% win, net
  +$114.83, run-rate $28/mo, CONTINUE; donchian-20-10 expectancy +0.42R (was
  +0.49R at n=20). The NAS card (12:55Z, zero missing funding hours) gives the
  reason: expectancy 0.06R with the largest 5-day entry cluster removed, 0.04R
  after the 0.7 haircut, below the +0.25R bar. No position is open.
- **Week's resolutions (3, all htf-trend, all closed by the model, none by the
  daemon):** BTC short fc0aa4e2 +$3.19 and ETH short 31f13754 +$1.51, both
  closed Nov 24 inside the 24h window before the PCE print. The model followed
  the event instruction of the scout prompt ("within 24h of a print, PREFER
  closing directional positions"). That instruction is not part of the frozen
  htf-trend rule, which names two exits only (the lane line of the same prompt
  says "NO early exits"); see the open conflict below.
  HYPE short 49d467b1 −$3.66, closed Nov 27
  09:40Z: **a rule fault.** The model called the 66.98 stop "not an htf-trend
  stop" and applied the retired rubric-crossing exit. The 66.98 stop is the
  directive stop measured from the fill, and the 10-day channel near 70.0 is
  the separate trailing exit. Neither had triggered. The row stays in the
  ledger as a real trade. Reminder of the frozen rule, not a new rule: an
  htf-trend position exits on the 10-day channel daily close or the stop
  (PREREGISTRATION_htf-trend.md). Rubric badge, health score and distance to
  the stop are not exits for this lane.
- **Open conflict (operator decision):** the frozen htf-trend rule has two
  exits and no early exit. The scout prompt also prefers a close within 24h of
  any calendar print, awareness-only prints included, and the retros of Nov 2
  and Nov 9 called such closes the rule "working". At least 6 of the 23 closes
  are pre-print closes (two each before FOMC Oct 28, CPI Nov 10 and PCE Nov
  25). The operator decided the same day: see the next entry.
- **Event cost on this lane:** PCE is awareness-only and still takes part in
  the blackout and the prompt's 24h close preference. This week it closed two winning shorts
  early and delayed the HYPE entry by about 18h after the signal bar closed at
  Nov 25 00:00Z (8 opens refused 01:51Z to 17:16Z, filled 17:51Z). The model's reasoning said that PCE was not a
  blackout while the executor refused it: the snapshot wording misleads the
  model. The blackout is code (scout-execution-guard.ts); the wording fix is a
  follow-up.
- **Shadow replay:** htf-trend 43 episodes, 14 matched, 29 missed (67%), beside
  a ledger n of 23. No new miss this week: the one new episode (HYPE short,
  Nov 24 bar) matched, late because of the blackout. compression-straddle
  (KILLED): 22 episodes, 18 missed; the new miss (HYPE long Nov 30) is the kill
  working.
- **Perf report (since last retro), quoted:** "fade-short-pyramid | live |
  COLLECT | n/a | 1 | 1 | $-10.98 | -0.24 r_slip | 1/10", "htf-trend | scout |
  CONTINUE | CONTINUE (2026-11-30T12:55:11.622+00:00) | 23 | 1 | $1.04 | -0.07
  r | 23/20". Forecast to 2026-12-30: "P5 / P50 / P95: $-10.98 / $0.00 /
  $0.00", "P(net>0): 0.0% | Expected monthly: $-3.66 | Realised live net/month
  (last 90d): $-3.66" (inputs hash 4ed7868b). The ledger resolved before the
  report.
- **Ledger expectancy:** 31 closed, net $38.41, expectancy +0.02R. Every family
  COLLECT. New rows: HYPE runaway short 6370d89e LOST −0.24R (−$10.98), HYPE
  runaway long edac0ae4 never filled (disarmed Nov 27). fade-short-pyramid: 4
  closed, +0.00R. event-straddle unchanged: 8/10.
- **Discard vet:** 2 vetted. SOL runaway long c7700c8b (archived, never armed)
  never triggered. HYPE runaway long edac0ae4 (disarmed Nov 27 16:59Z on the
  operator's word) would have fired at 20:00Z and sits at +0.51R, still open on
  its one path. The discard reason was sound at the time (bear-aligned majors,
  leaders adding shorts, no rubric long edge). One path, no lesson. 0 missed
  targets, 0 dodged stops.
- **Open pre-registration counts (4b):** htf-trend paper 23/20, +3, CONTINUE
  (cluster test fails). event-straddle entry-deadline: 0, starts with the FOMC
  of Dec 9. Entry overshoot: no new event leg. Cross-venue funding-veto
  capture: NAS-only; 84 at Nov 24 15:55Z (88 expected then), 101 expected by Nov 30 07:55Z, less
  one if the Nov 26 outage covered the 07:55Z capture; the operator's
  nas-doctor run of Nov 30 13:20Z shows 100 captures, last Nov 30 07:55Z:
  the count moves at the right rate. The gap list names the lost slots: Nov
  20 15:55Z, Nov 21 15:55Z, Nov 22 07:55Z and Nov 23 07:55Z (the 4 that were
  unexplained, all before the move to the NAS), and Nov 26 07:55Z (the
  outage). No slot is lost since.
  Runaway-entries shadow test: count not read
  (`pnpm runaway:shadow-entries` does not load the local env; follow-up).
  Capital-rule: Dec 7 is the first December retro. htf-trend-live: DRAFTED,
  not in effect.
- **Outage Nov 26:** the NAS sources (scout-watch, reconcile, auto-exit-cron)
  paged stale at 06:50Z, and the HTPC consumer made no decision from 06:01Z to
  14:42Z (8.7h). Both home hosts stopped inside the same half hour, so the
  cause is probably a home network or power fault, not the HTPC alone. The
  stale alert worked: the scout-cycle row carries a page stamp of 13:50Z, which
  fits a first page at 07:40Z or 07:50Z and the 6h re-page. The NAS recovered before
  12:50Z. No htf-trend episode fell inside the gap.
- **Steward counterfactuals:** 22 scorable, helped 5 / hurt 11, net −$17.74 if
  followed. Unchanged.
- **Benchmarks (cards written 12:55Z, fresh):** HLP buy-hold +$3.06 over 20d;
  funding-carry card −$0.87 over 30d. Both are noise against the $50 bar.
- **Two open questions closed:** the rubric score 0 on Nov 28 was the
  `vol-contraction` kill-gate (1,634 of 2,296 rows that day), not a data fault.
  The review-ladder worst case of $43.70 on $300 notional is by design: the
  figure assumes the stop slips the full 10% HL tolerance, and the ledger's
  r_slip uses the same base.
- **Calendar:** pruned retail sales Nov 17 and NVIDIA Nov 17. Added FOMC (Jan)
  Jan 27 2027 19:00Z as a straddle class, marked date unconfirmed (the Fed page
  lists Jan 26-27 as tentative until the Dec 8-9 meeting), and PCE (Dec data)
  Jan 28 2027 13:30Z (BEA 2027 schedule), and CPI (Jan data) Feb 11 2027
  13:30Z (BLS), a straddle class. Verified on the official pages: FOMC
  Dec 8-9, CPI Dec 10 / Jan 13 / Feb 11 / Mar 10, NFP Dec 4 / Jan 8 / Feb 5 /
  Mar 5, PPI Dec 15 / Jan 14 / Feb 12 / Mar 12, PCE Dec 23 / Feb 25. PCE Nov 25
  prunes next retro.
- **Markers:** unchanged, 2 confirmed and 2 proposed. The proposals wait for the
  operator in the Lanes tab.
- **No rule changes and no lever verdict moved.** DESK_PROFITABILITY gains no
  entry this week.

### 2026-11-30 operator decision (htf-trend pre-print closes)

- **Decision:** the pre-print close stays for htf-trend. Within 24h of a
  calendar print the scout may close an htf-trend position, as it has done
  since the lane started (at least 6 of the 23 closes). This is the lane as
  tested, not a rule change, so the lane's clock does not reset.
- **What it means for the record:** the lane's result is the result of the
  Donchian rule with pre-print closes. A graduation read must say so. A lane
  without the pre-print close is a different strategy and needs a new
  pre-registration.
- **Exits for htf-trend, complete list:** the 10-day channel daily close, the
  stop, and a close within 24h of a calendar print. Rubric badge, health
  score and distance to the stop are not exits.
- **Follow-up (code, not done here):** the lane line of the scout prompt says
  "NO early exits" and the event line says "PREFER closing". Make the two
  lines agree with this decision.

### 2026-12-07 review (day 167, weekly retro, first retro of December)

- **Scorecard (deterministic):** the account-level KILL stands (legacy lanes,
  stopped): net −$94.89 over 120 trades. The local run hit Hyperliquid 429
  rate limits and reports 8,554 missing funding hours, so quote the lane card
  for htf-trend: 23 closed, 65% win, net +$114.85, run-rate $27/mo, CONTINUE
  (cluster test: 0.06R with the largest 5-day entry cluster removed, 0.04R
  after the haircut, below the +0.25R bar). donchian-20-10 expectancy +0.42R,
  unchanged. No trade closed this week.
- **Open positions (2, both htf-trend shorts, paper):** BTC opened Dec 4
  17:40Z (stop 56,413.84) and ETH opened Dec 4 18:15Z (stop 1,729.45). Both
  signal bars closed during the NFP blackout (Dec 2 13:30Z to Dec 4 17:30Z);
  the fills came 10 and 45 minutes after the blackout ended. FOMC is Dec 9
  19:00Z: by the operator decision of Nov 30 the scout may close both inside
  the 24h window before the print. That is the lane as tested.
- **Shadow replay:** htf-trend 46 episodes, 15 matched, 31 missed (67%),
  beside a ledger n of 23. Two new misses, both attributed: SOL short (Dec 3
  to 5) and HYPE short (Dec 5) were refused by the cap of 2 same-direction
  positions (stand-down rows of Dec 4 19:25Z, Dec 5 01:15Z, Dec 6 01:05Z).
  The cap worked; no outage. compression-straddle (KILLED): 25 episodes, 24
  missed; the new misses are the kill working.
- **Perf report (since last retro), quoted:** the lanes table has no row, and
  "Per-episode mean R: n/a". "P5 / P50 / P95: n/a / n/a / n/a", "Realised
  live net/month (last 90d): $0.00" (inputs hash b62f3040). No live episode
  resolved this week.
- **December forecast frozen:** snapshot 2a3050e9, inputs hash 07abcbe0, P5
  −$12.21 / P50 $13.46 / P95 $47.05, expected $17.31/mo, P(net>0) 0.77,
  sample 12 episodes. The freeze and the report of the same minute disagree
  (n/a against a 12-episode sample); follow-up.
- **November scored:** actual live net −$15.08 over 5 episodes, below the
  frozen band (P5 $0 to P95 $49.09). Capital rule: **reset**, running count 0.
  The earliest add decision moves to the first retro of March 2027.
- **Ledger expectancy:** 31 closed, net $38.41, expectancy +0.02R, unchanged.
  Every family COLLECT. event-straddle 8/10. No ladder fired this week.
- **Discard vet:** 10 vetted: 3 never triggered, 6 dodged stops, 0 missed
  targets, 1 would be open; net hindsight −5.45R for the fired set. The two
  desk-review disarms of Dec 6 14:01Z: BTC rejection short 98ecc4f3 would
  have fired at 16:00Z at 46,687 and stopped (−1.00R); HYPE runaway short
  73b56984 would have fired at 16:00Z at 62.67 and sits at +0.55R, still open
  on its one path. The HYPE discard reason (the −5.1% move had become +8.5%,
  rubric NO-EDGE) was sound at the time. One path, no lesson. The archived
  runaway short drafts 8ae463e3 (BTC) and 1cc6dada (SOL) both replay as
  stops.
- **Tail lane (new, Dec 5):** the lane limits are in the fire path (guards 5b
  and 5e) and the decision ledger exists (migration 0054). No tail campaign
  opened. Shadow row 0ed2442f (the declined BTC runaway short) resolved as
  stopped, −1.04R.
- **Open pre-registration counts (4b):** htf-trend paper 23/20, +0, CONTINUE,
  2 open. event-straddle entry-deadline: 0, starts with the FOMC of Dec 9 and
  the CPI of Dec 10. Entry overshoot: no new event leg. Cross-venue
  funding-veto capture: NAS-only, not read this retro (the operator's
  nas-doctor run is the source; 121 captures expected by Dec 7 07:55Z from
  the 100 of Nov 30). Runaway-entries shadow test: not read (the script does
  not load the local env; open follow-up). Capital rule: reset, see above.
  htf-trend-live: DRAFTED, not in effect.
- **Steward counterfactuals:** 22 scorable, helped 5 / hurt 11, net −$17.74 if
  followed. Unchanged.
- **Benchmarks:** HLP buy-hold +$3.64 over 26d; funding-carry card −$4.29
  over 21d. The rows carry the stamp of this retro's local scorecard write
  (14:25Z), so the age of the NAS feed was not readable from them.
- **Calendar:** pruned PCE (Oct data) Nov 25. The Fed page (last update Nov
  18) still lists Jan 26-27 2027 as tentative; resolve it at the Dec 14
  retro, after the Dec 8-9 meeting. The BLS schedule page refused the
  automated read today; CPI Dec 10 was verified on Nov 23 and Nov 30. NFP
  (Nov data) Dec 4 prunes next retro.
- **Reminder timer:** `desk-retro-reminder.timer` is not on the PC; since Nov
  23 the reminder runs on the NAS. The skill text is stale; follow-up.
- **No rule changes and no lever verdict moved.** DESK_PROFITABILITY gains no
  entry this week.

### 2026-12-14 review (day 174, weekly retro)

- **Scorecard (deterministic):** the account-level KILL stands (legacy lanes,
  stopped): net −$95.68 over 124 trades. The run reports 9,280 missing funding
  hours. htf-trend: 25 closed, 68% win, net +$125.38, run-rate $28/mo,
  CONTINUE; donchian-20-10 expectancy +0.42R, unchanged. No position is open.
- **Week's resolutions (4):** the BTC and ETH htf-trend shorts closed on Dec 8
  (19:41Z and 19:06Z) by exit 3, inside the 24h window before the FOMC print
  (operator decision of Nov 30). Two SOL breakdown-short (rubric-crossing)
  trades opened and closed on Dec 11 (14:46Z to 15:56Z, 19:26Z to 20:01Z); the
  GO badge moved 70, 53, 70 and each trade left by the frozen GO-drop exit at
  a loss.
- **rubric-crossing: KILL (pre-registered, not early).** The frozen bar is
  "net < 0 past 21 days with ≥3 closed", counted on the family. The family is
  at 4 closed, 0% win, expectancy −0.62R, card net −$17.52; the lane
  registered on Jul 28. The two SOL trades took the count from 2 to 4, so the
  bar fired at this review. `breakdown-short` and `reclaim-long` are now on
  `KILLED_LANES` and off `REGISTERED_LANES`, and the cycle prompt no longer
  gives a GO-crossing entry line. reclaim-long never traded; the family bar
  stops both sides. A new rubric lane needs a new pre-registration.
- **Shadow replay:** htf-trend 38 episodes, 12 matched, 26 missed (68%),
  beside a ledger n of 25. One new miss, attributed: HYPE short (Dec 7 bar)
  was refused by the FOMC entry blackout and by the cap of 2 same-direction
  positions (stand-down rows of Dec 8 00:01Z to 01:11Z). No outage.
  compression-straddle (KILLED): 24 episodes, 23 missed; the one new miss
  (HYPE long, Dec 9) is the kill working. The first replay run was
  rate-limited (stale candles) and replayed nothing; the second run is the
  one quoted.
- **Perf report (since last retro), quoted:** "event-straddle | live |
  COLLECT | n/a | 1 | 1 | $-1.13 | -0.01 r_slip | 1/10" and "tail-campaign |
  live | COLLECT | n/a | 1 | 1 | $-1.37 | +0.00 r_slip | 1/10". "P5 / P50 /
  P95: $-2.74 / $-1.13 / $0.00", "Realised live net/month (last 90d): $-0.83"
  (inputs hash fe429e3f). The report's breakdown-short row shows net −$3.87
  and −0.27 r for 4 trades; the scorecard card shows −$17.52. The two figures
  disagree; follow-up. Four proposed markers wait for the operator.
- **Ledger expectancy:** 33 closed, net $35.91, expectancy +0.02R. Every
  family COLLECT. event-straddle 9/10 on the family card (the all-time count,
  not the new registration's count).
- **Discard vet:** 4 vetted: 3 never triggered, 0 dodged stops, 1 missed
  target; net hindsight +0.36R. The miss is the CPI short leg f0fd9fd2,
  disarmed at Dec 10 15:37Z after its entry gate closed at 15:30Z with no
  fire; it would have fired at 16:00Z for +0.36R. The entry deadline is the
  registered rule, so the discard was the rule working. One path, no lesson.
- **Tail lane:** first campaign (BTC short after the CPI print, ladder
  26ff9c5f) ended at the breakeven stop on Dec 11 17:08Z: 0.00R, net −$1.37.
  Decision ledger: 3 of 30 attempts, taken 1 (0.00R), benchmark 4 (mean
  −0.46R), no open row.
- **Open pre-registration counts (4b):** htf-trend paper 25/20, +2, CONTINUE,
  0 open. event-straddle entry-deadline: 1 episode (FOMC Dec 9, short leg
  fired, −0.01 r_slip), 1 no-fire (CPI Dec 10); FOMC 1 fired, CPI 0 fired and
  1 no-fire. Entry overshoot: one new event leg (FOMC short), not measured
  this retro. listing-short-live: IN EFFECT since Dec 14, 0 closes, 235 coins
  seeded, no draft yet. listing-distribution paper: registered, unscheduled.
  Cross-venue funding-veto capture: NAS-only, not read. Runaway-entries
  shadow test: not read. Capital rule: reset on Dec 7, count 0; not the first
  retro of the month. htf-trend-live: DRAFTED, not in effect.
- **Steward counterfactuals:** 22 scorable, helped 5 / hurt 11, net −$17.74 if
  followed. Unchanged.
- **Benchmarks:** HLP buy-hold +$1.89 over 19d on the scorecard. The
  funding-carry card was not read (the query returned no row); follow-up.
- **Calendar:** pruned NFP (Nov data) Dec 4. BLS schedule read today: CPI
  Jan 13 and Feb 11, PPI Jan 14 and Feb 12, NFP Jan 8 and Feb 5, all 08:30;
  no date moved. The Fed calendar lists Jan 26-27 2027; the Dec 8-9 meeting
  passed, so the "unconfirmed" note is removed. FOMC (Dec) and CPI (Nov data)
  prune next retro.
- **One rule change: the rubric-crossing kill above.** DESK_PROFITABILITY
  gains a dated entry for it.
