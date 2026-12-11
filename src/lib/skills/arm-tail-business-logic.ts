/**
 * arm-tail: PURE gate for an agent arm of a tail-lane ladder (ADR-0010).
 *
 * The operator pre-authorised the desk agent to arm a tail-lane ladder when every check
 * here passes. Each input is a fact that the script read. A fact that did not read is a
 * problem: the gate fails closed.
 */

import { tailLaneOf, TAIL_SETUP_TYPE } from '@/lib/ladder/tail-lane-business-logic';

/** The four panel seats. Each one states a probability of +2R before an agent arm. */
export const PANEL_SEATS = ['event', 'technical', 'quant', 'flow'] as const;

/** Other names that the ledger accepts for a seat. */
const SEAT_ALIASES: Record<string, string> = { tech: 'technical' };

export interface AgentArmLedgerRow {
  setupType: string;
  coin: string;
  side: string;
  decision: string;
  resolvedAt: string | null;
  /** When the row was written (ISO). */
  createdAt: string;
  panelProbs: Record<string, number>;
}

export interface AgentArmInput {
  ladder: { title: string; status: string; mode: string; author: string; archivedAt: string | null; updatedAt: string };
  /** LADDER_LIVE_ENABLED of the deployment that runs the gate. */
  liveEnabled: boolean;
  /** Decision ledger rows linked to this ladder. Null when the ledger did not read. */
  ledgerRows: AgentArmLedgerRow[] | null;
  /** Warnings of the arm validation that the cockpit arm route also runs. */
  armWarnings: string[];
  /** Hard blockers of the review-ladder scorecard. Null when the review did not run. */
  reviewBlockers: string[] | null;
  /** Entry rungs whose gate the mark or the last completed 15m close already meets, and
   *  entry rungs with a gate that is not a price gate. Null when the mark or the candle
   *  of a coin did not read. */
  instantFire: string[] | null;
  /** True when the funding of every coin read. The loss cap needs the funding carry. */
  fundingRead: boolean;
  /** True when the live equity read. The review sizes the loss against it. */
  equityRead: boolean;
  /** Titles of other armed tail-lane ladders. Null when the ladders did not read. */
  otherArmedTail: string[] | null;
}

/** The panel seats with no valid probability in the row. */
export function missingPanelSeats(panelProbs: Record<string, number>): string[] {
  const seats = new Set<string>();
  for (const [key, value] of Object.entries(panelProbs)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) continue;
    const seat = key.trim().toLowerCase();
    seats.add(SEAT_ALIASES[seat] ?? seat);
  }
  return PANEL_SEATS.filter((seat) => !seats.has(seat));
}

/** Problems that bar an agent arm. An empty list means the agent may arm the ladder. */
export function agentArmProblems(input: AgentArmInput): string[] {
  const problems: string[] = [];
  const { ladder } = input;
  if (!tailLaneOf(ladder.title)) problems.push('The ladder is not a tail-lane ladder. The agent arms tail-lane ladders only.');
  if (ladder.status !== 'draft') problems.push(`The ladder is '${ladder.status}'. Only a draft can be armed.`);
  if (ladder.archivedAt) problems.push('The ladder is archived.');
  if (ladder.mode !== 'live') problems.push(`The ladder mode is '${ladder.mode}'. A ladder is always live.`);
  if (ladder.author !== 'operator') problems.push('Only an operator-authored ladder can be armed.');

  if (!input.liveEnabled) problems.push('LIVE ladders are disabled (LADDER_LIVE_ENABLED off).');

  if (input.ledgerRows == null) problems.push('The decision ledger did not read.');
  else {
    const open = input.ledgerRows.filter((row) => row.decision === 'armed' && row.resolvedAt == null);
    if (open.length !== 1) problems.push(`The ledger needs exactly one open 'armed' row linked to this ladder (found ${open.length}).`);
    else {
      const row = open[0];
      const lane = tailLaneOf(ladder.title);
      if (row.setupType !== TAIL_SETUP_TYPE) problems.push(`The ledger row has the setup type '${row.setupType}', not '${TAIL_SETUP_TYPE}'.`);
      if (lane && (row.coin.toUpperCase() !== lane.coin || row.side !== lane.side)) problems.push(`The ledger row is ${row.coin} ${row.side}, but the ladder is ${lane.coin} ${lane.side}.`);
      // A row older than the last edit of the ladder holds a panel read of other prices.
      const rowMs = Date.parse(row.createdAt);
      const editMs = Date.parse(ladder.updatedAt);
      if (!Number.isFinite(rowMs) || !Number.isFinite(editMs) || rowMs < editMs) problems.push('The ladder changed after the ledger row was written. Draft a new ladder, run the panel on it and write its row.');
      const missing = missingPanelSeats(row.panelProbs);
      if (missing.length > 0) problems.push(`The ledger row has no panel probability for: ${missing.join(', ')}.`);
    }
  }

  for (const warning of input.armWarnings) problems.push(`Arm validation: ${warning}`);

  if (!input.fundingRead) problems.push('The funding did not read, so the loss cap has no funding carry.');
  if (!input.equityRead) problems.push('The live equity did not read.');

  if (input.reviewBlockers == null) problems.push('The review-ladder scorecard did not run.');
  else for (const blocker of input.reviewBlockers) problems.push(`review-ladder blocker: ${blocker}`);

  if (input.instantFire == null) problems.push('A mark or a completed 15m candle did not read, so the instant-fire check did not run.');
  else for (const hit of input.instantFire) problems.push(`Entry gate: ${hit}. The agent arms only a price gate that is not met yet.`);

  if (input.otherArmedTail == null) problems.push('The armed ladders did not read.');
  else for (const title of input.otherArmedTail) problems.push(`Another tail-lane ladder is armed: "${title}". One campaign at a time.`);

  return problems;
}
