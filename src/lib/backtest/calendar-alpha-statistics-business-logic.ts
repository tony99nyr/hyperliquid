/** Block inference keeps correlated legs and neighbouring campaigns together. */
import { mean, mulberry32, percentile } from './significance-business-logic';
import { ALPHA_DAY, LOOKS } from './calendar-alpha-signals-business-logic';
import { ALPHA_RISK_USD, type AlphaReplay } from './calendar-alpha-replay-business-logic';

export interface AlphaBlock { start: number; n: number; sumR: number }
export interface AlphaSummary {
  n: number;
  occupiedBlocks: number;
  meanR: number | null;
  meanWithoutBestBlockR: number | null;
  netUsd: number;
  usdPerMonth: number;
  monthlyMeanCi95: [number, number] | null;
  meanRCi95: [number, number] | null;
  correctedLowerR: number | null;
  nullTail: number | null;
  adjustedNullTail: number | null;
  grossUsd: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd: number;
  drawdownUsd: number;
  adverseBoundDrawdownUsd: number;
  maxGrossExposureUsd: number;
  skippedBoundary: number;
  blocks: AlphaBlock[];
  years: { year: number; n: number; meanR: number; netUsd: number }[];
}

export function summariseCalendarAlpha(replay: AlphaReplay, start: number, end: number,
  iterations = 20_000, looks = LOOKS, seed = 20261212): AlphaSummary {
  if (end <= start || iterations < 100 || !Number.isInteger(iterations) ||
    !Number.isInteger(looks) || looks < 1) throw new Error('Invalid inference settings');
  const trades = replay.trades;
  if (trades.some((t) => !Number.isFinite(t.netR) || t.entryTime < start ||
    t.exitTime >= end || t.exitTime < t.entryTime)) throw new Error('Trade outside inference window');
  const blockMs = 28 * ALPHA_DAY;
  const blocks: AlphaBlock[] = Array.from({ length: Math.ceil((end - start) / blockMs) }, (_, i) =>
    ({ start: start + i * blockMs, n: 0, sumR: 0 }));
  for (const t of trades) {
    const b = blocks[Math.floor((t.entryTime - start) / blockMs)];
    b.n++;
    b.sumR += t.netR;
  }
  const sumR = trades.reduce((sum, t) => sum + t.netR, 0);
  const meanR = trades.length ? sumR / trades.length : null;
  const months = (end - start) / ALPHA_DAY / 30.4375;
  const rng = mulberry32(seed);
  const meanDraws: number[] = [];
  const monthlyDraws: number[] = [];
  let nullExceedances = 0;
  if (meanR !== null) {
    for (let i = 0; i < iterations; i++) {
      let n = 0;
      let sum = 0;
      let centred = 0;
      let days = 0;
      for (let j = 0; j < blocks.length; j++) {
        const b = blocks[Math.floor(rng() * blocks.length)];
        days += Math.min(28, (end - b.start) / ALPHA_DAY);
        n += b.n;
        sum += b.sumR;
        centred += b.sumR - meanR * b.n;
      }
      monthlyDraws.push(sum * ALPHA_RISK_USD * 30.4375 / days);
      if (!n) continue;
      meanDraws.push(sum / n);
      if (centred / n >= meanR) nullExceedances++;
    }
  }
  meanDraws.sort((a, b) => a - b);
  monthlyDraws.sort((a, b) => a - b);
  const best = blocks.reduce((a, b) => b.sumR > a.sumR ? b : a, blocks[0]);
  const nullTail = meanDraws.length ? (nullExceedances + 1) / (meanDraws.length + 1) : null;
  const sum = (key: 'grossUsd' | 'feesUsd' | 'slippageUsd' | 'fundingUsd'): number =>
    trades.reduce((total, t) => total + t[key], 0);
  return {
    n: trades.length, occupiedBlocks: blocks.filter((b) => b.n > 0).length,
    meanR, meanWithoutBestBlockR: trades.length > best.n ? (sumR - best.sumR) / (trades.length - best.n) : null,
    netUsd: sumR * ALPHA_RISK_USD, usdPerMonth: sumR * ALPHA_RISK_USD / months,
    monthlyMeanCi95: monthlyDraws.length ? [percentile(monthlyDraws, 0.025), percentile(monthlyDraws, 0.975)] : null,
    meanRCi95: meanDraws.length ? [percentile(meanDraws, 0.025), percentile(meanDraws, 0.975)] : null,
    correctedLowerR: meanDraws.length ? percentile(meanDraws, 0.05 / looks) : null,
    nullTail, adjustedNullTail: nullTail === null ? null : Math.min(1, looks * nullTail),
    grossUsd: sum('grossUsd'), feesUsd: sum('feesUsd'), slippageUsd: sum('slippageUsd'), fundingUsd: sum('fundingUsd'),
    drawdownUsd: replay.drawdownUsd, adverseBoundDrawdownUsd: replay.adverseBoundDrawdownUsd,
    maxGrossExposureUsd: replay.maxGrossExposureUsd, skippedBoundary: replay.skippedBoundary, blocks,
    years: [...new Set(trades.map((t) => new Date(t.entryTime).getUTCFullYear()))].sort().map((year) => {
      const rows = trades.filter((t) => new Date(t.entryTime).getUTCFullYear() === year);
      return { year, n: rows.length, meanR: mean(rows.map((t) => t.netR)),
        netUsd: rows.reduce((sum, t) => sum + t.netR * ALPHA_RISK_USD, 0) };
    }),
  };
}

/** Failure reasons stay visible; there is no discretionary override. */
export function alphaFailureReasons(inSample: AlphaSummary, outOfSample: AlphaSummary): string[] {
  const reasons: string[] = [];
  if (inSample.meanR === null || inSample.meanR <= 0) reasons.push('IS mean is not positive');
  if (outOfSample.meanR === null || outOfSample.meanR < 0.1) reasons.push('OOS mean below +0.10R');
  if (outOfSample.n < 40) reasons.push('fewer than 40 OOS campaigns');
  if (outOfSample.occupiedBlocks < 12) reasons.push('fewer than 12 occupied OOS blocks');
  if (outOfSample.correctedLowerR === null || outOfSample.correctedLowerR <= 0) {
    reasons.push('multiplicity-corrected lower bound is not positive');
  }
  if (outOfSample.adjustedNullTail === null || outOfSample.adjustedNullTail > 0.05) {
    reasons.push('adjusted null tail exceeds 0.05');
  }
  if (outOfSample.meanWithoutBestBlockR === null || outOfSample.meanWithoutBestBlockR <= 0) {
    reasons.push('mean without best block is not positive');
  }
  for (const year of [2025, 2026]) {
    const cohort = outOfSample.years.find((y) => y.year === year);
    if (!cohort || cohort.meanR <= 0) reasons.push(`${year} OOS cohort is not positive`);
  }
  return reasons;
}
