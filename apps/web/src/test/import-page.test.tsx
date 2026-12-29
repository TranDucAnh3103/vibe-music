import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { App } from '../app/App';
import { setLanguage } from '../lib/i18n';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

class MockXHR {
  static instances: MockXHR[] = [];
  method = '';
  url = '';
  withCredentials = false;
  headers: Record<string, string> = {};
  body: FormData | null = null;
  status = 201;
  responseText = '';
  upload = {
    addEventListener: (_type: string, cb: (ev: { lengthComputable: boolean; loaded: number; total: number }) => void) => {
      this.uploadProgressCb = cb;
    },
  };
  private listeners: Record<string, Array<() => void>> = {};
  private uploadProgressCb?: (ev: { lengthComputable: boolean; loaded: number; total: number }) => void;

  constructor() {
    MockXHR.instances.push(this);
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(key: string, value: string) {
    this.headers[key] = value;
  }

  addEventListener(type: string, cb: () => void) {
    this.listeners[type] = this.listeners[type] ?? [];
    this.listeners[type].push(cb);
  }

  send(body: FormData) {
    this.body = body;
    this.uploadProgressCb?.({ lengthComputable: true, loaded: 100, total: 100 });
    this.responseText = JSON.stringify({
      job: {
        id: 'up-1',
        user_id: 'u-1',
        source_type: 'upload',
        title: String(body.get('title') ?? 'Uploaded'),
        artist: String(body.get('artist') ?? ''),
        album: String(body.get('album') ?? ''),
        status: 'completed',
        progress: 100,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
    for (const cb of this.listeners.load ?? []) cb();
  }
}

describe('ImportPage (Files/Folder & YouTube Queue)', () => {
  const originalXHR = globalThis.XMLHttpRequest;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    window.history.replaceState({}, '', '/import');
    window.localStorage.clear();
    setLanguage('en');
    MockXHR.instances = [];
    vi.stubGlobal('XMLHttpRequest', MockXHR);
    URL.createObjectURL = vi.fn(() => 'blob:mock-cover-preview');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.XMLHttpRequest = originalXHR;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    setLanguage('en');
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
        organize: true,
        fetch_metadata: true,
      });
    });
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

    const { container } = render(() => <App />);
    expect(await screen.findByText('50 / 50 slots used')).toBeInTheDocument();
    const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = Array.from({ length: 52 }, (_, index) => new File(['fixture'], `file-${index}.wav`));
    fireEvent.change(picker, { target: { files } });
    expect(screen.getByText('50 files selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload 50 files' })).toBeDisabled();
  });

  it('auto-detects companion cover.jpg from folder selection and sends metadata + cover + organize on upload', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-upload' });
      }
      if (url.startsWith('/api/v1/imports')) {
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
      return jsonResp({});
    }));

    const { container } = render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Import Music' })).toBeInTheDocument();

    const folderInput = container.querySelector<HTMLInputElement>('input[webkitdirectory]')!;
    const trackFile = new File(['audio-bytes'], '01 - Original Artist - Midnight.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(trackFile, 'webkitRelativePath', { value: 'Album/01 - Original Artist - Midnight.mp3' });
    const coverFile = new File(['img-bytes'], 'cover.jpg', { type: 'image/jpeg' });
    Object.defineProperty(coverFile, 'webkitRelativePath', { value: 'Album/cover.jpg' });

    fireEvent.change(folderInput, { target: { files: [trackFile, coverFile] } });

    expect(await screen.findByText('Auto-detected from folder')).toBeInTheDocument();
    expect(screen.getByAltText('Cover art preview')).toHaveAttribute('src', 'blob:mock-cover-preview');
    expect(screen.getByText('1 file selected')).toBeInTheDocument();

    // Fill shared metadata fields
    fireEvent.input(screen.getByLabelText('Artist'), { target: { value: 'Đen' } });
    fireEvent.input(screen.getByLabelText('Album artist (optional)'), { target: { value: 'Đen Vâu' } });
    fireEvent.input(screen.getByLabelText('Album'), { target: { value: 'Show Của Đen' } });
    fireEvent.input(screen.getByLabelText('Genre'), { target: { value: 'Rap' } });
    fireEvent.input(screen.getByLabelText('Year'), { target: { value: '2026' } });

    // Edit per-track title & track number
    fireEvent.click(screen.getByRole('button', { name: /Tags for 01 - Original Artist - Midnight.mp3/i }));
    const titleInput = screen.getByLabelText('Title');
    expect(titleInput).toHaveValue('Midnight');
    fireEvent.input(titleInput, { target: { value: 'Đêm Khuya' } });
    fireEvent.input(screen.getByLabelText('Track #'), { target: { value: '3' } });

    fireEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }));

    await waitFor(() => {
      expect(MockXHR.instances.length).toBe(1);
    });
    const fd = MockXHR.instances[0]!.body!;
    expect(MockXHR.instances[0]!.url).toBe('/api/v1/imports/upload');
    expect(fd.get('title')).toBe('Đêm Khuya');
    expect(fd.get('artist')).toBe('Đen');
    expect(fd.get('album_artist')).toBe('Đen Vâu');
    expect(fd.get('album')).toBe('Show Của Đen');
    expect(fd.get('genre')).toBe('Rap');
    expect(fd.get('year')).toBe('2026');
    expect(fd.get('track_number')).toBe('3');
    expect(fd.get('organize')).toBe('true');
    const uploadedCover = fd.get('cover') as File | null;
    expect(uploadedCover).not.toBeNull();
    expect(uploadedCover?.name).toBe('cover.jpg');
    expect(fd.get('cover_if_missing')).toBe('true');
  });

  it('uses companion artwork only in the corresponding folder', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-upload' });
      }
      if (url.startsWith('/api/v1/imports')) return jsonResp({
        capabilities: { import_dir_configured: true, max_upload_bytes: 67108864 },
        summary: { total: 0, queued: 0, active: 0, completed: 0, failed: 0 }, jobs: [],
      });
      return jsonResp({});
    }));
    const file = (path: string, type: string) => {
      const item = new File([path], path.split('/').at(-1)!, { type });
      Object.defineProperty(item, 'webkitRelativePath', { value: path });
      return item;
    };
    const { container } = render(() => <App />);
    await screen.findByRole('heading', { name: 'Import Music' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[webkitdirectory]')!, {
      target: { files: [
        file('Mix/A/one.mp3', 'audio/mpeg'), file('Mix/A/cover.jpg', 'image/jpeg'),
        file('Mix/B/two.mp3', 'audio/mpeg'), file('Mix/B/folder.png', 'image/png'),
        file('Mix/C/three.mp3', 'audio/mpeg'),
      ] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Upload 3 files' }));
    await waitFor(() => expect(MockXHR.instances).toHaveLength(3));
    const sent = new Map(MockXHR.instances.map(({ body }) => [body?.get('relative_path'), body]));
    expect((sent.get('Mix/A/one.mp3')?.get('cover') as File).name).toBe('cover.jpg');
    expect((sent.get('Mix/B/two.mp3')?.get('cover') as File).name).toBe('folder.png');
    expect(sent.get('Mix/C/three.mp3')?.get('cover')).toBeNull();
    expect(sent.get('Mix/C/three.mp3')?.get('artist')).toBeNull();
    expect(sent.get('Mix/C/three.mp3')?.get('album')).toBeNull();
  });

  it('probes a YouTube link, shows preview, prefills metadata, and submits overrides', async () => {
    let probeBody: unknown = null;
    let queuedBody: unknown = null;

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-yt' });
      }
      if (url.endsWith('/api/v1/imports/youtube/probe') && init?.method === 'POST') {
        probeBody = JSON.parse(String(init.body ?? '{}'));
        return jsonResp({
          title: 'Lối Nhỏ',
          artist: 'Đen',
          album: 'Lối Nhỏ Single',
          album_artist: 'Đen',
          genre: 'Hip-Hop',
          year: 2019,
          duration_sec: 252,
          thumbnail_url: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
          is_playlist: false,
          entry_count: 1,
        });
      }
      if (url.endsWith('/api/v1/imports/youtube') && init?.method === 'POST') {
        queuedBody = JSON.parse(String(init.body ?? '{}'));
        return jsonResp({ expanded_count: 0, jobs: [] }, 202);
      }
      if (url.startsWith('/api/v1/imports')) {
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
      return jsonResp({});
    }));

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Import Music' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /YouTube & Playlist/i }));
    const fetchBtn = screen.getByRole('button', { name: /Fetch info/i });
    expect(fetchBtn).toBeDisabled();

    fireEvent.input(screen.getByLabelText(/YouTube video or playlist links/i), {
      target: { value: 'https://www.youtube.com/watch?v=abc123' },
    });
    expect(fetchBtn).toBeEnabled();
    fireEvent.click(fetchBtn);

    await waitFor(() => {
      expect(probeBody).toEqual({ url: 'https://www.youtube.com/watch?v=abc123' });
    });

    const preview = await screen.findByLabelText('YouTube preview');
    expect(within(preview).getByText('Lối Nhỏ')).toBeInTheDocument();
    expect(within(preview).getByText('4:12')).toBeInTheDocument();
    expect(within(preview).getByText('Hip-Hop')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('Lối Nhỏ');
    expect(screen.getByLabelText('Artist')).toHaveValue('Đen');
    expect(screen.getByLabelText('Album')).toHaveValue('');
    expect(screen.getByLabelText('Album artist')).toHaveValue('');
    expect(screen.getByLabelText('Genre')).toHaveValue('Hip-Hop');
    expect(screen.getByLabelText('Year')).toHaveValue(2019);

    fireEvent.input(screen.getByLabelText('Album'), { target: { value: 'Tuyển Tập Đen' } });
    fireEvent.input(screen.getByLabelText('Album artist'), { target: { value: 'Đen' } });
    fireEvent.click(screen.getByRole('button', { name: /Queue MP3 Download/i }));

    await waitFor(() => {
      expect(queuedBody).toEqual({
        urls: ['https://www.youtube.com/watch?v=abc123'],
        folder: '',
        title: 'Lối Nhỏ',
        artist: 'Đen',
        album_artist: 'Đen',
        album: 'Tuyển Tập Đen',
        genre: 'Hip-Hop',
        year: 2019,
        organize: true,
        fetch_metadata: true,
      });
    });
  });

  it('renders metadata pills, cover indicator, Open Library link, and preserves backend error details in Vietnamese', async () => {
    setLanguage('vi');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-vi' });
      }
      if (url.startsWith('/api/v1/imports')) {
        return jsonResp({
          capabilities: {
            import_dir_configured: true,
            yt_dlp_available: true,
            ffmpeg_available: true,
            max_upload_bytes: 67108864,
          },
          summary: { total: 2, queued: 0, active: 0, completed: 1, failed: 1 },
          jobs: [
            {
              id: 'done-1',
              user_id: 'u-1',
              source_type: 'upload',
              title: 'Bài Hát Đẹp',
              artist: 'Nghệ Sĩ A',
              album_artist: 'Nghệ Sĩ Album',
              album: 'Album Đầu Tay',
              genre: 'Indie',
              year: 2025,
              track_number: 2,
              has_cover: true,
              status: 'completed',
              progress: 100,
              output_path: '/music/imports/Nghệ Sĩ A/Album Đầu Tay/02 Bài Hát Đẹp.mp3',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            {
              id: 'fail-1',
              user_id: 'u-1',
              source_type: 'youtube',
              title: 'Video Bị Chặn',
              status: 'failed',
              progress: 0,
              error_message: 'yt-dlp: ERROR: Video unavailable in your country',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        });
      }
      return jsonResp({});
    }));

    render(() => <App />);

    expect(await screen.findByText('Bài Hát Đẹp')).toBeInTheDocument();
    expect(screen.getByText('Nghệ Sĩ A')).toBeInTheDocument();
    expect(screen.getByText('Nghệ Sĩ Album')).toBeInTheDocument();
    expect(screen.getByText('Album Đầu Tay')).toBeInTheDocument();
    expect(screen.getByText('Indie')).toBeInTheDocument();
    expect(screen.getByText('2025')).toBeInTheDocument();
    expect(screen.getByText('Bài 2')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Có ảnh bìa' })).toBeInTheDocument();

    // Auto-index hint + Open Library / View in Library links
    expect(
      screen.getByText('Gonic tự động lập chỉ mục bài mới trong vài giây sau khi nhập xong.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mở Thư viện' })).toHaveAttribute('href', '/library');
    expect(screen.getByRole('link', { name: 'Xem trong Thư viện' })).toHaveAttribute('href', '/library');

    // Backend diagnostic error is NOT swallowed by generic Vietnamese fallback
    expect(screen.getByText('yt-dlp: ERROR: Video unavailable in your country')).toBeInTheDocument();
  });

  it('omits unedited filename-guessed metadata fields on upload so embedded ID3 tags stay intact', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-raw' });
      }
      if (url.startsWith('/api/v1/imports')) {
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
      return jsonResp({});
    }));

    const { container } = render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Import Music' })).toBeInTheDocument();

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const trackFile = new File(['audio-bytes'], '02 - Filename Artist - Filename Title.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(trackFile, 'webkitRelativePath', { value: 'ArtistDir/AlbumDir/02 - Filename Artist - Filename Title.mp3' });

    fireEvent.change(fileInput, { target: { files: [trackFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }));

    await waitFor(() => {
      expect(MockXHR.instances.length).toBe(1);
    });
    const fd = MockXHR.instances[0]!.body!;
    expect(fd.get('title')).toBeNull();
    expect(fd.get('artist')).toBeNull();
    expect(fd.get('album')).toBeNull();
    expect(fd.get('track_number')).toBeNull();
    expect(fd.get('organize')).toBe('true');
  });

  it('clears stale YouTube playlist probe preview when replaced with a different single URL', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-probe' });
      }
      if (url.endsWith('/api/v1/imports/youtube/probe') && init?.method === 'POST') {
        return jsonResp({
          title: 'Demo Playlist',
          artist: 'Artist',
          album: 'Demo Playlist',
          album_artist: 'Artist',
          genre: 'Pop',
          year: 2026,
          duration_sec: 0,
          thumbnail_url: 'https://i.ytimg.com/vi/pl1/hqdefault.jpg',
          is_playlist: true,
          entry_count: 5,
        });
      }
      if (url.startsWith('/api/v1/imports')) {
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
      return jsonResp({});
    }));

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Import Music' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /YouTube & Playlist/i }));
    const textarea = screen.getByLabelText(/YouTube video or playlist links/i);
    fireEvent.input(textarea, {
      target: { value: 'https://www.youtube.com/playlist?list=PL999' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Fetch info/i }));

    expect(await screen.findByLabelText('YouTube preview')).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();

    // Replace with a different single video URL: preview disappears and Title input returns.
    fireEvent.input(textarea, {
      target: { value: 'https://www.youtube.com/watch?v=newVideo123' },
    });
    await waitFor(() => {
      expect(screen.queryByLabelText('YouTube preview')).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
  });
});
