/**
 * Storyboard: protection states when the resting stops cannot be verified (p7).
 * Renders the real OpenPositionsPanel row and the real PositionInsightsModal stop
 * section with fixture data, and writes storyboard-out/stop-unverified/index.html.
 * Each changed frame shows the changed region at full size, outlined.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import OpenPositionsPanel from '@/app/cockpit/components/OpenPositionsPanel';
import PositionInsightsModal from '@/app/cockpit/components/PositionInsightsModal';
import type { PnlSnapshot, PositionRow } from '@/hooks/realtime-row-mappers';
import type { RestingStop } from '@/lib/trading/stop-order-service';

vi.mock('@/hooks/useCandles', () => ({ useCandles: () => ({ candles: [], loading: false, stale: false, error: null }) }));
vi.mock('@/app/cockpit/components/left-rail/PositionHistoryChart', () => ({ default: () => null }));

const pos: PositionRow = { id: 'ETH', sessionId: 's', coin: 'ETH', side: 'long', sz: 2.5, avgEntryPx: 1742, realizedPnlUsd: 0, feesPaidUsd: 0, leverage: 10, updatedAt: 0 };
const pnl: PnlSnapshot = { id: 'ETH', sessionId: 's', coin: 'ETH', realizedPnlUsd: 0, unrealizedPnlUsd: 20, feesPaidUsd: 0, markPx: 1750, createdAt: 0 };
const restingStop: RestingStop = { oid: 91, triggerPx: 1650, sz: 2.5, covers: { A: { coveredSz: 2.5, widestTriggerPx: 1650, isPositionTpsl: false } } };

type Reply = { status: number; body: unknown };
function stubFetch(stopReads: Reply[], cancelBody: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const reply = ({ status, body }: Reply) => ({ ok: status < 400, status, json: async () => body });
    if (url.startsWith('/api/cockpit/position-stop') && init?.method === 'POST') return reply({ status: 200, body: cancelBody });
    if (url.startsWith('/api/cockpit/position-stop')) return reply(stopReads.shift() ?? { status: 502, body: { ok: false } });
    if (url.startsWith('/api/cockpit/position-tp')) return reply({ status: 200, body: { ok: true, tp: null } });
    return reply({ status: 200, body: { ok: true } });
  }));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The modal's stop box: the block that holds the "Protective stop" heading. */
const stopBox = (markHeading = false) => {
  const heading = screen.getByText(/^Protective stop/);
  if (markHeading) heading.classList.add('sb-label'); // the heading text changed too
  return heading.parentElement!;
};

interface Frame { id: string; group: string; title: string; caption: string; html: string; changed: boolean }
const frames: Frame[] = [];

function rowFrame(id: string, title: string, caption: string, changed: boolean, stops: Record<string, RestingStop>, unreadable: string[]) {
  const { container } = render(<OpenPositionsPanel sessionId={null} mode="live"
    positionsOverride={{ positions: [pos], latestPnlByCoin: { ETH: pnl } }} stopsOverride={stops} unreadableStopsOverride={unreadable} />);
  const row = container.querySelector('[data-testid="position-row"]')!;
  frames.push({ id, group: 'Positions row', title, caption, html: row.outerHTML, changed });
  cleanup();
}

const openModal = () => render(<PositionInsightsModal pos={pos} pnl={pnl} regime="neutral" mode="live" nowMs={0}
  onReduce={() => {}} onClose={() => {}} onAdjust={() => {}} onDismiss={() => {}} />);

