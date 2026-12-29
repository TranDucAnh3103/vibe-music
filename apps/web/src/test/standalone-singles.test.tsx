import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import { App } from '../app/App';
import { setLanguage } from '../lib/i18n';
import { albumLinkId, isSyntheticSingleAlbum } from '../features/library/libraryApi';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Standalone singles rendering (no fake Unknown Album cards)', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/library');
    window.localStorage.clear();
    setLanguage('en');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('en');
  });

  it('identifies synthetic single albums cleanly', () => {
    expect(isSyntheticSingleAlbum({ name: 'Unknown Album' })).toBe(true);
    expect(isSyntheticSingleAlbum({ name: '  singles  ' })).toBe(true);
    expect(isSyntheticSingleAlbum({ name: '' })).toBe(true);
    expect(isSyntheticSingleAlbum({ name: 'Maroon 5' })).toBe(false);
    expect(albumLinkId({ album: 'Unknown Album', album_id: 'al-unknown' })).toBeUndefined();
    expect(albumLinkId({ album: 'A real album', album_id: 'al-1' })).toBe('al-1');
  });

  it('renders a legacy single URL with its track title and without album management', async () => {
    window.history.replaceState({}, '', '/albums/synthetic');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-s' });
      }
      if (url.endsWith('/api/v1/library/albums/synthetic')) {
        return jsonResp({
          id: 'synthetic', name: 'Unknown Album', artist: 'Various Artists', duration_sec: 120,
          tracks: [{ id: 'single', title: 'Solo track', artist: 'One artist', album: 'Unknown Album', album_id: 'synthetic', duration_sec: 120 }],
        });
      }
      if (url.includes('/api/v1/favorites')) return jsonResp({ favorites: [] });
      if (url.includes('/api/v1/playlists')) return jsonResp({ playlists: [] });
      return jsonResp({});
    }));
    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Solo track' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save album' })).not.toBeInTheDocument();
    expect(screen.queryByText('Unknown Album')).not.toBeInTheDocument();
  });

  it('shows only the current artist’s tracks from a shared synthetic album', async () => {
    window.history.replaceState({}, '', '/artists/solo');
    const synthetic = { id: 'legacy', name: 'Unknown Album', artist: 'Solo', artist_id: 'solo', song_count: 2 };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-s' });
      }
      if (url.endsWith('/api/v1/library/artists/solo')) return jsonResp({ id: 'solo', name: 'Solo', albums: [synthetic] });
      if (url.endsWith('/api/v1/library/albums/legacy')) return jsonResp({
        ...synthetic,
        tracks: [
          { id: 'solo-track', title: 'Solo recording', artist: 'Solo', duration_sec: 80 },
          { id: 'another-track', title: 'Another recording', artist: 'Another artist', duration_sec: 90 },
        ],
      });
      if (url.includes('/api/v1/favorites')) return jsonResp({ favorites: [] });
      if (url.includes('/api/v1/playlists')) return jsonResp({ playlists: [] });
      return jsonResp({});
    }));
    render(() => <App />);
    expect(await screen.findByText('Solo recording')).toBeInTheDocument();
    expect(screen.queryByText('Another recording')).not.toBeInTheDocument();
    expect(screen.queryByText('Unknown Album')).not.toBeInTheDocument();
  });

  it('hides Unknown Album card on /library and renders its track under Singles', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-s' });
      }
      if (url.includes('/api/v1/library/albums?')) {
        return jsonResp({
          albums: [
            {
              id: 'al-unknown',
              name: 'Unknown Album',
              artist: 'Various Artists',
              song_count: 1,
              duration_sec: 195,
            },
            {
              id: 'al-real',
              name: 'Maroon 5',
              artist: 'Maroon 5',
              song_count: 2,
              duration_sec: 410,
            },
          ],
        });
      }
      if (url.endsWith('/api/v1/library/albums/al-unknown')) {
        return jsonResp({
          id: 'al-unknown',
          name: 'Unknown Album',
          artist: 'Various Artists',
          song_count: 1,
          duration_sec: 195,
          tracks: [
            {
              id: 'tr-single-1',
              title: 'Never Be Alone',
              artist: 'TheFatRat',
              album: 'Unknown Album',
              album_id: 'al-unknown',
              cover_art_id: 'tr-single-1',
              duration_sec: 195,
            },
          ],
        });
      }
      if (url.includes('/api/v1/library/folders')) return jsonResp({ folders: [] });
      if (url.includes('/api/v1/favorites')) return jsonResp({ favorites: [] });
      if (url.includes('/api/v1/playlists')) return jsonResp({ playlists: [] });
      return jsonResp({});
    }));

    render(() => <App />);
    expect(await screen.findByText('Singles')).toBeInTheDocument();
    expect(screen.getByText('Never Be Alone')).toBeInTheDocument();
    expect(screen.getByText('TheFatRat')).toBeInTheDocument();
    expect(screen.getAllByText('Maroon 5').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Unknown Album')).not.toBeInTheDocument();
  });
});
