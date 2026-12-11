import { describe, it, expect } from 'vitest';
import { agentArmProblems, missingPanelSeats, type AgentArmInput } from '@/lib/skills/arm-tail-business-logic';

const panel = { event: 0.2, tech: 0.15, quant: 0.2, flow: 0.17 };
const base = (over: Partial<AgentArmInput> = {}): AgentArmInput => ({
  ladder: { title: 'BTC tail-campaign short: CPI breakdown', status: 'draft', mode: 'live', author: 'operator', archivedAt: null },
  ledgerRows: [{ decision: 'armed', resolvedAt: null, panelProbs: panel }],
  armWarnings: [], reviewBlockers: [], instantFire: [], otherArmedTail: [],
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
    expect(agentArmProblems(base({ ledgerRows: [{ decision: 'shadow', resolvedAt: null, panelProbs: panel }] }))).toHaveLength(1);
    expect(agentArmProblems(base({ ledgerRows: [{ decision: 'armed', resolvedAt: '2026-12-11T00:00:00Z', panelProbs: panel }] }))).toHaveLength(1);
  });

  it('needs all four panel probabilities on the row', () => {
    const problems = agentArmProblems(base({ ledgerRows: [{ decision: 'armed', resolvedAt: null, panelProbs: { event: 0.2, quant: 0.2 } }] }));
    expect(problems).toEqual(['The ledger row has no panel probability for: technical, flow.']);
  });

  it('fails closed on each input that did not read', () => {
    expect(agentArmProblems(base({ ledgerRows: null, reviewBlockers: null, instantFire: null, otherArmedTail: null }))).toHaveLength(4);
  });

  it('carries arm warnings, review blockers, instant fires and a second campaign', () => {
    const problems = agentArmProblems(base({ armWarnings: ['w'], reviewBlockers: ['b'], instantFire: ['i'], otherArmedTail: ['ETH tail-campaign long'] }));
    expect(problems).toHaveLength(4);
  });
});