describe('storyboard: unverified stops', () => {
  it('writes every frame', async () => {
    rowFrame('R1', 'Stop rests (unchanged)', 'A complete resting stop covers the ETH long. The row shows the trigger and its distance.', false, { ETH: restingStop }, []);
    rowFrame('R2', 'No stop (unchanged)', 'HL read the orders and the ETH long has no stop. The row warns and opens insights to set one.', false, {}, []);
    rowFrame('R3', 'Stop unverified (NEW)', 'HL returned an incomplete stop row for ETH, or the stop read failed. Before: "no stop — set one". Now: "stop unverified — check", which opens insights.', true, {}, ['ETH']);

    stubFetch([{ status: 502, body: { ok: false, error: 'cannot read the ETH stops' } }], {});
    openModal();
    await screen.findByTestId('insights-stop-unverified');
    frames.push({ id: 'M1', group: 'Insights modal: protective stop', title: 'Stops unverified (CHANGED)', changed: true,
      caption: 'The stop read failed. Before: "not placed" and only "retry". Now: "unverified", "retry" and "cancel unreadable stop". That cancel removes only the incomplete stop order, never a complete stop.',
      html: stopBox(true).outerHTML });
    cleanup(); vi.unstubAllGlobals();

    stubFetch([{ status: 502, body: { ok: false } }, { status: 502, body: { ok: false } }], { ok: true, pushed: true, oid: 90, remaining: 0 });
    openModal();
    fireEvent.click(await screen.findByTestId('insights-stop-cancel-unverified'));
    await screen.findByText('Stop order 90 canceled.');
    // The read after the cancel fails too: the modal must stay unverified.
    await waitFor(() => expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter(([u, i]) => String(u).startsWith('/api/cockpit/position-stop') && !(i as RequestInit | undefined)?.method)).toHaveLength(2));
    // Let the second GET's response settle before the state check.
    await act(async () => { await (fetch as unknown as { mock: { results: { value: unknown }[] } }).mock.results.at(-1)?.value; await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.getByTestId('insights-stop-unverified')).toBeTruthy();
    expect(screen.queryByTestId('insights-stop-tf-position')).toBeNull();
    frames.push({ id: 'M2', group: 'Insights modal: protective stop', title: 'Cancel done, stops still unverified (NEW)', changed: true,
      caption: 'The operator pressed "cancel unreadable stop". HL cancelled order 90, and the next read still fails, so the modal keeps the unverified state and does not claim "not placed".',
      html: stopBox(true).outerHTML });
    cleanup(); vi.unstubAllGlobals();

    stubFetch([{ status: 200, body: { ok: true, stop: { oid: 91, triggerPx: 1650, sz: 1.5 } } }, { status: 200, body: { ok: true, stop: { oid: 92, triggerPx: 1620, sz: 1 } } }],
      { ok: true, pushed: true, oid: 91, remaining: 1 });
    openModal();
    fireEvent.click(await screen.findByTestId('insights-stop-cancel'));
    await screen.findByText(/1 more stop or trigger order rests on HL/);
    expect(screen.getByTestId('insights-stop-placed').textContent).toContain('1,620');
    frames.push({ id: 'M3', group: 'Insights modal: protective stop', title: 'Cancel one of two stops (CHANGED)', changed: true,
      caption: 'A ladder add rests a second stop. The operator cancels the first. Before: the modal showed "not placed" and the place form. Now: it reads again and shows the second stop, with "1 more stop or trigger order rests on HL".',
      html: stopBox().outerHTML });

    const OUT = path.resolve(__dirname, '../../storyboard-out/stop-unverified');
    const groups = [...new Set(frames.map((f) => f.group))];
    const section = (g: string) => `<h2 class="group">${g}</h2><div class="grid">${frames.filter((f) => f.group === g).map((f) =>
      `<section class="frame${f.changed ? ' changed' : ''}" data-frame="${f.id}"><h3>${f.id} · ${f.title}</h3><p>${f.caption}</p><div class="crop">${f.html}</div></section>`).join('\n')}</div>`;
    const page = `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unverified stops storyboard</title>
<link rel="stylesheet" href="panda.css"><style>
html,body{background:#0d1117}body{color:#e6edf3;font:14px system-ui,sans-serif;padding:24px 16px}
h1{font-size:18px;font-weight:600;margin:0 0 6px}.lede{color:#8b949e;margin:0 0 20px}
h2.group{font-size:15px;font-weight:600;margin:26px 0 10px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(420px,100%),1fr));gap:20px}
.frame h3{font-size:14px;font-weight:600;margin:0 0 4px}.frame p{color:#8b949e;font-size:12px;line-height:1.4;margin:0 0 10px}
@media (min-width:900px){.frame h3{min-height:1.4em}.frame p{min-height:5.6em}}
.crop{max-width:420px;padding:4px}
.changed [data-state="unknown"],.changed [data-testid="insights-stop-unverified"],.changed [role="status"],.changed [data-testid="insights-stop-placed"],.changed .sb-label{outline:2px solid #58a6ff;outline-offset:2px;border-radius:4px}
.changed .sb-label{padding:1px 4px}
</style></head><body>
<h1>Protective stop: unverified states</h1>
<p class="lede">Real OpenPositionsPanel row and PositionInsightsModal stop section, rendered with fixture data at phone width. A blue outline marks the changed element.</p>
${groups.map(section).join('\n')}</body></html>`;
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'index.html'), page);
  });
});
