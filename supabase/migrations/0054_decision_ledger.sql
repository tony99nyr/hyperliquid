-- 0054_decision_ledger: the desk DECISION LEDGER and shadow log.
--
-- One row for each alert and each eligible setup, taken or not (LADDER_DESK_PLAYBOOK,
-- "Tail lane contract", Measurement). The row holds what the desk knew at the decision:
-- the catalyst, the trigger, the levels, the decision and its reason, and each stated
-- probability that the trade reaches +2R. `skill:decision-ledger resolve` later writes
-- the mechanical shadow result from HL candles, and the realised R of an armed ladder.
--
-- Advisory data. The service role writes it; anon has SELECT only. No row can trade.
-- Not in the realtime publication (low volume).
--
-- Idempotent and re-runnable.

create table if not exists public.decision_ledger (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  -- The ledger setup type, for example 'tail-campaign' or 'event-straddle'.
  setup_type        text not null,
  coin              text not null,
  side              text not null check (side in ('long','short')),
  -- Where the row came from: an alert, a desk review, or a manual entry.
  source            text not null default 'manual',
  catalyst          text not null,
  catalyst_at       timestamptz,
  trigger_at        timestamptz not null,
  -- 'at-trigger': the shadow trade enters at entry_px at trigger_at.
  -- 'resting': the shadow trade enters when a later 1h candle trades through entry_px.
  entry_kind        text not null default 'at-trigger' check (entry_kind in ('at-trigger','resting')),
  entry_px          double precision not null check (entry_px > 0),
  stop_px           double precision not null check (stop_px > 0),
  decision          text not null check (decision in ('armed','declined','shadow')),
  reason            text not null,
  -- The desk's stated probability that the trade reaches +2R before its exit.
  p_plus_2r         double precision check (p_plus_2r >= 0 and p_plus_2r <= 1),
  -- Each panel reviewer's probability of +2R: {"event": 0.2, "quant": 0.15, ...}.
  panel_probs       jsonb not null default '{}'::jsonb,
  -- The armed ladder, when decision = 'armed'.
  ladder_id         uuid references public.ladders (id) on delete set null,
  -- The frozen shadow exit rule and its round-trip cost (fraction of notional).
  shadow_rule       text not null default 'swing4h-v1',
  shadow_cost_frac  double precision not null default 0.0018 check (shadow_cost_frac >= 0),
  -- Shadow result. shadow_outcome is null while the shadow trade is open.
  shadow_outcome    text check (shadow_outcome in ('no_entry','stopped','time_exit')),
  shadow_entry_at   timestamptz,
  shadow_exit_at    timestamptz,
  shadow_exit_px    double precision,
  shadow_r          double precision,
  shadow_mfe_r      double precision,
  shadow_hit_2r     boolean,
  -- Realised R of the armed ladder (from ladder_outcomes), when it resolved.
  realized_r        double precision,
  resolved_at       timestamptz,
  notes             text
);

create index if not exists decision_ledger_setup_idx on public.decision_ledger (setup_type, trigger_at desc);
create index if not exists decision_ledger_open_idx on public.decision_ledger (trigger_at) where resolved_at is null;

alter table public.decision_ledger enable row level security;
drop policy if exists "anon read decision_ledger" on public.decision_ledger;
create policy "anon read decision_ledger" on public.decision_ledger for select to anon using (true);
revoke all on public.decision_ledger from anon, authenticated;
grant select on public.decision_ledger to anon;
-- No INSERT/UPDATE/DELETE policy: writes are service-role only (the 0013 lesson).
