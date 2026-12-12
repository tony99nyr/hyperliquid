/** Validate cached inputs before any research return is computed. */
import type { ReplayBar, ReplayFunding } from './htf-replay-business-logic';
import { ALPHA_DAY, ALPHA_HOUR, ALPHA_STEP } from './calendar-alpha-signals-business-logic';

export function validateAlphaBars(bars: ReplayBar[]): void {
  if (bars.length === 0) throw new Error('Empty candle series');
  bars.forEach((bar, i) => {
    if (![bar.time, bar.open, bar.high, bar.low, bar.close].every(Number.isFinite) ||
      bar.time % ALPHA_STEP !== 0 || bar.low <= 0 ||
      bar.low > Math.min(bar.open, bar.close) || bar.high < Math.max(bar.open, bar.close) ||
      (i > 0 && bar.time - bars[i - 1].time !== ALPHA_STEP)) {
      throw new Error(`Invalid or missing 4h candle at ${bar.time}`);
    }
  });
}

/** Identical overlapping cache rows are harmless; conflicting rates are not. */
export function normaliseAlphaFunding(rows: ReplayFunding[]): Map<number, number> {
  const rates = new Map<number, number>();
  for (const row of rows) {
    if (!Number.isFinite(row.time) || !Number.isFinite(row.fundingHourly)) {
      throw new Error('Invalid funding row');
    }
    const hour = Math.floor(row.time / ALPHA_HOUR) * ALPHA_HOUR;
    const prior = rates.get(hour);
    if (prior !== undefined && prior !== row.fundingHourly) {
      throw new Error(`Conflicting funding at ${hour}`);
    }
    rates.set(hour, row.fundingHourly);
  }
  return rates;
}

/** Require every hour before replay, so outcome-dependent deletions cannot help. */
export function requireAlphaFunding(rates: Map<number, number>, start: number, end: number): void {
  for (let time = start; time <= end; time += ALPHA_HOUR) {
    if (!rates.has(time)) throw new Error(`Missing funding at ${time}`);
  }
}

/** Only six complete contiguous 4h candles make a daily close. Key is close time. */
export function completeDailyCloses(bars: ReplayBar[]): Map<number, number> {
  const closes = new Map<number, number>();
  for (let i = 5; i < bars.length; i++) {
    if ((bars[i].time + ALPHA_STEP) % ALPHA_DAY !== 0) continue;
    const start = bars[i].time - 5 * ALPHA_STEP;
    if (Array.from({ length: 6 }, (_, j) => bars[i - 5 + j].time === start + j * ALPHA_STEP)
      .every(Boolean)) closes.set(bars[i].time + ALPHA_STEP, bars[i].close);
  }
  return closes;
}
