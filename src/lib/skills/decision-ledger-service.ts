/**
 * Decision ledger persistence (SERVICE ROLE, server-only). Table: `decision_ledger`
 * (migration 0054). Advisory data: no function here touches a ladder or an order.
 */

import 'server-only';
import { getServiceRoleClient } from '@/lib/cockpit/supabase-server';
import type { LedgerRow, NewLedgerRow, ShadowInput, ShadowResult } from './decision-ledger-business-logic';

const TABLE = 'decision_ledger';

export interface StoredLedgerRow extends LedgerRow {
  catalyst: string;
  reason: string;
  ladderId: string | null;
  shadow: ShadowInput;
  resolvedAt: string | null;
  /** When the row was written (ISO). */
  createdAt: string;
}

interface DbRow {
  id: string; created_at: string; setup_type: string; coin: string; side: 'long' | 'short'; decision: LedgerRow['decision'];
  catalyst: string; reason: string; trigger_at: string; entry_kind: ShadowInput['entryKind'];
  entry_px: number; stop_px: number; p_plus_2r: number | null; panel_probs: Record<string, number> | null;
  ladder_id: string | null; shadow_cost_frac: number; shadow_outcome: LedgerRow['shadowOutcome'];
  shadow_r: number | null; shadow_hit_2r: boolean | null; realized_r: number | null; resolved_at: string | null;
}

function fromDb(r: DbRow): StoredLedgerRow {
  const triggerAtMs = Date.parse(r.trigger_at);
  return {
    id: r.id, setupType: r.setup_type, coin: r.coin, side: r.side, decision: r.decision,
    catalyst: r.catalyst, reason: r.reason, triggerAtMs, pPlus2r: r.p_plus_2r,
    panelProbs: r.panel_probs ?? {}, ladderId: r.ladder_id, shadowOutcome: r.shadow_outcome,
    shadowR: r.shadow_r, shadowHit2r: r.shadow_hit_2r, realizedR: r.realized_r, resolvedAt: r.resolved_at,
    createdAt: r.created_at,
    shadow: { side: r.side, entryKind: r.entry_kind, entryPx: Number(r.entry_px), stopPx: Number(r.stop_px), triggerAtMs, costFrac: Number(r.shadow_cost_frac) },
  };
}

const iso = (ms: number | null): string | null => (ms == null ? null : new Date(ms).toISOString());

export async function insertLedgerRow(row: NewLedgerRow): Promise<string> {
  const { data, error } = await getServiceRoleClient().from(TABLE).insert({
    setup_type: row.setupType, coin: row.coin, side: row.side, source: row.source,
    catalyst: row.catalyst, catalyst_at: iso(row.catalystAtMs), trigger_at: iso(row.triggerAtMs),
    entry_kind: row.entryKind, entry_px: row.entryPx, stop_px: row.stopPx, decision: row.decision,
    reason: row.reason, p_plus_2r: row.pPlus2r, panel_probs: row.panelProbs, ladder_id: row.ladderId, notes: row.notes,
  }).select('id').single();
  if (error) throw new Error(`decision_ledger insert failed: ${error.message}`);
  return (data as { id: string }).id;
}

/** Every ledger row linked to one ladder. THROWS when the read fails or may be incomplete. */
export async function listLedgerRowsForLadder(ladderId: string): Promise<StoredLedgerRow[]> {
  const limit = 50;
  const { data, error } = await getServiceRoleClient().from(TABLE).select('*').eq('ladder_id', ladderId).limit(limit);
  if (error) throw new Error(`decision_ledger read failed: ${error.message}`);
  if ((data ?? []).length >= limit) throw new Error('decision_ledger read failed: too many rows for one ladder');
  return ((data ?? []) as DbRow[]).map(fromDb);
}

export async function listLedgerRows(setupType?: string): Promise<StoredLedgerRow[]> {
  let query = getServiceRoleClient().from(TABLE).select('*').order('trigger_at', { ascending: true }).limit(2000);
  if (setupType) query = query.eq('setup_type', setupType);
  const { data, error } = await query;
  if (error) throw new Error(`decision_ledger read failed: ${error.message}`);
  return ((data ?? []) as DbRow[]).map(fromDb);
}

/** Write a resolved shadow result. Guarded on `resolved_at is null`, so a row resolves once. */
export async function saveShadowResult(id: string, result: ShadowResult): Promise<void> {
  if (result.status !== 'resolved') throw new Error('saveShadowResult: the shadow trade is not resolved');
  const { error } = await getServiceRoleClient().from(TABLE).update({
    shadow_outcome: result.outcome, shadow_entry_at: iso(result.entryAtMs), shadow_exit_at: iso(result.exitAtMs),
    shadow_exit_px: result.exitPx, shadow_r: result.r, shadow_mfe_r: result.mfeR, shadow_hit_2r: result.hit2r,
    resolved_at: new Date().toISOString(),
  }).eq('id', id).is('resolved_at', null);
  if (error) throw new Error(`decision_ledger shadow update failed: ${error.message}`);
}

/** Realised R of closed ladders (won, lost or scratch) from the outcome ledger. */
export async function realisedRByLadder(ladderIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ladderIds.length === 0) return out;
  const { data, error } = await getServiceRoleClient().from('ladder_outcomes')
    .select('ladder_id, realized_r, outcome').in('ladder_id', ladderIds).in('outcome', ['won', 'lost', 'scratch']);
  if (error) throw new Error(`ladder_outcomes read failed: ${error.message}`);
  for (const r of (data ?? []) as Array<{ ladder_id: string; realized_r: number | null }>) {
    if (r.realized_r != null && Number.isFinite(Number(r.realized_r))) out.set(r.ladder_id, Number(r.realized_r));
  }
  return out;
}

export async function saveRealisedR(id: string, realisedR: number): Promise<void> {
  const { error } = await getServiceRoleClient().from(TABLE).update({ realized_r: realisedR }).eq('id', id).is('realized_r', null);
  if (error) throw new Error(`decision_ledger realised R update failed: ${error.message}`);
}
