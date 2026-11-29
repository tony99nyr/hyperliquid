import { describe, expect, it } from 'vitest';
import { STANCE_OUTAGE_ALERT_AFTER_MS, parseStanceOutageStatus, stanceOutageStep } from '@/lib/ladder/trend-stance-outage-business-logic';

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

describe('stanceOutageStep', () => {
  it('waits one debounce window before the outage alert', () => {
    expect(stanceOutageStep('ok', null, true, true, NOW)).toEqual({ next: 'failing', keepSince: false, alert: null });
    expect(stanceOutageStep('failing', NOW - STANCE_OUTAGE_ALERT_AFTER_MS + 1, true, true, NOW)).toBeNull();
    expect(stanceOutageStep('failing', NOW - STANCE_OUTAGE_ALERT_AFTER_MS, true, true, NOW)).toEqual({ next: 'unreadable', keepSince: true, alert: 'down' });
    expect(stanceOutageStep('unreadable', NOW - 3_600_000, true, true, NOW)).toBeNull();
  });

  it('treats an unparseable start time as old and alerts', () => {
    expect(stanceOutageStep('failing', null, true, true, NOW)?.alert).toBe('down');
  });

  it('sends a recovery alert only after an outage alert went out', () => {
    expect(stanceOutageStep('unreadable', NOW, false, true, NOW)).toEqual({ next: 'ok', keepSince: false, alert: 'up' });
    expect(stanceOutageStep('failing', NOW, false, true, NOW)).toEqual({ next: 'ok', keepSince: false, alert: null });
    expect(stanceOutageStep('ok', NOW, false, true, NOW)).toBeNull();
  });

  it('resets to ok when no trend ladder is armed, closing an alerted outage', () => {
    expect(stanceOutageStep('failing', NOW, false, false, NOW)).toEqual({ next: 'ok', keepSince: false, alert: null });
    expect(stanceOutageStep('unreadable', NOW, false, false, NOW)).toEqual({ next: 'ok', keepSince: false, alert: 'closed' });
    expect(stanceOutageStep('ok', NOW, false, false, NOW)).toBeNull();
  });

  it('reads an unknown status as ok', () => {
    expect(parseStanceOutageStatus(null)).toBe('ok');
    expect(parseStanceOutageStatus('unreadable')).toBe('unreadable');
  });
});
