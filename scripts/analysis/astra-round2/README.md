# Offline listing and snapshot screen

Read the [plan](../../../docs/scout/ASTRA_ALPHA_PLAN_2026-12-12_round2.md)
and [results](../../../docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-12_round2.md).
Run from the worktree root with the existing dependencies.

```sh
pnpm exec tsc --noEmit -p scripts/analysis/astra-round2/tsconfig.json
pnpm exec eslint --no-ignore scripts/analysis/astra-round2/*.ts
node --import tsx scripts/analysis/astra-round2/audit.ts
node --import tsx scripts/analysis/astra-round2/run.ts is
node --import tsx scripts/analysis/astra-round2/run.ts oos
node --import tsx scripts/analysis/astra-round2/verify.ts
```

Inputs are the two December 2026 snapshot exports and event windows under
`/home/tony/hl-archive`, plus `listing-drift`, `htf-entry-delay` and
`spot-perp-carry` under
`/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study`.
See `inputs.ts` for file names. No fetch or credentials. The audit checks
coverage and prints IS feature scales and BTC book summaries. The runner
requires matching source, plan and replay input digests across partitions.
It overwrites local reports and ledgers in the ignored worktree directory
`data/backups/hyperliquid-study/astra-round2`. Copy them before rerunning
if required. Entry and exit times are UTC grid times in milliseconds.

The verification script scores each selected day 1 trade with the forward
paper scorer. It checks scheduled entries, actual exit times, stop flags,
funding and net dollars at both costs. It does not test market liquidity
or independently reconstruct portfolio selection. The forward journal
uses a different directory and never imports backtest outcomes.
