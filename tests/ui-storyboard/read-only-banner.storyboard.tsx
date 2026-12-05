/**
 * Storyboard: the read-only banner and its sign-out dialog.
 * Renders the real ReadOnlyBanner and PinGate with a stubbed fetch, and writes
 * storyboard-out/read-only-banner/index.html. Each frame is a phone-width box;
 * a blue outline marks the changed element.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import ReadOnlyBanner from '@/app/cockpit/components/ReadOnlyBanner';
import PinGate from '@/app/cockpit/components/PinGate';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

interface Frame { id: string; title: string; caption: string; html: string; changed: boolean }
const frames: Frame[] = [];
const add = (id: string, title: string, caption: string, container: HTMLElement, changed = true) =>
  frames.push({ id, title, caption, html: container.innerHTML, changed });

describe('storyboard: read-only banner sign-out', () => {
  it('writes every frame', async () => {
    let r = render(<ReadOnlyBanner />);
    add('B1', 'Banner (CHANGED)', 'A read-only session opens the cockpit. Before: the banner was plain text. Now: the whole banner is a button, with "Switch PIN" at its right.', r.container);
    cleanup();

    r = render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    expect(screen.getByTestId('sign-out-dialog')).toBeTruthy();
    add('B2', 'Confirm dialog (NEW)', 'The viewer pressed the banner. The dialog says what sign-out does. Cancel has the focus, so Enter does not sign out by accident.', r.container);
    cleanup();

    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    r = render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    fireEvent.click(screen.getByTestId('sign-out-confirm'));
    await screen.findByText('Signing out…');
    add('B3', 'Signing out (NEW)', 'The viewer pressed Sign out. Both buttons are off until the server answers. On success the page reloads to the PIN gate (frame B5).', r.container);
    cleanup(); vi.unstubAllGlobals();

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    r = render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    fireEvent.click(screen.getByTestId('sign-out-confirm'));
    await screen.findByTestId('sign-out-error');
    add('B4', 'Sign-out failed (NEW)', 'The phone had no network. The dialog stays open, shows the error, and the viewer can try again or cancel. The session is unchanged.', r.container);
    cleanup(); vi.unstubAllGlobals();

    r = render(<PinGate />);
    add('B5', 'PIN gate after sign-out (unchanged)', 'After the reload the cockpit asks for a PIN. The admin PIN gives full access; the viewer PIN gives the read-only session again.', r.container, false);

    const OUT = path.resolve(__dirname, '../../storyboard-out/read-only-banner');
    const page = `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Read-only banner sign-out storyboard</title>
<link rel="stylesheet" href="panda.css"><style>
html,body{background:#0d1117}body{color:#e6edf3;font:14px system-ui,sans-serif;padding:24px 16px}
h1{font-size:18px;font-weight:600;margin:0 0 6px}.lede{color:#8b949e;margin:0 0 20px;max-width:70ch}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(398px,100%),1fr));gap:24px}
.frame>h3{font-size:14px;font-weight:600;margin:0 0 4px}.frame>p{color:#8b949e;font-size:12px;line-height:1.4;margin:0 0 10px;max-width:390px}
@media (min-width:900px){.frame>p{min-height:4.2em}}
/* The transform makes the box the containing block of the fixed dialog overlay. */
.phone{position:relative;transform:translateZ(0);width:100%;max-width:390px;height:440px;overflow:hidden;background:#0d1117;border:1px solid #30363d;border-radius:10px}
.phone main{min-height:100%!important}
.changed [data-testid="read-only-banner"]{outline:2px solid #58a6ff;outline-offset:-2px}
.changed [data-testid="sign-out-dialog"]{outline:2px solid #58a6ff;outline-offset:-2px}
.changed [data-testid="sign-out-dialog"]~*,.changed:has([data-testid="sign-out-dialog"]) [data-testid="read-only-banner"]{outline:none}
</style></head><body>
<h1>Read-only banner: sign out and switch PIN</h1>
<p class="lede">Real ReadOnlyBanner and PinGate components at phone width (390 px). A blue outline marks the changed element. A browser that holds a read-only session can now sign out and enter the admin PIN.</p>
<div class="grid">${frames.map((f) =>
      `<section class="frame${f.changed ? ' changed' : ''}" data-frame="${f.id}"><h3>${f.id} · ${f.title}</h3><p>${f.caption}</p><div class="phone">${f.html}</div></section>`).join('\n')}</div></body></html>`;
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'index.html'), page);
    expect(frames.map((f) => f.id)).toEqual(['B1', 'B2', 'B3', 'B4', 'B5']);
  });
});
