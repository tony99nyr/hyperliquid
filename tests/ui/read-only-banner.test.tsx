import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReadOnlyBanner from '@/app/cockpit/components/ReadOnlyBanner';

const reload = vi.fn();
const fetchMock = vi.fn();
const originalLocation = window.location;

beforeEach(() => {
  reload.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

describe('ReadOnlyBanner', () => {
  it('shows the notice and no dialog until the banner is pressed', () => {
    render(<ReadOnlyBanner />);
    expect(screen.getByTestId('read-only-banner').textContent).toContain('READ-ONLY');
    expect(screen.queryByTestId('sign-out-dialog')).toBeNull();
  });

  it('cancel closes the dialog and calls nothing', () => {
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    expect(screen.getByTestId('sign-out-dialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sign-out-cancel'));
    expect(screen.queryByTestId('sign-out-dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Escape closes the dialog and the focus goes back to the banner', () => {
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    expect(document.activeElement).toBe(screen.getByTestId('sign-out-cancel'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('sign-out-dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('read-only-banner'));
  });

  it('Tab stays inside the dialog', () => {
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    const cancel = screen.getByTestId('sign-out-cancel');
    const confirm = screen.getByTestId('sign-out-confirm');
    confirm.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);
  });

  it('Escape still closes the dialog after a failed sign-out moved the focus', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    fireEvent.click(screen.getByTestId('sign-out-confirm'));
    await waitFor(() => expect(screen.getByTestId('sign-out-error')).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('sign-out-cancel')));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('sign-out-dialog')).toBeNull();
  });

  it('confirm posts to the logout route and reloads the page', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    fireEvent.click(screen.getByTestId('sign-out-confirm'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }));
  });

  it('a failed sign-out shows the error, keeps the dialog and does not reload', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    fireEvent.click(screen.getByTestId('sign-out-confirm'));
    await waitFor(() => expect(screen.getByTestId('sign-out-error').textContent).toContain('403'));
    expect(reload).not.toHaveBeenCalled();
    expect((screen.getByTestId('sign-out-confirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a network error shows an error and does not reload', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    render(<ReadOnlyBanner />);
    fireEvent.click(screen.getByTestId('read-only-banner'));
    fireEvent.click(screen.getByTestId('sign-out-confirm'));
    await waitFor(() => expect(screen.getByTestId('sign-out-error').textContent).toContain('Network'));
    expect(reload).not.toHaveBeenCalled();
  });
});
