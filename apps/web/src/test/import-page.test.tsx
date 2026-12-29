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

  it('bounds staged audio and disables submission when the shared import queue is full', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'listener', role: 'member' }, csrf_token: 'csrf-test' });
      }
      if (url.startsWith('/api/v1/imports')) {
        return jsonResp({
          capabilities: { import_dir_configured: true, yt_dlp_available: true, ffmpeg_available: true },
          summary: { total: 0, queued: 0, active: 0, completed: 0, failed: 0, queue_limit: 50, queue_used: 50 },
          jobs: [],
        });
      }
      return jsonResp({});
    }));
    try {
      const { container } = render(() => <App />);
      expect(await screen.findByText('50 / 50 slots used')).toBeInTheDocument();
      const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const files = Array.from({ length: 52 }, (_, index) => new File(['fixture'], `file-${index}.wav`));
      fireEvent.change(picker, { target: { files } });
      expect(screen.getByText('50 files selected')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Upload 50 files' })).toBeDisabled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
