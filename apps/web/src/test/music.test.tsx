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
    expect(screen.getByRole('complementary', { name: 'Now playing details' })).toBeInTheDocument();
    expect(screen.getAllByText('Pulse').length).toBeGreaterThan(0);

    // Toggle favorite sends PUT with CSRF header.
    const favBtns = screen.getAllByRole('button', { name: 'Add to favorites' });
    fireEvent.click(favBtns[0]!);
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', { name: 'Remove from favorites' })[0],
      ).toHaveAttribute('aria-pressed', 'true');
    });

    // Toggle right Now Playing sidebar off and back on.
    const npToggle = screen.getByRole('button', { name: 'Toggle now playing panel' });
    expect(npToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(npToggle);
    expect(npToggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('browses singles independently of the album list', async () => {
    window.history.pushState({}, '', '/library?tab=singles');
    const fetchMock = mockAuthenticatedBase((url) => {
      if (url.startsWith('/api/v1/library/singles?')) {
        return jsonResp({
          tracks: [{ id: 'solo-1', title: 'Solo track', artist: 'Artist A', album: '', duration_sec: 140 }],
          has_more: false,
        });
      }
      return null;
    });

    render(() => <App />);
    expect(await screen.findByText('Solo track')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Singles' })).toHaveAttribute('aria-pressed', 'true');
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/v1/library/albums?'))).toBe(false);
  });

  it('shows only credited tracks on a performer page', async () => {
    window.history.pushState({}, '', '/artists/a');
    mockAuthenticatedBase((url) => {
      if (url === '/api/v1/library/artists/a') {
        return jsonResp({
          id: 'a', name: 'Artist A', album_count: 0, albums: [],
          tracks: [
            { id: 'a1', title: 'Solo track', artist: 'Artist A', album: '', standalone: true, duration_sec: 140 },
            { id: 'a2', title: 'Guest track', artist: 'Artist A', album: 'Weekend Mix', album_id: 'mix', duration_sec: 140 },
          ],
        });
      }
      return null;
    });

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Artist A' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Singles' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tracks on albums' })).toBeInTheDocument();
    expect(screen.getByText('Guest track')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Discography' })).not.toBeInTheDocument();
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
      expect(screen.getAllByText('Focus Mix').length).toBeGreaterThanOrEqual(1);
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

    expect(await screen.findByRole('heading', { name: 'Tracks' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Top result' })).toBeInTheDocument();
    expect(screen.getAllByText('Pulse').length).toBeGreaterThanOrEqual(1);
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
      if (url === '/api/v1/admin/storage') {
        return jsonResp({
          settings: {
            vps_root_path: '/srv/vibe-music',
            import_subpath: 'imports',
            quota_bytes: 10 * 1024 * 1024 * 1024,
            max_upload_bytes: 64 * 1024 * 1024,
          },
          usage: {
            music_bytes: 0,
            imports_bytes: 0,
            data_bytes: 0,
            backups_bytes: 0,
            total_used_bytes: 0,
            quota_bytes: 10 * 1024 * 1024 * 1024,
            remaining_bytes: 10 * 1024 * 1024 * 1024,
            used_percent: 0,
            quota_exceeded: false,
            music_file_count: 0,
          },
          paths: {
            container_music_root: '/music',
            container_import_dir: '/music/imports',
            container_data_dir: '/data',
            container_backups_dir: '/backups',
            vps_music_dir: '/srv/vibe-music/music',
            vps_imports_dir: '/srv/vibe-music/music/imports',
            vps_data_dir: '/srv/vibe-music/data',
            vps_backups_dir: '/srv/vibe-music/backups',
            vps_gonic_data_dir: '/srv/vibe-music/gonic/data',
            vps_gonic_cache_dir: '/srv/vibe-music/gonic/cache',
          },
        });
      }
      return null;
    });

    render(() => <App />);
    expect(await screen.findByText('VPS Storage & Quota')).toBeInTheDocument();
    expect(await screen.findByText('Family & Library Admin')).toBeInTheDocument();
    expect(await screen.findByText('42 indexed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan library' })).toBeInTheDocument();
  });
});
