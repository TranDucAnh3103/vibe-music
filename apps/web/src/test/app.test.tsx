import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';

describe('App BaseCore shell', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('renders BaseCore overview shell and toggles theme cleanly', async () => {
    render(() => <App />);
    expect(screen.getByRole('heading', { name: /MyPop-music BaseCore/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'System Health' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open System Health' })).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /Switch to/i });
    expect(toggle).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => {
      const meta = document.querySelector('meta[name="color-scheme"]');
      expect(meta?.getAttribute('content')).toMatch(/^(light|dark)$/);
    });
  });

  it('renders live dependency status table on /health', async () => {
    window.history.pushState({}, '', '/health');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/healthz') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          status: 'ready',
          dependencies: { database: 'ok', migrations: 'ok', gonic: 'disabled' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(() => <App />);
    expect(await screen.findByText('database')).toBeInTheDocument();
    expect(screen.getByText('migrations')).toBeInTheDocument();
    expect(screen.getByText('Not configured')).toBeInTheDocument();
  });

  it('renders honest error/offline state with retry on probe failure', async () => {
    window.history.pushState({}, '', '/health');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    render(() => <App />);
    expect(await screen.findByRole('status')).toHaveTextContent(/Backend unreachable/i);
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
  });
});
