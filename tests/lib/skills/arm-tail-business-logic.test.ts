import { describe, it, expect } from 'vitest';
import { agentArmProblems, missingPanelSeats, type AgentArmInput, type AgentArmLedgerRow } from '@/lib/skills/arm-tail-business-logic';

const panel = { event: 0.2, tech: 0.15, quant: 0.2, flow: 0.17 };
const row = (over: Partial<AgentArmLedgerRow> = {}): AgentArmLedgerRow => ({
  setupType: 'tail-campaign', coin: 'BTC', side: 'short', decision: 'armed', resolvedAt: null, createdAt: '2026-12-11T10:05:00Z', panelProbs: panel, ...over,
});
const base = (over: Partial<AgentArmInput> = {}): AgentArmInput => ({
  ladder: { title: 'BTC tail-campaign short: CPI breakdown', status: 'draft', mode: 'live', author: 'operator', archivedAt: null, updatedAt: '2026-12-11T10:00:00Z' },
  liveEnabled: true, ledgerRows: [row()],
  armWarnings: [], reviewBlockers: [], instantFire: [], fundingRead: true, equityRead: true, otherArmedTail: [],
  ...over,
});

describe('missingPanelSeats', () => {
  it('accepts tech for the technical seat', () => expect(missingPanelSeats(panel)).toEqual([]));
  it('names a seat with no probability or an invalid one', () => {
    expect(missingPanelSeats({ event: 0.2, quant: 1.4, flow: Number.NaN })).toEqual(['technical', 'quant', 'flow']);
  });
});

describe('agentArmProblems', () => {
  it('passes a tail draft with every check clean', () => expect(agentArmProblems(base())).toEqual([]));

  it('refuses a ladder outside the tail lane', () => {
    const input = base();
    input.ladder.title = 'HYPE runaway short';
    expect(agentArmProblems(input).join(' ')).toContain('not a tail-lane ladder');
  });

  it.each([
    ['status', { status: 'armed' }],
    ['mode', { mode: 'paper' }],
    ['author', { author: 'scout' }],
    ['archive', { archivedAt: '2026-12-11T00:00:00Z' }],
  ])('refuses a wrong ladder %s', (_name, patch) => {
    const input = base();
    input.ladder = { ...input.ladder, ...patch };
    expect(agentArmProblems(input)).toHaveLength(1);
  });

  it('needs exactly one open armed ledger row', () => {
    expect(agentArmProblems(base({ ledgerRows: [] }))).toHaveLength(1);
    expect(agentArmProblems(base({ ledgerRows: [row({ decision: 'shadow' })] }))).toHaveLength(1);
    expect(agentArmProblems(base({ ledgerRows: [row({ resolvedAt: '2026-12-11T11:00:00Z' })] }))).toHaveLength(1);
  });

  it('needs all four panel probabilities on the row', () => {
    const problems = agentArmProblems(base({ ledgerRows: [row({ panelProbs: { event: 0.2, quant: 0.2 } })] }));
    expect(problems).toEqual(['The ledger row has no panel probability for: technical, flow.']);
  });

  it('fails closed on each input that did not read, and on the live switch', () => {
    expect(agentArmProblems(base({ ledgerRows: null, reviewBlockers: null, instantFire: null, otherArmedTail: null, fundingRead: false, equityRead: false, liveEnabled: false }))).toHaveLength(7);
  });

  it('carries arm warnings, review blockers, instant fires and a second campaign', () => {
    const problems = agentArmProblems(base({ armWarnings: ['w'], reviewBlockers: ['b'], instantFire: ['i'], otherArmedTail: ['ETH tail-campaign long'] }));
    expect(problems).toHaveLength(4);
  });

  it('refuses a ledger row of another setup, coin or side', () => {
    expect(agentArmProblems(base({ ledgerRows: [row({ setupType: 'event-straddle' })] }))).toHaveLength(1);
    expect(agentArmProblems(base({ ledgerRows: [row({ coin: 'ETH' })] }))).toHaveLength(1);
    expect(agentArmProblems(base({ ledgerRows: [row({ side: 'long' })] }))).toHaveLength(1);
  });

  it('refuses a ledger row written before the last edit of the ladder', () => {
    const problems = agentArmProblems(base({ ledgerRows: [row({ createdAt: '2026-12-11T09:59:59Z' })] }));
    expect(problems.join(' ')).toContain('changed after the ledger row');
    expect(agentArmProblems(base({ ledgerRows: [row({ createdAt: 'not a time' })] }))).toHaveLength(1);
  });
});
