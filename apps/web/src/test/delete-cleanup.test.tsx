import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { App } from '../app/App';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('deletion propagation and ghost track cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('removes a deleted track immediately from Home Recently Played, player queue, and Daily Mix cache', async () => {
    window.history.pushState({}, '', '/');
    localStorage.setItem('vibe-daily-mix:u-1', JSON.stringify({ day: '2026-12-29', tracks: [{ id: 'tr-36' }] }));
    let deletedCalled = false;
    let historyAfterDelete = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return jsonResp({ user: { id: 'u-1', username: 'owner', role: 'admin' }, csrf_token: 'csrf-1' });
      }
      if (url === '/api/v1/favorites') return jsonResp({ favorites: [] });
      if (url === '/api/v1/playlists') return jsonResp({ playlists: [] });
      if (url.startsWith('/api/v1/library/albums')) return jsonResp({ albums: [] });
      if (url.startsWith('/api/v1/library/artists')) return jsonResp({ artists: [] });
      if (url === '/api/v1/library/tracks/tr-36' && init?.method === 'DELETE') {
        deletedCalled = true;
        historyAfterDelete = true;
        return jsonResp({ status: 'ok', deleted: 0, cleaned_refs: true, file_missing: true });
      }
      if (url.startsWith('/api/v1/history')) {
        return jsonResp({
          history: historyAfterDelete
            ? []
            : [{ id: 1, track_id: 'tr-36', title: 'jR song_phone.mp3', artist: 'Unknown Artist', album: 'Unknown Album', album_id: 'al-3', duration_sec: 19, played_at: '2026-12-29T12:00:00Z' }],
        });
      }
      return jsonResp({});
    });

    render(() => <App />);
    const songTitle = await screen.findByText('jR song_phone.mp3');
    // Start playing the ghost track so it lives in player queue & PlayerBar.
    fireEvent.click(songTitle);
    expect(await screen.findByRole('complementary', { name: 'Audio player' })).toBeInTheDocument();

    // Open row menu and delete the track.
    fireEvent.click(screen.getByRole('button', { name: 'More options for jR song_phone.mp3' }));
    const menu = await screen.findByRole('menu', { name: 'Actions for jR song_phone.mp3' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete track' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete track' }));

    await waitFor(() => expect(deletedCalled).toBe(true));
    await waitFor(() => expect(screen.queryByText('jR song_phone.mp3')).not.toBeInTheDocument());
    expect(screen.queryByRole('complementary', { name: 'Audio player' })).not.toBeInTheDocument();
    expect(localStorage.getItem('vibe-daily-mix:u-1')).toBeNull();
  });
});
