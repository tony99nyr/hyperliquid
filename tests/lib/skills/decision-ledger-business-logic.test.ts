/**
 * Pins the shadow replay and the probability scoring of the decision ledger. A wrong
 * shadow R or a wrong Brier comparison would end the tail lane, or keep it alive, on a
 * false number. The conservative choices are pinned one by one: stop before excursion in
 * one candle, no excursion on a resting fill candle, and no verdict on a candle gap.
 */

import { describe, it, expect } from 'vitest';
import {
  HOUR_MS, calibration, calibrationOf, laneReport, ledgerRowProblems, parsePanelProbs, resolveShadowTrade, triggerHourCandle,
  type LedgerRow, type NewLedgerRow, type PathCandle, type ShadowInput,
} from '@/lib/skills/decision-ledger-business-logic';

const T0 = Date.UTC(2026, 11, 1); // a 4h boundary
const NOW = T0 + 40 * 24 * HOUR_MS;
const c = (i: number, o: number, h: number, l: number, close: number): PathCandle => ({ t: T0 + i * HOUR_MS, o, h, l, c: close });
const flat = (i: number, px: number): PathCandle => c(i, px, px + 0.2, px - 0.2, px);
const long = (over: Partial<ShadowInput> = {}): ShadowInput => ({ side: 'long', entryKind: 'at-trigger', entryPx: 100, stopPx: 95, triggerAtMs: T0, costFrac: 0, ...over });

