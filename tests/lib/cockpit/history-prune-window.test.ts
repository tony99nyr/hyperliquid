/**
 * Pins the daily prune window: one UTC hour, so a late tick cannot lose the day's sweep.
 * A window
 * that never opens lets the history tables grow past the database quota again.
 */

import { describe, it, expect } from 'vitest';
import { isDailyPruneWindow } from '@/lib/cockpit/history-prune-service';

describe('isDailyPruneWindow', () => {
  it('opens for the hour from 03:00 UTC only', () => {
    expect(isDailyPruneWindow(new Date('2026-12-06T03:00:00Z'))).toBe(true);
    expect(isDailyPruneWindow(new Date('2026-12-06T03:59:59Z'))).toBe(true);
    expect(isDailyPruneWindow(new Date('2026-12-06T04:00:00Z'))).toBe(false);
    expect(isDailyPruneWindow(new Date('2026-12-06T02:59:59Z'))).toBe(false);
    expect(isDailyPruneWindow(new Date('2026-12-06T15:05:00Z'))).toBe(false);
  });
});
