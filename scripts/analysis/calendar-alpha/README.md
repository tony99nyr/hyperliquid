# Offline calendar, relative value and flow study

See the [plan](../../../docs/scout/ASTRA_ALPHA_PLAN_2026-12-12.md) and
[findings](../../../docs/scout/ASTRA_ALPHA_FINDINGS_2026-12-12.md).
This is a local replay. It has no trading or network entry point.

Run from the repository root with existing dependencies.

```sh
pnpm exec tsc --noEmit -p scripts/analysis/calendar-alpha/tsconfig.json
pnpm exec eslint --no-ignore scripts/analysis/calendar-alpha/run.ts
node --import tsx scripts/analysis/calendar-alpha/run.ts is
# Retain the IS report before opening the holdout.
node --import tsx scripts/analysis/calendar-alpha/run.ts oos
python3 scripts/analysis/calendar-alpha/audit.py
```

Inputs live under /home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study.
Read four 4h candle files from htf-entry-delay, four funding histories from
spot-perp-carry and the v2 daily panel from htf-replay. Hash the panel in
metadata order, including the filenames. Only bars before the partition end
enter the replay. The OOS run requires matching source, code and plan hashes.

The runner overwrites screen-is.json and screen-oos.json in
data/backups/hyperliquid-study/calendar-alpha. Preserve the original reports
before changing anything. The earlier draft's is.json and oos.json are unused.
The Python check reconstructs signals, positions and costs independently.
It checks the counts and dollar totals in both partitions at both costs.
It does not check bootstrap coverage or simulate real fills.

The project excludes analysis scripts from its main type and lint checks.
The first two commands above check the runner separately.
