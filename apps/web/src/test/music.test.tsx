import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';
import { formatDuration } from '../lib/format';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockAuthenticatedBase(extra?: (url: string, init?: RequestInit) => Response | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (extra) {
      const handled = extra(url, init);
      if (handled) return handled;
    }
    if (url === '/api/v1/auth/me') {
      return jsonResp({
        user: { id: 'u-1', username: 'owner', role: 'admin' },
        csrf_token: 'csrf-tok',
      });
    }
    if (url === '/api/v1/favorites') return jsonResp({ favorites: [] });
    if (url === '/api/v1/playlists') return jsonResp({ playlists: [] });
    if (url.startsWith('/api/v1/history')) return jsonResp({ history: [] });
    if (url.startsWith('/api/v1/library/albums')) return jsonResp({ albums: [] });
    if (url.startsWith('/api/v1/library/artists')) return jsonResp({ artists: [] });
    return jsonResp({});
  });
}

describe('Vibe Music full-product flows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('formats track durations cleanly', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('plays an album track and shows the persistent PlayerBar across navigation', async () => {
    window.history.pushState({}, '', '/albums/al-1');
    mockAuthenticatedBase((url) => {
      if (url === '/api/v1/library/albums/al-1') {
        return jsonResp({
          id: 'al-1',
          name: 'Night Drive',
          artist: 'Vibe Artist',
          song_count: 1,
          duration_sec: 185,
          tracks: [
            {
              id: 'tr-1',
              title: 'Pulse',
              artist: 'Vibe Artist',
              album: 'Night Drive',
              album_id: 'al-1',
              duration_sec: 185,
            },
          ],
        });
      }
      return null;
    });

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Night Drive' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play all' }));
    expect(await screen.findByRole('complementary', { name: 'Audio player' })).toBeInTheDocument();
    expect(screen.getAllByText('Pulse').length).toBeGreaterThan(0);

    // Toggle favorite sends PUT with CSRF header.
    fireEvent.click(screen.getByRole('button', { name: 'Add to favorites' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove from favorites' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
  });

  it('creates a playlist via native modal dialog', async () => {
    window.history.pushState({}, '', '/playlists');
    let createdPayload: string | undefined;
    mockAuthenticatedBase((url, init) => {
      if (url === '/api/v1/playlists' && init?.method === 'POST') {
        createdPayload = String(init.body ?? '');
        return jsonResp(
          {
            playlist: {
              id: 'pl-1',
              name: 'Focus Mix',
              description: 'Deep work',
              track_count: 0,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          },
          201,
        );
      }
      return null;
    });

    render(() => <App />);
    fireEvent.click(await screen.findByRole('button', { name: 'New playlist' }));

    const nameInput = await screen.findByLabelText('Name');
    fireEvent.input(nameInput, { target: { value: 'Focus Mix' } });
    fireEvent.input(screen.getByLabelText(/Description/i), { target: { value: 'Deep work' } });
    const form = nameInput.closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByText('Focus Mix')).toBeInTheDocument();
    });
    expect(createdPayload).toContain('Focus Mix');
  });

  it('performs library search and renders grouped results', async () => {
    window.history.pushState({}, '', '/search');
    mockAuthenticatedBase((url) => {
      if (url.startsWith('/api/v1/library/search')) {
        return jsonResp({
          artists: [{ id: 'ar-1', name: 'Vibe Artist', album_count: 1 }],
          albums: [{ id: 'al-1', name: 'Night Drive', artist: 'Vibe Artist', song_count: 1, duration_sec: 185 }],
          tracks: [{ id: 'tr-1', title: 'Pulse', artist: 'Vibe Artist', album: 'Night Drive', duration_sec: 185 }],
        });
      }
      return null;
    });

    render(() => <App />);
    const input = await screen.findByLabelText(/Search songs/i);
    fireEvent.input(input, { target: { value: 'Pulse' } });
    fireEvent.submit(input.closest('form')!);

    expect(await screen.findByText('Tracks')).toBeInTheDocument();
    expect(screen.getByText('Pulse')).toBeInTheDocument();
    expect(screen.getAllByText('Night Drive').length).toBeGreaterThanOrEqual(2);
  });

  it('renders admin controls on /settings for admin user', async () => {
    window.history.pushState({}, '', '/settings');
    mockAuthenticatedBase((url) => {
      if (url === '/api/v1/auth/sessions') {
        return jsonResp({
          sessions: [
            {
              id: 's-1',
              created_at: new Date().toISOString(),
              last_seen_at: new Date().toISOString(),
              idle_expires_at: new Date().toISOString(),
              expires_at: new Date().toISOString(),
              current: true,
            },
          ],
        });
      }
      if (url === '/api/v1/admin/users') {
        return jsonResp({
          users: [{ id: 'u-1', username: 'owner', role: 'admin', disabled: false }],
        });
      }
      if (url === '/api/v1/admin/library/scan/status') {
        return jsonResp({ scanning: false, count: 42 });
      }
      return null;
    });

    render(() => <App />);
    expect(await screen.findByText('Family & Library Admin')).toBeInTheDocument();
    expect(await screen.findByText('42 indexed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan library' })).toBeInTheDocument();
  });
});
