/**
 * Pins the retention sweep: which tables it prunes, at which age, and the marker rows it
 * keeps. A wrong window deletes history that a reader still needs.
 */

import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/cockpit/supabase-server', () => ({ getServiceRoleClient: () => { throw new Error('not used'); } }));

import { pruneCockpitHistory } from '@/lib/cockpit/history-prune-service';

const NOW = Date.parse('2026-12-05T03:10:00Z');
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

interface Sweep { table: string; column?: string; cutoff?: string; kept: string[] }

function fakeClient(failTable?: string): { client: SupabaseClient; sweeps: Sweep[] } {
  const sweeps: Sweep[] = [];
  const client = {
    from: (table: string) => ({
      delete: () => {
        const sweep: Sweep = { table, kept: [] };
        sweeps.push(sweep);
        const query = {
          lt: (column: string, cutoff: string) => { sweep.column = column; sweep.cutoff = cutoff; return query; },
          neq: (column: string, value: string) => { sweep.kept.push(`${column}:${value}`); return query; },
          then: (resolve: (result: { error: { message: string } | null }) => void) => resolve({ error: table === failTable ? { message: 'db down' } : null }),
        };
        return query;
      },
    }),
  } as unknown as SupabaseClient;
  return { client, sweeps };
}

describe('pruneCockpitHistory', () => {
  it('deletes each history table past its own window, on its own time column', async () => {
    const { client, sweeps } = fakeClient();
    await pruneCockpitHistory(client, NOW);
    expect(sweeps).toEqual([
      { table: 'pnl', column: 'created_at', cutoff: daysAgo(60), kept: [] },
      { table: 'health_snapshots', column: 'created_at', cutoff: daysAgo(30), kept: [] },
      { table: 'rubric_scores', column: 'computed_at', cutoff: daysAgo(30), kept: [] },
      { table: 'market_snapshots', column: 'captured_at', cutoff: daysAgo(60), kept: [] },
      { table: 'analysis_log', column: 'created_at', cutoff: daysAgo(60), kept: ['source:liq-alert-armed'] },
      { table: 'position_reviews', column: 'computed_at', cutoff: daysAgo(60), kept: [] },
    ]);
  });

  it('still sweeps every other table when one delete fails, then throws and names the table', async () => {
    const { client, sweeps } = fakeClient('market_snapshots');
    await expect(pruneCockpitHistory(client, NOW)).rejects.toThrow('pruneCockpitHistory failed: market_snapshots: db down');
    expect(sweeps.map((sweep) => sweep.table)).toEqual(['pnl', 'health_snapshots', 'rubric_scores', 'market_snapshots', 'analysis_log', 'position_reviews']);
  });
});
