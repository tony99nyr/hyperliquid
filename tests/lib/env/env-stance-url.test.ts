/**
 * Pins that a malformed optional stance URL never makes validateEnv throw: the
 * throw would take every caller down, the ladder watcher included.
 */
import { describe, expect, it } from 'vitest';
import { validateEnv } from '@/lib/env/env';

describe('validateEnv IAMROSSI_STANCE_URL', () => {
  it('accepts a malformed URL and leaves the check to the stance reader', () => {
    const source = { IAMROSSI_STANCE_URL: 'not a url' } as unknown as NodeJS.ProcessEnv;
    expect(validateEnv(source).IAMROSSI_STANCE_URL).toBe('not a url');
  });
});
