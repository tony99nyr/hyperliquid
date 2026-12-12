/** Offline two-leg portfolio replay with signed funding and marked drawdown. */
import {
  ALPHA_DAY, ALPHA_HOUR, ALPHA_STEP, calendarEntryDue, relativeValueZ,
  breadthDirection, highActivity, sellPressureAbsorbed,
  type AlphaBar, type AlphaCoin, type AlphaVariant, type BreadthDay,
} from './calendar-alpha-signals-business-logic';
import { completeDailyCloses, requireAlphaFunding, validateAlphaBars } from './calendar-alpha-data-business-logic';

export interface AlphaMarket {
  coin: AlphaCoin;
  bars: AlphaBar[];
  funding: Map<number, number>;
}
export interface AlphaTrade {
  entryTime: number;
  exitTime: number;
  netR: number;
  grossUsd: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd: number; // Positive is paid, negative is received.
  reason: 'risk' | 'time';
}
export interface AlphaReplay {
  trades: AlphaTrade[];
  drawdownUsd: number;
  adverseBoundDrawdownUsd: number;
  maxGrossExposureUsd: number;
  skippedBoundary: number;
}
interface IndexedMarket {
  bars: Map<number, AlphaBar>;
  daily: Map<number, number>;
  funding: Map<number, number>;
}
interface Leg { coin: AlphaCoin; sign: number; quantity: number; entry: number; rawEntry: number }
interface Campaign {
  entryTime: number;
  exitDue: number;
  riskExit: boolean;
  legs: Leg[];
  entryFees: number;
  entrySlippage: number;
  funding: number;
}
const FEE = 0.00045;
const LEG_USD = 125;
export const ALPHA_RISK_USD = 10;

