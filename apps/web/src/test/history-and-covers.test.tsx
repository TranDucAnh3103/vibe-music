import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';
import { CoverArt } from '../components/CoverArt';
import { dedupeHistory, type HistoryEntry } from '../features/playlists/playlistsApi';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('listening history dedupe and artwork coverage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('dedupeHistory keeps only the newest entry per track_id', () => {
    const entries: HistoryEntry[] = [
      { id: 3, track_id: 'tr-1', title: 'Chuyện Rằng 1', artist: 'Thịnh Suy', album: 'Unknown Album', duration_sec: 272, played_at: '2026-12-29T07:40:00Z' },
      { id: 2, track_id: 'tr-1', title: 'Chuyện Rằng 1', artist: 'Thịnh Suy', album: 'Unknown Album', duration_sec: 272, played_at: '2026-12-29T07:39:00Z' },
      { id: 1, track_id: 'tr-2', title: 'Đường Tôi Chở Em Về', artist: 'buitruonglinh', album: 'Unknown Album', duration_sec: 278, played_at: '2026-12-29T07:35:00Z' },
    ];
    const result = dedupeHistory(entries);
    expect(result).toHaveLength(2);
    expect(result[0]?.id).toBe(3);
    expect(result[1]?.track_id).toBe('tr-2');
  });

  it('renders deterministic vinyl-sleeve SVG artwork when cover src is absent', () => {
    const { container } = render(() => (
      <div>
        <CoverArt alt="Track Alpha" />
        <CoverArt alt="Track Beta" />
      </div>
    ));
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(2);
    expect(svgs[0]?.innerHTML).not.toBe(svgs[1]?.innerHTML);
  });

  it('renders artwork thumbnails on every AlbumDetailPage track row and hides redundant album text', async () => {
    window.history.pushState({}, '', '/albums/al-3');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return jsonResp({ user: { id: 'u-1', username: 'owner', role: 'admin' }, csrf_token: 'csrf-1' });
      }
      if (url === '/api/v1/library/albums/al-3') {
        return jsonResp({
          id: 'al-3',
          name: 'Unknown Album',
          artist: 'Unknown Artist',
          song_count: 2,
          duration_sec: 43,
          tracks: [
            { id: 't-1', title: 'jR song_phone.mp3', artist: 'Unknown Artist', album: 'Unknown Album', album_id: 'al-3', duration_sec: 19 },
            { id: 't-2', title: 'mii_channel_music.mp3', artist: 'Unknown Artist', album: 'Unknown Album', album_id: 'al-3', duration_sec: 24 },
          ],
        });
      }
      if (url === '/api/v1/favorites') return jsonResp({ favorites: [] });
      if (url === '/api/v1/playlists') return jsonResp({ playlists: [] });
      if (url.startsWith('/api/v1/history')) return jsonResp({ history: [] });
      return jsonResp({});
    });

    const { container } = render(() => <App />);
    expect(await screen.findByText('jR song_phone.mp3')).toBeInTheDocument();
    const rows = container.querySelectorAll('ol li');
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(row.textContent).not.toContain('· Unknown Album');
    }
  });

  it('deduplicates HomePage Recently Played rows and avoids duplicate history POSTs on pause/resume', async () => {
    window.history.pushState({}, '', '/');
    const historyPosts: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return jsonResp({ user: { id: 'u-1', username: 'owner', role: 'admin' }, csrf_token: 'csrf-1' });
      }
      if (url === '/api/v1/favorites') return jsonResp({ favorites: [] });
      if (url === '/api/v1/playlists') return jsonResp({ playlists: [] });
      if (url === '/api/v1/library/albums' || url.startsWith('/api/v1/library/albums?')) {
        return jsonResp({ albums: [] });
      }
      if (url.startsWith('/api/v1/library/artists')) return jsonResp({ artists: [] });
      if (url === '/api/v1/history' && init?.method === 'POST') {
        historyPosts.push(JSON.parse(String(init.body ?? '{}')));
        return jsonResp({ entry: { id: 99 } }, 201);
      }
      if (url.startsWith('/api/v1/history')) {
        return jsonResp({
          history: [
            { id: 3, track_id: 'tr-1', title: 'Chuyện Rằng 1', artist: 'Thịnh Suy', album: 'Unknown Album', duration_sec: 28, played_at: '2026-12-29T07:40:00Z' },
            { id: 2, track_id: 'tr-1', title: 'Chuyện Rằng 1', artist: 'Thịnh Suy', album: 'Unknown Album', duration_sec: 28, played_at: '2026-12-29T07:39:00Z' },
            { id: 1, track_id: 'tr-2', title: 'Other Track', artist: 'Artist B', album: 'Unknown Album', duration_sec: 120, played_at: '2026-12-29T07:35:00Z' },
          ],
        });
      }
      return jsonResp({});
    });

    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play');
    render(() => <App />);
    const songItems = await screen.findAllByText('Chuyện Rằng 1');
    expect(songItems).toHaveLength(1);

    // Start playing, simulate >10s progress (should record once), then pause/resume and simulate more progress.
    fireEvent.click(songItems[0]!);
    const media = playSpy.mock.contexts.at(-1) as HTMLAudioElement;
    media.dispatchEvent(new Event('playing'));
    for (let sec = 0; sec <= 12; sec += 1) {
      media.currentTime = sec;
      media.dispatchEvent(new Event('timeupdate'));
    }
    await waitFor(() => expect(historyPosts).toHaveLength(1));

    // Pause, resume, re-seek, and advance again on the exact same track -> must NOT post again.
    const player = screen.getByRole('complementary', { name: 'Audio player' });
    fireEvent.click(player.querySelector<HTMLButtonElement>('button[aria-label="Pause"]')!);
    fireEvent.click(player.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!);
    media.dispatchEvent(new Event('playing'));
    for (let sec = 13; sec <= 25; sec += 1) {
      media.currentTime = sec;
      media.dispatchEvent(new Event('timeupdate'));
    }
    expect(historyPosts).toHaveLength(1);
  });
});
