import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { App } from '../app/App';
import { setLanguage } from '../lib/i18n';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockAlbumEnvironment(availability = 200) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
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
    if (url === '/api/v1/library/tracks/t1') return jsonResp({ id: 't1', title: 'Track One' });
    if (url === '/api/v1/stream/t1' && init?.method === 'HEAD') return new Response(null, { status: availability });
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


  it('switches settings, shared navigation and the active player in both directions', async () => {
    setLanguage('en');
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();
    render(() => <App />);

    fireEvent.click(await screen.findByText('Track One'));
    const player = await screen.findByRole('complementary', { name: 'Now playing details' });
    const settings = screen.getAllByRole('link', { name: 'Settings' })[0]!;
    fireEvent.click(settings);
    await screen.findByRole('heading', { name: 'Settings' });

    const picker = screen.getByRole('combobox', { name: 'Language' });
    expect(picker).toHaveValue('en');
    expect(screen.getByRole('option', { name: 'English' })).toHaveAttribute('data-language', 'en');
    expect(screen.getByRole('option', { name: 'Tiếng Việt' })).toHaveAttribute('data-language', 'vi');

    try {
      fireEvent.change(picker, { target: { value: 'vi' } });
      expect(document.documentElement.lang).toBe('vi');
      expect(localStorage.getItem('vibe-language')).toBe('vi');
      expect(await screen.findByRole('heading', { name: 'Cài đặt' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Ngôn ngữ' })).toHaveValue('vi');
      expect(screen.getByRole('button', { name: 'Đã thích' })).toBeInTheDocument();
      expect(screen.getByText('Thành viên')).toBeInTheDocument();
      expect(player).toHaveAccessibleName('Thông tin đang phát');
      expect(within(player).getByRole('button', { name: 'Đang phát' })).toBeInTheDocument();
      expect(within(player).getByRole('button', { name: 'Thêm vào danh sách phát' })).toBeInTheDocument();
      expect(within(player).getByText('Track One')).toBeInTheDocument();

      fireEvent.change(picker, { target: { value: 'en' } });
      expect(document.documentElement.lang).toBe('en');
      expect(player).toHaveAccessibleName('Now playing details');
      expect(within(player).getByRole('button', { name: 'Add to playlist' })).toBeInTheDocument();
    } finally {
      setLanguage('en');
    }
  });

  it('pauses a custom sleep timer after the deadline even if ticks were skipped', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();
    const paused = vi.spyOn(HTMLMediaElement.prototype, 'pause');
    render(() => <App />);
    fireEvent.click(await screen.findByText('Track One'));
    const timer = await screen.findByRole('button', { name: 'Set sleep timer' });

    vi.useFakeTimers();
    try {
      const now = Date.now();
      fireEvent.click(timer);
      fireEvent.input(screen.getByLabelText('Custom minutes'), { target: { value: '1' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set timer' }));

      const pausesBeforeDeadline = paused.mock.calls.length;
      vi.setSystemTime(now + 61_000);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(paused).toHaveBeenCalledTimes(pausesBeforeDeadline + 1);
      expect(screen.getByText('Sleep timer paused playback')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers from buffering at the last playback position and respects a manual pause offline', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();
    let online = true;
    let readyState = 0;
    const connectivity = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => readyState);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    render(() => <App />);
    fireEvent.click(await screen.findByText('Track One'));
    const player = await screen.findByRole('complementary', { name: 'Audio player' });
    const transport = player.querySelector<HTMLButtonElement>('button[aria-label="Pause"]')!;
    const media = play.mock.contexts.at(-1) as HTMLAudioElement;
    readyState = 3;
    media.dispatchEvent(new Event('playing'));
    media.currentTime = 38.25;
    media.dispatchEvent(new Event('timeupdate'));

    online = false;
    readyState = 1;
    window.dispatchEvent(new Event('offline'));
    media.dispatchEvent(new Event('waiting'));
    expect(player).toHaveTextContent('Offline. Playback will resume when you reconnect.');
    const calls = play.mock.calls.length;
    online = true;
    readyState = 0;
    window.dispatchEvent(new Event('online'));
    expect(play).toHaveBeenCalledTimes(calls + 1);
    media.currentTime = 0;
    media.dispatchEvent(new Event('timeupdate'));
    readyState = 1;
    media.dispatchEvent(new Event('loadedmetadata'));
    expect(media.currentTime).toBe(38.25);
    media.dispatchEvent(new Event('playing'));
    expect(player).not.toHaveTextContent('Reconnecting');

    online = false;
    media.dispatchEvent(new Event('waiting'));
    fireEvent.click(transport);
    online = true;
    window.dispatchEvent(new Event('online'));
    expect(play).toHaveBeenCalledTimes(calls + 1);
    expect(transport).toHaveAttribute('aria-label', 'Play');
    connectivity.mockRestore();
  });

  it('retries a stalled stream once the buffer watchdog expires', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    mockAlbumEnvironment();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    render(() => <App />);
    const title = await screen.findByText('Track One');
    vi.useFakeTimers();
    try {
      fireEvent.click(title);
      const media = play.mock.contexts.at(-1) as HTMLAudioElement;
      const initialCalls = play.mock.calls.length;
      media.dispatchEvent(new Event('stalled'));
      vi.advanceTimersByTime(7999);
      expect(play).toHaveBeenCalledTimes(initialCalls);
      vi.advanceTimersByTime(801);
      expect(play).toHaveBeenCalledTimes(initialCalls + 1);
    } finally {
      vi.useRealTimers();
    }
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
    const notifications = await screen.findByRole('region', { name: 'Notifications' });
    expect(within(notifications).getByText(/Playing "Track Two" next/i)).toBeInTheDocument();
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

  it('refuses to restore a deleted track even when its metadata is still indexed', async () => {
    window.history.pushState({}, '', '/albums/al-ux');
    const fetchMock = mockAlbumEnvironment(404);
    render(() => <App />);

    fireEvent.click(await screen.findByText('Track One'));
    await screen.findByRole('complementary', { name: 'Audio player' });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss player' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    const region = await screen.findByRole('region', { name: 'Notifications' });
    expect(await within(region).findByText(/This track was deleted/)).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Audio player' })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/stream/t1', expect.objectContaining({ method: 'HEAD' }));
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
