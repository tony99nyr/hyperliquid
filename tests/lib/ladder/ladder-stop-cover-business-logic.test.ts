import { describe, it, expect } from 'vitest';
import { fullCoverStopPx, redundantStopOids, stopMoveReducesRisk } from '@/lib/ladder/ladder-stop-cover-business-logic';

const row = (oid: number, triggerPx: number, sz: number, isPositionTpsl = false) => ({ oid, triggerPx, sz, isPositionTpsl });

describe('fullCoverStopPx', () => {
  it('is the widest row that the position needs, walking from the tightest (long)', () => {
    // Position 16: a base stop of 12 at 104 and an add stop of 4 at 103.
    expect(fullCoverStopPx('long', [row(1, 104, 12), row(2, 103, 4)], 16)).toBe(103);
    // A full-size stop at 111 covers alone; the stale rows below it do not matter.
    expect(fullCoverStopPx('long', [row(3, 111, 16), row(1, 104, 12), row(2, 103, 4)], 16)).toBe(111);
  });

  it('mirrors for a short', () => {
    expect(fullCoverStopPx('short', [row(1, 96, 12), row(2, 97, 4)], 16)).toBe(97);
    expect(fullCoverStopPx('short', [row(3, 90, 16), row(1, 96, 12)], 16)).toBe(90);
  });

  it('is null when part of the position has no stop, and for no rows', () => {
    expect(fullCoverStopPx('long', [row(1, 104, 12)], 16)).toBeNull();
    expect(fullCoverStopPx('long', [], 16)).toBeNull();
  });

  it('counts a size-0 position-attached stop as full cover', () => {
    expect(fullCoverStopPx('long', [row(1, 104, 0, true)], 16)).toBe(104);
  });
});

describe('stopMoveReducesRisk', () => {
  it('judges against the full-cover price, not the first row', () => {
    const rows = [row(2, 103, 4), row(1, 104, 12)];
    expect(stopMoveReducesRisk('long', rows, 16, 103.5)).toBe(true); // lifts the add's part
    expect(stopMoveReducesRisk('long', rows, 16, 103)).toBe(false);
    expect(stopMoveReducesRisk('long', rows, 16, 102)).toBe(false);
    expect(stopMoveReducesRisk('short', [row(1, 96, 16)], 16, 95)).toBe(true);
    expect(stopMoveReducesRisk('short', [row(1, 96, 16)], 16, 97)).toBe(false);
  });

  it('a full-size stop always reduces risk when part of the position is uncovered', () => {
    expect(stopMoveReducesRisk('long', [row(1, 104, 12)], 16, 90)).toBe(true);
    expect(stopMoveReducesRisk('long', [], 16, 90)).toBe(true);
  });
});

describe('redundantStopOids', () => {
  it('lists every row that is not tighter than the new stop, and keeps a tighter partial row', () => {
    const rows = [row(1, 104, 12), row(2, 103, 4), row(3, 112, 2), row(2, 103, 4)];
    expect(redundantStopOids('long', rows, 111).sort()).toEqual([1, 2]);
    expect(redundantStopOids('long', rows, 104)).toEqual([1, 2]); // an equal row is redundant
    expect(redundantStopOids('short', [row(1, 96, 12), row(2, 89, 4)], 90)).toEqual([1]);
  });
});