describe('resolveShadowTrade', () => {
  it('stops a long at the stop for -1R less the cost', () => {
    const result = resolveShadowTrade(long({ costFrac: 0.001 }), [flat(0, 100), c(1, 100, 101, 94, 96)], NOW);
    expect(result).toMatchObject({ status: 'resolved', outcome: 'stopped', exitPx: 95, hit2r: false });
    expect(result.r).toBeCloseTo(-1 - (0.001 * 100) / 5, 10);
  });

  it('exits a gap through the stop at the open, worse than -1R', () => {
    const result = resolveShadowTrade(long(), [flat(0, 100), c(1, 92, 93, 91, 92)], NOW);
    expect(result).toMatchObject({ outcome: 'stopped', exitPx: 92 });
    expect(result.r).toBeCloseTo(-1.6, 10);
  });

  it('checks the stop before the excursion inside one candle', () => {
    const result = resolveShadowTrade(long(), [c(0, 100, 111, 94, 110)], NOW);
    expect(result).toMatchObject({ outcome: 'stopped', hit2r: false, mfeR: 0 });
  });

  it('mirrors a short', () => {
    const short: ShadowInput = { side: 'short', entryKind: 'at-trigger', entryPx: 100, stopPx: 105, triggerAtMs: T0, costFrac: 0 };
    const result = resolveShadowTrade(short, [c(0, 100, 100.5, 89, 90), c(1, 90, 106, 90, 104)], NOW);
    expect(result).toMatchObject({ outcome: 'stopped', exitPx: 105, hit2r: true });
    expect(result.mfeR).toBeCloseTo(2.2, 10);
    expect(result.r).toBeCloseTo(-1, 10);
  });

  it('exits at the close after the hold time', () => {
    const candles = [flat(0, 100), flat(1, 101), flat(2, 103)];
    const result = resolveShadowTrade(long({ holdMs: 3 * HOUR_MS }), candles, NOW);
    expect(result).toMatchObject({ outcome: 'time_exit', exitPx: 103, exitAtMs: T0 + 3 * HOUR_MS });
    expect(result.r).toBeCloseTo(0.6, 10);
  });

  it('stays open while the candles do not decide the trade, and ignores an unfinished candle', () => {
    expect(resolveShadowTrade(long(), [flat(0, 100), flat(1, 101)], NOW).status).toBe('open');
    const unfinished = c(1, 100, 100, 90, 90);
    expect(resolveShadowTrade(long(), [flat(0, 100), unfinished], T0 + 1.5 * HOUR_MS).status).toBe('open');
  });

  it('keeps the hour that holds a mid-hour trigger: it can stop the trade, and it earns no excursion', () => {
    const mid = long({ triggerAtMs: T0 + 15 * 60_000 });
    // The stop trades inside the trigger hour and price recovers by the close.
    expect(resolveShadowTrade(mid, [c(0, 100, 101, 94, 100), flat(1, 100)], NOW)).toMatchObject({ outcome: 'stopped', exitPx: 95 });
    // A high inside the trigger hour earns nothing, and an open below the stop is not a gap exit.
    const result = resolveShadowTrade(mid, [c(0, 94, 112, 96, 100), c(1, 100, 100, 94, 94)], NOW);
    expect(result).toMatchObject({ outcome: 'stopped', exitPx: 95, hit2r: false, mfeR: 0 });
    expect(resolveShadowTrade(mid, [flat(1, 100), flat(2, 100)], NOW)).toMatchObject({ status: 'open', note: 'candle gap at the trigger' });
  });

  it('stays open on a candle gap, and when the first hour is missing', () => {
    expect(resolveShadowTrade(long(), [flat(0, 100), c(2, 100, 100, 90, 90)], NOW)).toMatchObject({ status: 'open', note: 'candle gap' });
    expect(resolveShadowTrade(long(), [c(1, 100, 100, 90, 90)], NOW)).toMatchObject({ status: 'open', note: 'candle gap at the trigger' });
  });

  it('fills a resting entry on a touch, with no excursion credit on the fill candle', () => {
    const resting = long({ entryKind: 'resting' });
    const candles = [flat(0, 104), c(1, 104, 112, 99, 111), c(2, 111, 111, 96, 97), c(3, 97, 97, 94, 94)];
    const result = resolveShadowTrade(resting, candles, NOW);
    expect(result).toMatchObject({ outcome: 'stopped', entryAtMs: T0 + HOUR_MS, hit2r: true });
    expect(result.mfeR).toBeCloseTo(2.2, 10); // candle 2 high 111 counts, candle 1 does not
  });

  it('stops a resting entry that trades through its stop on the fill candle', () => {
    const result = resolveShadowTrade(long({ entryKind: 'resting' }), [flat(0, 104), c(1, 104, 104, 94, 96)], NOW);
    expect(result).toMatchObject({ outcome: 'stopped', exitPx: 95 });
  });

  it('reports no_entry when a resting entry never trades inside the window', () => {
    const candles = [flat(0, 104), flat(1, 105), flat(2, 106)];
    const result = resolveShadowTrade(long({ entryKind: 'resting', holdMs: 2 * HOUR_MS }), candles, NOW);
    expect(result).toMatchObject({ status: 'resolved', outcome: 'no_entry', r: null, hit2r: null });
  });

  it('trails the stop to a confirmed 4h swing low and exits there', () => {
    // 4h bars (lows): 103, 104, 102 (swing: lower than two bars each side), 106, 108, then a fall.
    const lows = [103, 104, 102, 106, 108];
    const candles: PathCandle[] = [];
    lows.forEach((low, bar) => { for (let h = 0; h < 4; h += 1) candles.push(c(bar * 4 + h, low + 1, low + 2, low, low + 1)); });
    candles.push(c(20, 109, 109, 101, 101.5));
    const result = resolveShadowTrade(long({ entryPx: 101, stopPx: 96 }), candles, NOW);
    expect(result).toMatchObject({ outcome: 'stopped', exitPx: 102 });
    expect(result.r).toBeCloseTo(0.2, 10);
  });

  it('never trails to a swing on the wrong side of the last close', () => {
    // The swing low at 102 forms, but the last 4h close (101) is below it: the stop stays.
    const lows = [103, 104, 102, 106, 100.5];
    const candles: PathCandle[] = [];
    lows.forEach((low, bar) => { for (let h = 0; h < 4; h += 1) candles.push(c(bar * 4 + h, low + 0.5, low + 2, low, low + 0.5)); });
    candles.push(c(20, 101, 101, 97, 98));
    expect(resolveShadowTrade(long({ entryPx: 101, stopPx: 96 }), candles, NOW).status).toBe('open');
  });

  it('refuses a stop on the wrong side', () => {
    expect(() => resolveShadowTrade(long({ stopPx: 101 }), [flat(0, 100)], NOW)).toThrow(/loss side/);
  });
});

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  id: 'r', setupType: 'tail-campaign', coin: 'BTC', side: 'long', decision: 'shadow', triggerAtMs: T0,
  pPlus2r: null, panelProbs: {}, shadowOutcome: 'stopped', shadowR: -1, shadowHit2r: false, realizedR: null, ...over,
});

