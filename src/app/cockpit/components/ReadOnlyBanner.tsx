'use client';

/**
 * ReadOnlyBanner: the notice a read-only viewer session sees, with a way out.
 * A tap on the banner opens a confirm dialog. On confirm the component posts to
 * /api/auth/logout (the session cookie is httpOnly, so only the server can
 * remove it) and reloads, and the page gate then asks for a PIN again.
 */

import { useEffect, useRef, useState } from 'react';
import { css } from '@styled-system/css';

const AMBER = '#e3b341';
const SIGN_OUT_TIMEOUT_MS = 10_000;

export default function ReadOnlyBanner() {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bannerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Focus: Cancel when the dialog opens, the banner again when it closes.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (wasOpen.current) bannerRef.current?.focus();
    wasOpen.current = confirming;
  }, [confirming]);

  // A failed sign-out turns the buttons on again: give the focus back to the dialog.
  useEffect(() => {
    if (confirming && !busy && error) cancelRef.current?.focus();
  }, [confirming, busy, error]);

  // Escape closes the dialog and Tab stays inside it, wherever the focus is.
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (busy) return;
        setConfirming(false);
        setError(null);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && dialogRef.current?.contains(active);
      if (e.shiftKey && (!inside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [confirming, busy]);

  const close = () => {
    if (busy) return;
    setConfirming(false);
    setError(null);
  };

  const signOut = async () => {
    setBusy(true);
    setError(null);
    try {
      // The time limit turns a request that never settles into an error the viewer can retry or cancel.
      const res = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS) });
      if (res.ok) {
        window.location.reload();
        return;
      }
      setError(`Sign out failed (${res.status}). Try again.`);
    } catch {
      setError('Network error. Try again.');
    }
    setBusy(false);
  };

  return (
    <>
      <button
        ref={bannerRef}
        type="button"
        data-testid="read-only-banner"
        aria-haspopup="dialog"
        onClick={() => setConfirming(true)}
        className={css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', width: '100%', minHeight: '44px', textAlign: 'left', cursor: 'pointer', paddingX: '14px', paddingY: '6px', fontFamily: 'mono', fontSize: '12px', fontWeight: 'semibold', bg: 'rgba(227,179,65,0.10)', border: 'none', borderBottom: '1px solid rgba(227,179,65,0.35)', _focusVisible: { outline: `2px solid ${AMBER}`, outlineOffset: '-2px' } })}
        style={{ color: AMBER }}
      >
        <span>READ-ONLY · You can view everything. You cannot place, change or approve anything.</span>
        <span className={css({ flexShrink: 0, textDecoration: 'underline' })}>Switch PIN</span>
      </button>

      {confirming && (
        <div
          role="presentation"
          data-testid="sign-out-overlay"
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}
          className={css({ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: { base: 'flex-end', md: 'center' }, justifyContent: 'center', padding: { base: '0', md: '16px' } })}
          style={{ background: 'rgba(4,6,10,0.65)', backdropFilter: 'blur(3px)' }}
        >
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="sign-out-title"
            data-testid="sign-out-dialog"
            className={css({ width: '100%', maxWidth: { base: '100%', md: '400px' }, bg: 'cockpit.inset', border: '1px solid token(colors.github.border)', borderRadius: { base: '16px 16px 0 0', md: '16px' }, padding: '20px', paddingBottom: { base: 'calc(20px + env(safe-area-inset-bottom))', md: '20px' }, display: 'flex', flexDirection: 'column', gap: '12px' })}
            style={{ boxShadow: '0 30px 80px rgba(0,0,0,0.6)' }}
          >
            <h2 id="sign-out-title" className={css({ fontSize: 'md', fontWeight: 'bold', color: 'github.textBright' })}>
              Sign out of the read-only session?
            </h2>
            <p className={css({ fontSize: 'sm', color: 'github.textMuted' })}>
              This browser forgets the read-only session. The cockpit then asks for a PIN. Enter the admin PIN for full access.
            </p>
            {error && (
              <span role="alert" data-testid="sign-out-error" className={css({ fontSize: 'xs', color: 'zone.danger' })}>{error}</span>
            )}
            <div className={css({ display: 'flex', gap: '8px', justifyContent: 'flex-end' })}>
              <button
                ref={cancelRef}
                type="button"
                data-testid="sign-out-cancel"
                onClick={close}
                disabled={busy}
                className={css({ minHeight: '44px', paddingX: '16px', borderRadius: '8px', fontSize: 'sm', fontWeight: 'semibold', cursor: 'pointer', color: 'github.textBright', bg: 'transparent', border: '1px solid token(colors.github.border)', _disabled: { opacity: 0.5, cursor: 'not-allowed' } })}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="sign-out-confirm"
                onClick={signOut}
                disabled={busy}
                className={css({ minHeight: '44px', paddingX: '16px', borderRadius: '8px', fontSize: 'sm', fontWeight: 'bold', cursor: 'pointer', color: '#0d1117', border: 'none', _disabled: { opacity: 0.6, cursor: 'not-allowed' } })}
                style={{ background: AMBER }}
              >
                {busy ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
