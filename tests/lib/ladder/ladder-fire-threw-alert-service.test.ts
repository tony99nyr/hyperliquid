/**
 * Pins the thrown-fire Discord line: it names the ladder and the rung, sends once per
 * rung per 30 min, and a failed send leaves the rung due on the next tick.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/infrastructure/notify/discord-notify', () => ({ sendDiscord: vi.fn(async () => true) }));

import { sendDiscord } from '@/lib/infrastructure/notify/discord-notify';
import { alertThrownFires, clearFireThrewAlerts } from '@/lib/ladder/ladder-fire-threw-alert-service';

const fire = { ladderId: 'ladder-1-uuid', ladderTitle: 'ETH trend-follow 8h', rungId: 'rung-1-uuid', error: 'env invalid' };
const MIN = 60_000;

beforeEach(() => {
  vi.clearAllMocks();
  clearFireThrewAlerts();
  vi.mocked(sendDiscord).mockResolvedValue(true);
});

describe('alertThrownFires', () => {
  it('names the ladder and the rung, on the guard channel', async () => {
    await alertThrownFires([fire], 0);
    const [msg, user] = vi.mocked(sendDiscord).mock.calls[0];
    expect(msg).toContain('ladder ladder-1 "ETH trend-follow 8h" rung rung-1-u: env invalid');
    expect(user).toBe('HL Ladder Guard');
  });

  it('sends nothing for no thrown fire', async () => {
    await alertThrownFires([], 0);
    expect(sendDiscord).not.toHaveBeenCalled();
  });

  it('sends once per rung per 30 min, and retries a failed send on the next tick', async () => {
    vi.mocked(sendDiscord).mockResolvedValueOnce(false);
    await alertThrownFires([fire], 0);
    await alertThrownFires([fire], 1 * MIN);
    await alertThrownFires([fire], 2 * MIN);
    expect(sendDiscord).toHaveBeenCalledTimes(2);
    await alertThrownFires([fire], 31 * MIN);
    expect(sendDiscord).toHaveBeenCalledTimes(3);
  });

  it('names every due rung, five to a message', async () => {
    const six = Array.from({ length: 6 }, (_, n) => ({ ...fire, rungId: `rung-${n}-uuid` }));
    await alertThrownFires(six, 0);
    const msgs = vi.mocked(sendDiscord).mock.calls.map((c) => String(c[0]));
    expect(msgs).toHaveLength(2);
    expect(msgs[1]).toContain('rung rung-5-u');
  });

  it('never throws when the send throws', async () => {
    vi.mocked(sendDiscord).mockRejectedValueOnce(new Error('boom'));
    await expect(alertThrownFires([fire], 0)).resolves.toBeUndefined();
  });
});
