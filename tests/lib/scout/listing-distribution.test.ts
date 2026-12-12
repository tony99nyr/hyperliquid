import { describe, it, expect } from 'vitest';
import {
  LANE,
  START,
  listingCard,
  updateDrafts,
  type Draft,
  type ListingEvidence,
} from '@/lib/scout/listing-distribution-business-logic';
import { REGISTERED_LANES } from '@/lib/scout/scout-execution-guard';
import { registeredLaneBar } from '@/lib/scout/scout-lane-bars-business-logic';
import previous from '../../../data/scout/lane-bars-v1.1.0.json';
import current from '../../../data/scout/lane-bars-v1.2.0.json';

const hour = 3600000;
const day = 24 * hour;
const decision = START + day;
const entry = decision + 4 * hour;
const feed = ['Z', 'B', 'C', 'A'].map((coin) => ({ coin, firstFunding: START + hour }));
const draft = updateDrafts([], feed, new Map(), decision).drafts[0];

function closed(i: number, net: number): Draft {
  const at = entry + i * 20 * day;
  const base = { at: at + day, net, funding: 0, stopped: false, fill: 100, close: 95 };
  return { ...draft, coin: 'C' + i, entry: at, result: { base, harsh: { ...base, net: net - 3 } } };
}

describe('Listing paper drafts', () => {
  it('keeps all earlier bars intact and cannot open via scout:trade', () => {
    expect(current).toMatchObject(previous);
    expect(REGISTERED_LANES.has(LANE)).toBe(false);
    expect(registeredLaneBar(LANE)?.clusterCheck).toEqual({ windowDays: 28, multiplier: 0.7 });
  });
  it('requires a new listing in the four hours before entry and never backfills', () => {
    const old = { coin: 'OLD', firstFunding: START - hour };
    expect(updateDrafts([], feed, new Map(), decision - 1).drafts).toHaveLength(0);
    const r = updateDrafts([], [old, ...feed], new Map(), decision);
    expect(r.card.pending).toBe(3);
    expect(r.drafts[0]).toMatchObject({ entry, due: entry + 6 * day, coin: 'A', status: 'draft' });
    expect(r.drafts[3]).toMatchObject({ coin: 'Z', status: 'cap' });
    expect(updateDrafts(r.drafts, feed, new Map(), decision + hour).drafts).toEqual(r.drafts);
    expect(updateDrafts([], feed, new Map(), entry).drafts.every((d) => d.status === 'missed')).toBe(true);
  });
  it('ignores a partial high, fails closed on missing funding and freezes the final result', () => {
    const data: ListingEvidence = {
      bars: new Map([[entry, { open: 100, high: 130, volume: 30 }]]),
      rates: new Map(),
    };
    const batch = new Map([['A', data]]);
    expect(updateDrafts([draft], [], batch, entry + hour).card.pending).toBe(1);
    expect(() => updateDrafts([draft], [], batch, entry + 4 * hour)).toThrow(/settlement/);
    for (let h = 1; h <= 4; h++) data.rates.set(entry + h * hour, h === 1 ? -0.01 : 0.01);
    const r = updateDrafts([draft], [], batch, entry + 4 * hour);
    expect(r.card.net).toBeLessThan(-32);
    expect(r.card.stress).toBeLessThan(r.card.net);
    expect(r.card.count).toBe(1);
    expect(updateDrafts(r.drafts, [], new Map(), entry + day)).toEqual(r);
  });
  it('does not undo a kill after a later win, even if both arrive in one scan', () => {
    const bad = Array.from({ length: 15 }, (_, i) => closed(i, -1));
    expect(listingCard([...bad, closed(15, 100)], START + 320 * day).verdict).toBe('kill');
    const newFeed = [{ coin: 'NEXT', firstFunding: START + 319 * day }];
    expect(updateDrafts(bad, newFeed, new Map(), START + 320 * day).drafts.at(-1)?.status).toBe('halt');
    expect(listingCard(bad.slice(0, 6), START + 364 * day).verdict).toBe('collect');
    expect(listingCard(bad.slice(0, 6), START + 365 * day).verdict).toBe('kill');
  });
  it('requires the cluster haircut and harsh result, with a finite collection window', () => {
    const sample = Array.from({ length: 30 }, (_, i) => closed(i, 12));
    expect(listingCard(sample, START + 700 * day).verdict).toBe('review');
    const crowded = sample.map((d) => ({ ...d, entry }));
    expect(listingCard(crowded, START + 700 * day).verdict).toBe('kill');
    sample[0].result!.harsh.net = -500;
    expect(listingCard(sample, START + 700 * day).verdict).toBe('kill');
    expect(listingCard([], START + 730 * day).verdict).toBe('insufficient');
  });
});