/** No rebalance or compounding. Each variant owns a separate $1,000 account. */
export function replayCalendarAlpha(markets: AlphaMarket[], variant: AlphaVariant,
  start: number, end: number, slippageBps = 16, breadth?: ReadonlyMap<number, BreadthDay>): AlphaReplay {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start % ALPHA_DAY || end % ALPHA_DAY || end <= start ||
    !Number.isFinite(slippageBps) || slippageBps < 0 || slippageBps >= 100) {
    throw new Error('Invalid replay bounds or costs');
  }
  const slip = slippageBps / 10_000;
  const inputs = new Map<AlphaCoin, IndexedMarket>();
  for (const m of markets) {
    if (inputs.has(m.coin)) throw new Error(`Duplicate market ${m.coin}`);
    validateAlphaBars(m.bars);
    if (m.bars.some((b) => !Number.isFinite(b.volume) || b.volume < 0)) throw new Error('Invalid volume');
    inputs.set(m.coin, { bars: new Map(m.bars.map((b) => [b.time, b])),
      daily: completeDailyCloses(m.bars), funding: m.funding });
  }
  const coinA = variant.family === 'activity' ? 'HYPE' : 'BTC';
  const coinB = 'alt' in variant ? variant.alt : 'ETH';
  if (variant.family === 'breadth' && !breadth) throw new Error('Missing breadth');
  function market(coin: AlphaCoin): IndexedMarket {
    const result = inputs.get(coin);
    if (!result) throw new Error(`Missing market ${coin}`);
    return result;
  }
  function bar(coin: AlphaCoin, time: number): AlphaBar {
    const result = market(coin).bars.get(time);
    if (!result) throw new Error(`Missing ${coin} bar at ${time}`);
    return result;
  }
  for (const coin of [coinA, coinB] as const) {
    bar(coin, start);
    bar(coin, end - ALPHA_STEP);
    requireAlphaFunding(market(coin).funding, start + ALPHA_HOUR, end - ALPHA_HOUR);
  }
  let position: Campaign | null = null;
  let pending: [number, number] | null = null;
  let armed = true;
  let realised = 0;
  let peak = 0;
  let drawdownUsd = 0;
  let adverseBoundDrawdownUsd = 0;
  let maxGrossExposureUsd = 0;
  let skippedBoundary = 0;
  const trades: AlphaTrade[] = [];

  function netAt(p: Campaign, prices: number[]): number {
    return p.legs.reduce((sum, leg, i) => {
      const exit = prices[i] * (1 - leg.sign * slip);
      return sum + leg.sign * leg.quantity * (exit - leg.entry) - FEE * leg.quantity * exit;
    }, -p.entryFees - p.funding);
  }
  function observe(net: number): void {
    peak = Math.max(peak, net);
    drawdownUsd = Math.max(drawdownUsd, peak - net);
  }

  for (let time = start; time < end; time += ALPHA_STEP) {
    // Funding at this open belongs to a carried position, before any close.
    // The previous interval charged its inner hours, but not this boundary.
    if (position) {
      for (const leg of position.legs) {
        position.funding += leg.sign * leg.quantity * bar(leg.coin, time).open *
          market(leg.coin).funding.get(time)!;
      }
      if (position.riskExit || time >= position.exitDue) {
        const prices = position.legs.map((leg) => bar(leg.coin, time).open);
        const net = netAt(position, prices);
        const grossUsd = position.legs.reduce((sum, leg, i) =>
          sum + leg.sign * leg.quantity * (prices[i] - leg.rawEntry), 0);
        const exitSlip = position.legs.reduce((sum, leg, i) => sum + leg.quantity * prices[i] * slip, 0);
        const feesUsd = position.entryFees + position.legs.reduce((sum, leg, i) =>
          sum + FEE * leg.quantity * prices[i] * (1 - leg.sign * slip), 0);
        trades.push({ entryTime: position.entryTime, exitTime: time, netR: net / ALPHA_RISK_USD,
          grossUsd, feesUsd, slippageUsd: position.entrySlippage + exitSlip,
          fundingUsd: position.funding, reason: position.riskExit ? 'risk' : 'time' });
        realised += net;
        position = null;
        observe(realised);
      }
    }
    const due = pending;
    pending = null;
    if (variant.family === 'pairs' && time % ALPHA_DAY === 0) {
      const days = Array.from({ length: 21 }, (_, i) => time - (20 - i) * ALPHA_DAY);
      const z = relativeValueZ(days.map((t) => market(coinB).daily.get(t) ?? NaN),
        days.map((t) => market('BTC').daily.get(t) ?? NaN));
      if (z !== null && Math.abs(z) < 1) armed = true;
      if (z !== null && Math.abs(z) >= 2 && armed && !position) {
        pending = z > 0 ? [1, -1] : [-1, 1];
        armed = false;
      }
    } else if (!position && !due) {
      if (variant.family === 'breadth' && time % ALPHA_DAY === 0) {
        const sign = breadthDirection(breadth?.get(time));
        if (sign) pending = [-sign, sign];
      } else if (variant.family === 'activity' && highActivity(time, bar)) {
        pending = [1, -1];
      } else if (variant.family === 'absorption' && sellPressureAbsorbed(time, bar)) {
        pending = [1, 1];
      }
    }
    if (!position && (due || calendarEntryDue(variant, time))) {
      const exitDue = time + variant.holdHours * ALPHA_HOUR;
      if (exitDue >= end) skippedBoundary++;
      else {
        const signs = due ?? [1, 1];
        const legs = ([coinA, coinB] as const).map((coin, i): Leg => {
          const rawEntry = bar(coin, time).open;
          const entry = rawEntry * (1 + signs[i] * slip);
          return { coin, sign: signs[i], quantity: LEG_USD / entry, entry, rawEntry };
        });
        position = { entryTime: time, exitDue, riskExit: false, legs,
          entryFees: 2 * LEG_USD * FEE,
          entrySlippage: legs.reduce((sum, leg) => sum + leg.quantity * leg.rawEntry * slip, 0),
          funding: 0 };
        observe(realised + netAt(position, legs.map((leg) => leg.rawEntry)));
      }
    }
    if (!position) continue;
    for (const leg of position.legs) {
      // These opens were already known at every settlement inside this bar.
      for (let h = 1; h < 4; h++) {
        position.funding += leg.sign * leg.quantity * bar(leg.coin, time).open *
          market(leg.coin).funding.get(time + h * ALPHA_HOUR)!;
      }
    }
    const closes = position.legs.map((leg) => bar(leg.coin, time).close);
    const extremes = position.legs.map((leg) => {
      const b = bar(leg.coin, time);
      return leg.sign > 0 ? b.low : b.high;
    });
    // Extremes need not coincide: this is a conservative bound, not a path.
    adverseBoundDrawdownUsd = Math.max(adverseBoundDrawdownUsd,
      peak - (realised + netAt(position, extremes)));
    observe(realised + netAt(position, closes));
    maxGrossExposureUsd = Math.max(maxGrossExposureUsd, position.legs.reduce((sum, leg) =>
      sum + leg.quantity * bar(leg.coin, time).high, 0));
    const pricePnl = position.legs.reduce((sum, leg, i) =>
      sum + leg.sign * leg.quantity * (closes[i] - leg.entry), 0);
    position.riskExit = pricePnl <= -ALPHA_RISK_USD;
  }
  if (position) throw new Error('Unresolved campaign at the split boundary');
  return { trades, drawdownUsd, adverseBoundDrawdownUsd: Math.max(adverseBoundDrawdownUsd, drawdownUsd),
    maxGrossExposureUsd, skippedBoundary };
}