describe('calibration', () => {
  it('scores the Brier of stated probabilities against the base rate', () => {
    const sharp = calibrationOf('desk', [{ p: 0.9, hit: true }, { p: 0.1, hit: false }, { p: 0.1, hit: false }, { p: 0.8, hit: true }]);
    expect(sharp.brier).toBeCloseTo((0.01 + 0.01 + 0.01 + 0.04) / 4, 10);
    expect(sharp.baseRate).toBe(0.5);
    expect(sharp.brierBase).toBe(0.25);
    expect(sharp.beatsBase).toBe(true);
    expect(calibrationOf('desk', [{ p: 0.5, hit: true }, { p: 0.5, hit: false }]).beatsBase).toBe(false);
    expect(calibrationOf('desk', []).beatsBase).toBeNull();
  });

  it('scores the desk and each reviewer, and skips unresolved rows and bad probabilities', () => {
    const cal = calibration([
      row({ pPlus2r: 0.2, panelProbs: { quant: 0.1, flow: 7 }, shadowHit2r: false }),
      row({ pPlus2r: 0.6, panelProbs: { quant: 0.3 }, shadowHit2r: true }),
      row({ pPlus2r: 0.9, shadowHit2r: null, shadowOutcome: null }),
    ]);
    expect(cal.find((item) => item.who === 'desk')?.n).toBe(2);
    expect(cal.find((item) => item.who === 'quant')?.n).toBe(2);
    expect(cal.find((item) => item.who === 'flow')).toBeUndefined();
  });
});

describe('laneReport', () => {
  const many = (n: number, over: (i: number) => Partial<LedgerRow>): LedgerRow[] => Array.from({ length: n }, (_, i) => row({ id: `r${i}`, ...over(i) }));

  it('collects below 30 attempts', () => {
    expect(laneReport('tail-campaign', many(29, () => ({ shadowR: -1 }))).verdict).toBe('COLLECT');
  });

  it('stops at 30 attempts when the mean is below -0.4R', () => {
    const report = laneReport('tail-campaign', many(30, () => ({ shadowR: -0.5, pPlus2r: 0.1 })));
    expect(report).toMatchObject({ verdict: 'STOP', attempts: 30 });
    expect(report.reason).toMatch(/below -0.4R/);
  });

  it('stops when the probabilities do not beat the base rate, and collects while probabilities are missing', () => {
    const coin = many(30, (i) => ({ shadowR: 0.5, pPlus2r: 0.5, shadowHit2r: i % 2 === 0 }));
    expect(laneReport('tail-campaign', coin)).toMatchObject({ verdict: 'STOP' });
    const silent = many(30, (i) => ({ shadowR: 0.5, shadowHit2r: i % 2 === 0 }));
    expect(laneReport('tail-campaign', silent)).toMatchObject({ verdict: 'COLLECT', reason: expect.stringMatching(/only 0 of 30 scored/) });
    // Five sharp forecasts cannot carry thirty attempts.
    const few = many(30, (i) => ({ shadowR: 0.5, shadowHit2r: i % 2 === 0, pPlus2r: i < 5 ? (i % 2 === 0 ? 0.9 : 0.1) : null }));
    expect(laneReport('tail-campaign', few)).toMatchObject({ verdict: 'COLLECT', reason: expect.stringMatching(/only 5 of 30 scored/) });
  });

  it('continues with a mean above the floor and sharp probabilities', () => {
    const sharp = many(30, (i) => ({ shadowR: 0.5, pPlus2r: i % 2 === 0 ? 0.8 : 0.1, shadowHit2r: i % 2 === 0 }));
    expect(laneReport('tail-campaign', sharp).verdict).toBe('CONTINUE');
  });

  it('counts an armed row only with its realised R, leaves declined rows out of the attempts, and reads one setup only', () => {
    const report = laneReport('tail-campaign', [
      row({ decision: 'armed', realizedR: 2, shadowR: 1 }),
      row({ decision: 'armed', realizedR: null, shadowR: -5 }),
      row({ decision: 'shadow', shadowR: 0.5 }),
      row({ decision: 'declined', shadowR: 3 }),
      row({ decision: 'shadow', shadowOutcome: 'no_entry', shadowR: null, shadowHit2r: null }),
      row({ decision: 'shadow', shadowOutcome: null, shadowR: null, shadowHit2r: null }),
      row({ setupType: 'event-straddle', shadowR: -9 }),
    ]);
    expect(report.attempts).toBe(2);
    expect(report.meanR).toBeCloseTo(1.25, 10);
    expect(report.taken).toEqual({ n: 1, meanR: 2 });
    expect(report.benchmark.n).toBe(4);
    expect(report.declined).toEqual({ n: 1, meanR: 3 });
    expect(report.open).toBe(1);
  });
});

