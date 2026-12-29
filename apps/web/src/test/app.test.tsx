import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('App Vibe Music shell & auth redirect', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('redirects unauthenticated root visits to /login without rendering the application header', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResp(
        { error: { code: 'UNAUTHORIZED', message: 'authentication required', details: [] } },
        401,
      ),
    );

    render(() => <App />);
    expect(
      await screen.findByRole('heading', { name: /Sign in to Vibe Music/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
  });

  it('renders authenticated home shell with sidebar navigation', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return jsonResp({
          user: { id: 'u-1', username: 'owner', role: 'admin' },
          csrf_token: 'csrf-tok',
        });
      }
      if (url.startsWith('/api/v1/library/albums')) {
        return jsonResp({
          albums: [{ id: 'al-1', name: 'Night Drive', artist: 'Vibe', song_count: 1, duration_sec: 180 }],
        });
      }
      if (url.startsWith('/api/v1/history')) {
        return jsonResp({ history: [] });
      }
      if (url === '/api/v1/favorites') {
        return jsonResp({ favorites: [] });
      }
      if (url === '/api/v1/playlists') {
        return jsonResp({ playlists: [] });
      }
      return jsonResp({});
    });

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Listen Now' })).toBeInTheDocument();
    expect((await screen.findAllByText('Night Drive')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: /Queue/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Sign out' }).length).toBeGreaterThan(0);
  });

  it('renders live dependency status table on /health', async () => {
    window.history.pushState({}, '', '/health');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return jsonResp({ error: { code: 'UNAUTHORIZED', message: 'no' } }, 401);
      }
      if (url === '/healthz') {
        return jsonResp({ status: 'ok' });
      }
      return jsonResp({
        status: 'ready',
        dependencies: { database: 'ok', migrations: 'ok', gonic: 'disabled' },
      });
    });

    render(() => <App />);
    expect(await screen.findByText('database')).toBeInTheDocument();
    expect(screen.getByText('migrations')).toBeInTheDocument();
    expect(screen.getByText('Not configured')).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /Switch to/i });
    fireEvent.click(toggle);
    await waitFor(() => {
      const meta = document.querySelector('meta[name="color-scheme"]');
      expect(meta?.getAttribute('content')).toMatch(/^(light|dark)$/);
    });
  });

  it('renders honest error/offline state with retry on probe failure', async () => {
    window.history.pushState({}, '', '/health');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: /Backend unreachable/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
  });
});
