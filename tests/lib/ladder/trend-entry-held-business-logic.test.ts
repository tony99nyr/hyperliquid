import { describe, expect, it } from 'vitest';
import { HELD_KEYS_MAX, HELD_LINES_MAX, isNotedHoldReason, parseHeldKeys, planHeldAlert, type HeldEntry } from '@/lib/ladder/trend-entry-held-business-logic';

const entry = (over: Partial<HeldEntry> = {}): HeldEntry => ({
  ladderId: 'abcdef12-ladder', ladderTitle: 'ETH trend-follow 8h', rungId: 'r1', coin: 'ETH', action: 'open', reason: 'trend-entry-overrun', ...over,
});

describe('planHeldAlert', () => {
  it('alerts the first hold of a rung for a reason, once', () => {
    const first = planHeldAlert([entry()], []);
    expect(first.message).toContain('abcdef12');
    expect(first.message).toContain('past a later rung');
    expect(first.keys).toEqual(['r1:trend-entry-overrun']);
    expect(planHeldAlert([entry()], first.keys).message).toBeNull();
  });

  it('alerts the same rung again for a new reason', () => {
    const plan = planHeldAlert([entry({ reason: 'trend-stance-flipped' })], ['r1:trend-entry-overrun']);
    expect(plan.message).toContain('left bullish');
    expect(plan.keys).toEqual(['r1:trend-entry-overrun', 'r1:trend-stance-flipped']);
  });

  it('notes no unreadable or absent stance (the flip guard sends the debounced outage alert) and no other skip', () => {
    expect(['trend-stance-flipped', 'trend-entry-overrun'].every(isNotedHoldReason)).toBe(true);
    expect(isNotedHoldReason('trend-stance-unreadable')).toBe(false);
    expect(isNotedHoldReason('trend-stance-absent')).toBe(false);
    expect(isNotedHoldReason('toString')).toBe(false);
    expect(isNotedHoldReason('book-heat-exceeded')).toBe(false);
    expect(isNotedHoldReason(null)).toBe(false);
  });

  it('sends one line per rung when one tick holds the same rung twice', () => {
    expect(planHeldAlert([entry(), entry()], []).message?.split('\n')).toHaveLength(2); // header plus one line
  });

  it('strips markdown and links from the title', () => {
    const plan = planHeldAlert([entry({ ladderTitle: 'ETH trend-follow **x** [y](https://z.example)\nmore' })], []);
    expect(plan.message).not.toMatch(/\*\*|\]\(|https:\/\//);
  });

  it('sends at most HELD_LINES_MAX lines under the Discord cut, and stores only their keys', () => {
    const many = Array.from({ length: HELD_LINES_MAX + 3 }, (_, i) => entry({ rungId: `r${i}`, ladderTitle: 'X'.repeat(200) }));
    const first = planHeldAlert(many, []);
    expect(first.message!.length).toBeLessThan(1800);
    expect(first.keys).toHaveLength(HELD_LINES_MAX);
    const second = planHeldAlert(many, first.keys);
    expect(second.message?.split('\n')).toHaveLength(1 + 3);
    expect(planHeldAlert(many, second.keys).message).toBeNull();
  });

  it('never evicts a key that is still held, even past the cap', () => {
    const held = Array.from({ length: HELD_KEYS_MAX + 1 }, (_, i) => entry({ rungId: `h${i}` }));
    const alerted = held.map((h) => `${h.rungId}:trend-entry-overrun`);
    const plan = planHeldAlert([...held, entry({ rungId: 'new' })], ['gone:trend-entry-overrun', ...alerted]);
    expect(plan.keys).toEqual([...alerted, 'new:trend-entry-overrun']);
  });

  it('keeps only the newest keys', () => {
    const old = Array.from({ length: HELD_KEYS_MAX }, (_, i) => `old-${i}:trend-entry-overrun`);
    const plan = planHeldAlert([entry()], old);
    expect(plan.keys).toHaveLength(HELD_KEYS_MAX);
    expect(plan.keys.at(-1)).toBe('r1:trend-entry-overrun');
    expect(plan.keys).not.toContain('old-0:trend-entry-overrun');
  });
});

describe('parseHeldKeys', () => {
  it('reads a stored list and treats a bad value as empty', () => {
    expect(parseHeldKeys('["a","b",3]')).toEqual(['a', 'b']);
    expect(parseHeldKeys('not json')).toEqual([]);
    expect(parseHeldKeys('{"a":1}')).toEqual([]);
    expect(parseHeldKeys(null)).toEqual([]);
  });
});
