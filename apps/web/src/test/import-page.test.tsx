import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ImportPage (Files/Folder & YouTube Queue)', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/import');
    window.localStorage.clear();
  });

  it('loads server queue, switches to YouTube tab, and queues playlist URLs', async () => {
    let postedBody: unknown = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/me')) {
        return jsonResp({
          user: { id: 'u-1', username: 'admin', role: 'admin' },
          csrf_token: 'csrf-test',
        });
      }
      if (url.includes('/api/v1/favorites')) return jsonResp({ favorites: [] });
      if (url.includes('/api/v1/playlists')) return jsonResp({ playlists: [] });
      if (url.includes('/api/v1/imports/youtube') && init?.method === 'POST') {
        postedBody = JSON.parse(String(init.body ?? '{}'));
        return jsonResp(
          {
            expanded_count: 2,
            jobs: [
              {
                id: 'j1',
                user_id: 'u-1',
                source_type: 'youtube',
                title: 'Track One',
                status: 'queued',
                progress: 0,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          },
          202,
        );
      }
      if (url.includes('/api/v1/imports')) {
        return jsonResp({
          capabilities: {
            import_dir_configured: true,
            yt_dlp_available: true,
            ffmpeg_available: true,
            max_upload_bytes: 67108864,
          },
          summary: { total: 0, queued: 0, active: 0, completed: 0, failed: 0 },
          jobs: [],
        });
      }
      return jsonResp({ status: 'ok' });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => <App />);

    expect(await screen.findByRole('heading', { name: 'Import Music' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Choose Files/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Choose Folder/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /YouTube & Playlist/i }));
    const textarea = screen.getByLabelText(/YouTube video or playlist links/i);
    fireEvent.input(textarea, {
      target: { value: 'https://www.youtube.com/playlist?list=PL123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Queue MP3 Download/i }));

    await waitFor(() => {
      expect(postedBody).toEqual({
        urls: ['https://www.youtube.com/playlist?list=PL123456'],
        folder: '',
      });
    });

    vi.unstubAllGlobals();
  });
});
