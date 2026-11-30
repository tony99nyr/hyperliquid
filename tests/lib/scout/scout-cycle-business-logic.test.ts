/**
 * parseScoutDecision — the headless contract's strict gate (malformed NEVER trades).
 * The propose kind is the STEWARD lane: a page + log, never an execution.
 */
import { describe, it, expect } from 'vitest';
import { parseScoutDecision, snapshotEvents } from '@/lib/scout/scout-cycle-business-logic';

describe('parseScoutDecision — propose (steward lane, never executes)', () => {
  it('accepts a well-formed proposal and clips lengths', () => {
    const r = parseScoutDecision(JSON.stringify({ action: 'propose', title: 'T'.repeat(200), body: 'B'.repeat(2000), coin: 'hype' }));
    expect(r.kind).toBe('propose');
    if (r.kind === 'propose') {
      expect(r.title.length).toBeLessThanOrEqual(120);
      expect(r.body.length).toBeLessThanOrEqual(1200);
      expect(r.coin).toBe('HYPE');
    }
  });

  it('a propose CARRYING open/close fields STAYS a propose — can never route to execution', () => {
    const r = parseScoutDecision(JSON.stringify({
      action: 'propose', title: 't', body: 'b', coin: 'BTC',
      side: 'buy', riskUsd: 400, stopFrac: 0.02, thesis: 'x', sessionId: 'live-xyz', fraction: 1,
    }));
    expect(r.kind).toBe('propose'); // the kind check runs BEFORE open/close parsing
  });

  it('rejects proposals without a title or body (a page must carry substance)', () => {
    expect(parseScoutDecision(JSON.stringify({ action: 'propose', body: 'x' })).kind).toBe('error');
    expect(parseScoutDecision(JSON.stringify({ action: 'propose', title: 'x' })).kind).toBe('error');
  });
});

describe('parseScoutDecision — close (session resolved by coin when omitted)', () => {
  it('accepts a close WITHOUT sessionId (headless model has coin, not session)', () => {
    const r = parseScoutDecision(JSON.stringify({ action: 'close', coin: 'SOL', note: 'target hit' }));
    expect(r.kind).toBe('close');
    if (r.kind !== 'close') return;
    expect(r.args.exit).toBe(true);
    expect(r.args.coin).toBe('SOL');
    expect('session' in r.args).toBe(false); // resolved downstream by (coin, active paper session)
    expect(r.args.note).toBe('target hit');
  });

  it('passes an explicit sessionId through when supplied', () => {
    const r = parseScoutDecision(JSON.stringify({ action: 'close', coin: 'SOL', sessionId: 'abc', fraction: 0.5 }));
    expect(r.kind).toBe('close');
    if (r.kind !== 'close') return;
    expect(r.args.session).toBe('abc');
    expect(r.args.fraction).toBe('0.5');
  });

  it('still requires a coin', () => {
    expect(parseScoutDecision(JSON.stringify({ action: 'close', sessionId: 'abc' })).kind).toBe('error');
  });
});

describe('snapshotEvents — the snapshot lists every event that gates entries', () => {
  const H = 3_600_000;
  const print = Date.parse('2026-11-25T13:30:00Z');
  const events = [
    { name: 'PCE', atIso: '2026-11-25T13:30:00Z', note: 'Awareness only (catalyst-class study).' },
    { name: 'FOMC', atIso: '2026-12-09T19:00:00Z' },
  ];

  it('marks entryBlackout from 48h before the print, also for an awareness-only event', () => {
    expect(snapshotEvents(print - 48 * H, events)[0]).toMatchObject({ name: 'PCE', hoursOut: 48, entryBlackout: true });
    expect(snapshotEvents(print - 48 * H - 1, events)[0]).toMatchObject({ name: 'PCE', entryBlackout: false });
  });

  it('keeps a print listed, with entryBlackout, for the 4h post-print window of the executor', () => {
    expect(snapshotEvents(print + H, events)[0]).toMatchObject({ name: 'PCE', hoursOut: -1, entryBlackout: true });
    expect(snapshotEvents(print + 4 * H, events).map((e) => e.name)).toEqual([]);
  });

  it('drops an event past the horizon', () => {
    expect(snapshotEvents(print - 24 * H, events).map((e) => e.name)).toEqual(['PCE']);
  });
});
