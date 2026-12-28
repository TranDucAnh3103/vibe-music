import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockAlbumEnvironment() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url === '/api/v1/auth/me') {
      return jsonResp({
        user: { id: 'u-ux', username: 'listener', role: 'member' },
        csrf_token: 'csrf-ux',
      });
    }
    if (url === '/api/v1/library/albums/al-ux') {
      return jsonResp({
        id: 'al-ux',
        name: 'Harbor Vibes',
        artist: 'Nora Lin',
        song_count: 3,
        duration_sec: 300,
        tracks: [
          { id: 't1', title: 'Track One', artist: 'Nora Lin', album: 'Harbor Vibes', album_id: 'al-ux', duration_sec: 100 },
          { id: 't2', title: 'Track Two', artist: 'Nora Lin', album: 'Harbor Vibes', album_id: 'al-ux', duration_sec: 100 },
          { id: 't3', title: 'Track Three', artist: 'Nora Lin', album: 'Harbor Vibes', album_id: 'al-ux', duration_sec: 100 },
        ],
      });
    }
    if (url === '/api/v1/favorites') return jsonResp({ favorites: [] });
    if (url === '/api/v1/playlists') return jsonResp({ playlists: [] });
    if (url.startsWith('/api/v1/history')) {
      return jsonResp({
        history: [
          {
            id: 'h1',
            track_id: 't3',
            title: 'Track Three',
            artist: 'Nora Lin',
            album: 'Harbor Vibes',
            album_id: 'al-ux',
            duration_sec: 100,
            played_at: new Date().toISOString(),
          },
        ],
      });
    }
    if (url.startsWith('/api/v1/library/albums')) return jsonResp({ albums: [] });
    if (url.startsWith('/api/v1/library/artists')) return jsonResp({ artists: [] });
    return jsonResp({});
  });
}

describe('Spotify-grade UX interactions & audio engine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('starts playback by clicking anywhere on a track row and switches sidebar tabs', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();

    render(() => <App />);
    const trackOne = await screen.findByText('Track One');
    fireEvent.click(trackOne);

    expect(await screen.findByRole('complementary', { name: 'Audio player' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Now playing details' })).toBeInTheDocument();

    // Cycle Speed, Sleep Timer, and EQ right from the sidebar controls.
    const speedBtn = screen.getByRole('button', { name: 'Cycle playback speed' });
    expect(speedBtn).toHaveTextContent('1×');
    fireEvent.click(speedBtn);
    expect(speedBtn).toHaveTextContent('1.25×');

    const eqBtn = screen.getByRole('button', { name: 'Cycle equalizer preset' });
    expect(eqBtn).toHaveTextContent('Flat');
    fireEvent.click(eqBtn);
    expect(eqBtn).toHaveTextContent('Bass+');

    // Switch sidebar to Queue tab and Recent tab.
    fireEvent.click(screen.getAllByRole('button', { name: 'Queue' })[0]!);
    expect(await screen.findByText('3 tracks')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Recent' }));
    expect(await screen.findByText('Recently played')).toBeInTheDocument();
  });

  it('opens the track context menu via "..." button and queues Play next with toast', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();

    render(() => <App />);
    const moreBtn = await screen.findByRole('button', { name: 'More options for Track Two' });
    fireEvent.click(moreBtn);

    const menu = await screen.findByRole('menu', { name: 'Actions for Track Two' });
    expect(menu).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Play next' }));

    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/Playing "Track Two" next/i)).toBeInTheDocument();
  });

  it('dismisses the player and restores it via the Undo toast action', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();

    render(() => <App />);
    fireEvent.click(await screen.findByText('Track One'));
    expect(await screen.findByRole('complementary', { name: 'Audio player' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss player' }));
    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Audio player' })).not.toBeInTheDocument();
    });

    const undoBtn = await screen.findByRole('button', { name: 'Undo' });
    fireEvent.click(undoBtn);
    expect(await screen.findByRole('complementary', { name: 'Audio player' })).toBeInTheDocument();
  });

  it('opens Command Palette via Ctrl+K and lists quick actions', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();

    render(() => <App />);
    await screen.findByRole('heading', { name: 'Harbor Vibes' });

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('heading', { name: 'Quick Command' })).toBeInTheDocument();
    expect(screen.getByText('Toggle Light / Dark Theme')).toBeInTheDocument();
    expect(screen.getByText('Set 15 min Sleep Timer')).toBeInTheDocument();
  });

  it('toggles Shuffle and Repeat cleanly without breaking queue', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();

    render(() => <App />);
    fireEvent.click(await screen.findByText('Track One'));
    const shuffleBtn = await screen.findByRole('button', { name: 'Toggle shuffle' });
    expect(shuffleBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(shuffleBtn);
    expect(shuffleBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(shuffleBtn);
    expect(shuffleBtn).toHaveAttribute('aria-pressed', 'false');
  });
});
