/** Fixed research hypotheses. No execution, environment or market service imports. */
import type { ReplayBar } from './htf-replay-business-logic';
import { mean, stdDev, percentile } from './significance-business-logic';

export const ALPHA_HOUR = 3_600_000;
export const ALPHA_DAY = 24 * ALPHA_HOUR;
export const ALPHA_STEP = 4 * ALPHA_HOUR;
export type AlphaCoin = 'BTC' | 'ETH' | 'SOL' | 'HYPE';
export interface AlphaBar extends ReplayBar { volume: number }
export type AlphaVariant = { id: string; holdHours: number } & (
  | { family: 'pairs' | 'breadth'; alt: 'ETH' | 'SOL' }
  | { family: 'weekend'; weekday: number }
  | { family: 'session'; hour: number }
  | { family: 'activity' | 'absorption' }
);

export const ALPHA_VARIANTS: readonly AlphaVariant[] = [
  { id: 'pairs-eth-btc', family: 'pairs', alt: 'ETH', holdHours: 72 },
  { id: 'pairs-sol-btc', family: 'pairs', alt: 'SOL', holdHours: 72 },
  { id: 'weekend-sunday', family: 'weekend', weekday: 0, holdHours: 48 },
  { id: 'weekend-monday', family: 'weekend', weekday: 1, holdHours: 24 },
  { id: 'session-us', family: 'session', hour: 12, holdHours: 8 },
  { id: 'session-asia', family: 'session', hour: 0, holdHours: 8 },
  { id: 'breadth-eth-btc', family: 'breadth', alt: 'ETH', holdHours: 72 },
  { id: 'breadth-sol-btc', family: 'breadth', alt: 'SOL', holdHours: 72 },
  { id: 'activity-hype-eth', family: 'activity', holdHours: 48 },
  { id: 'absorption', family: 'absorption', holdHours: 24 },
];

export const SLIPPAGE_BPS = [16, 5] as const;
export const LOOKS = ALPHA_VARIANTS.length * SLIPPAGE_BPS.length;

/** Latest complete daily ratio against the preceding 20, excluding the signal. */
export function relativeValueZ(altCloses: number[], btcCloses: number[]): number | null {
  if (altCloses.length !== btcCloses.length || altCloses.length < 21) return null;
  const alt = altCloses.slice(-21);
  const btc = btcCloses.slice(-21);
  if ([...alt, ...btc].some((p) => !Number.isFinite(p) || p <= 0)) return null;
  const ratios = alt.map((p, i) => Math.log(p / btc[i]));
  const prior = ratios.slice(0, -1);
  const sd = stdDev(prior);
  return sd > 1e-12 ? (ratios[20] - mean(prior)) / sd : null;
}

/** Scheduled entries are known in advance and need no observed-price trigger. */
export function calendarEntryDue(variant: AlphaVariant, time: number): boolean {
  const date = new Date(time);
  if (!Number.isFinite(time) || time % ALPHA_STEP !== 0) return false;
  if (variant.family === 'weekend') {
    return date.getUTCDay() === variant.weekday && date.getUTCHours() === 0;
  }
  return variant.family === 'session' && date.getUTCDay() >= 1 &&
    date.getUTCDay() <= 5 && date.getUTCHours() === variant.hour;
}

export interface BreadthDay { votes: number; winners: number }
export interface DailySeries {
  coin: string;
  firstFunding: number;
  bars: { time: number; close: number }[];
}

/** The daily timestamp denotes the open. A vote becomes available at the close. */
export function weeklyBreadth(series: DailySeries[]): Map<number, BreadthDay> {
  const returns = new Map<string, Map<number, number>>();
  for (const { coin, firstFunding, bars } of series) {
    if (returns.has(coin) || !Number.isFinite(firstFunding)) throw new Error('Invalid listing');
    const ratios = new Map<number, number>();
    for (let i = 0; i < bars.length; i++) {
      const { time, close } = bars[i];
      if (!Number.isFinite(time) || time % ALPHA_DAY || !Number.isFinite(close) || close <= 0 ||
        (i > 0 && bars[i - 1].time >= time)) throw new Error(`Invalid daily series for ${coin}`);
      if (i < 7 || bars[i - 7].time < firstFunding || time - bars[i - 7].time !== 7 * ALPHA_DAY) continue;
      ratios.set(time + ALPHA_DAY, close / bars[i - 7].close);
    }
    returns.set(coin, ratios);
  }
  const btc = returns.get('BTC');
  if (!btc) throw new Error('Missing breadth benchmark');
  const days = new Map<number, BreadthDay>();
  for (const [coin, ratios] of returns) {
    if (['BTC', 'ETH', 'SOL', 'HYPE'].includes(coin)) continue;
    for (const [time, ratio] of ratios) {
      const benchmark = btc.get(time);
      if (benchmark === undefined) continue;
      const day = days.get(time) ?? { votes: 0, winners: 0 };
      day.votes++;
      if (ratio > benchmark) day.winners++;
      days.set(time, day);
    }
  }
  return days;
}

export function breadthDirection(day: BreadthDay | undefined): number {
  if (!day || day.votes < 50) return 0;
  const share = day.winners / day.votes;
  return share >= 0.6 ? 1 : share <= 0.4 ? -1 : 0;
}

type BarAt = (coin: AlphaCoin, time: number) => AlphaBar;
function median(values: number[]): number {
  return percentile(values.sort((a, b) => a - b), 0.5);
}

/** Read only complete intervals ending at or before the decision time. */
export function highActivity(time: number, bar: BarAt): boolean {
  if (time % ALPHA_DAY) return false;
  function turnover(end: number): number {
    let sum = 0;
    for (const coin of ['BTC', 'ETH', 'SOL'] as const) {
      for (let i = 1; i <= 6; i++) {
        const b = bar(coin, end - i * ALPHA_STEP);
        sum += b.volume * b.close;
      }
    }
    return sum;
  }
  const baseline = median(Array.from({ length: 20 }, (_, i) => turnover(time - (i + 1) * ALPHA_DAY)));
  return baseline > 0 && turnover(time) >= 1.5 * baseline;
}

export function sellPressureAbsorbed(time: number, bar: BarAt): boolean {
  return (['BTC', 'ETH'] as const).every((coin) => {
    const signal = bar(coin, time - ALPHA_STEP);
    if (signal.low > 0.99 * signal.open || signal.close < (signal.high + signal.low) / 2) return false;
    const baseline = median(Array.from({ length: 42 }, (_, i) =>
      bar(coin, time - (i + 2) * ALPHA_STEP).volume));
    return baseline > 0 && signal.volume >= 2 * baseline;
  });
}