describe('ledgerRowProblems and parsePanelProbs', () => {
  const valid: NewLedgerRow = {
    setupType: 'tail-campaign', coin: 'BTC', side: 'short', source: 'desk-review', catalyst: 'FOMC cut', catalystAtMs: T0,
    triggerAtMs: T0, entryKind: 'at-trigger', entryPx: 100, stopPx: 105, decision: 'shadow', reason: 'limits not in code',
    pPlus2r: 0.2, panelProbs: { quant: 0.1 }, ladderId: null, notes: null,
  };

  it('accepts a valid row', () => {
    expect(ledgerRowProblems(valid, NOW)).toEqual([]);
  });

  it('names each problem', () => {
    const problems = ledgerRowProblems({ ...valid, coin: 'btc', stopPx: 99, pPlus2r: 1.2, panelProbs: { quant: -1 }, decision: 'armed', reason: ' ', triggerAtMs: NOW + 2 * HOUR_MS }, NOW);
    expect(problems).toHaveLength(7);
  });

  it('parses panel probabilities and refuses a bad pair', () => {
    expect(parsePanelProbs('event=0.2, quant=0.15')).toEqual({ event: 0.2, quant: 0.15 });
    expect(parsePanelProbs('')).toEqual({});
    expect(() => parsePanelProbs('event')).toThrow();
    expect(() => parsePanelProbs('event=')).toThrow();
    expect(() => parsePanelProbs('event=a')).toThrow();
  });
});

describe('triggerHourCandle', () => {
  const Q = HOUR_MS / 4;
  const q = (i: number, o: number, h: number, l: number, close: number): PathCandle => ({ t: T0 + i * Q, o, h, l, c: close });

  it('builds the first candle from the 15m candles at and after the trigger, so an earlier stop does not count', () => {
    // The stop (95) trades in the first quarter. The trigger is at 00:30.
    const quarters = [q(0, 100, 101, 94, 100), q(1, 100, 101, 99, 100), q(2, 100, 102, 99, 101), q(3, 101, 103, 100, 102)];
    const lead = triggerHourCandle(T0 + 2 * Q, quarters);
    expect(lead).toEqual({ t: T0, o: 100, h: 103, l: 99, c: 102 });
    const result = resolveShadowTrade(long({ triggerAtMs: T0 + 2 * Q }), [lead!, flat(1, 102)], NOW);
    expect(result.status).toBe('open');
  });

  it('starts at the 15m candle that holds the trigger, and gives null when a candle is missing', () => {
    const quarters = [q(1, 100, 101, 96, 100), q(2, 100, 102, 99, 101), q(3, 101, 103, 100, 102)];
    expect(triggerHourCandle(T0 + Q + 60_000, quarters)?.l).toBe(96);
    expect(triggerHourCandle(T0 + Q + 60_000, [quarters[0], quarters[2]])).toBeNull();
    expect(triggerHourCandle(T0 + 60_000, quarters)).toBeNull();
  });
});
