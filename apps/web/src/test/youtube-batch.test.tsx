import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';
import { setLanguage } from '../lib/i18n';
import {
  MAX_MIX_VIDEOS,
  YOUTUBE_CHUNK_SIZE,
  createYouTubeBatchPlan,
  isYouTubeMixUrl,
  parseYouTubeLinks,
} from '../features/import/youtubeBatch';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('YouTube batching, Mix cap, and child-link extraction', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/import');
    window.localStorage.clear();
    setLanguage('en');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('en');
  });

  it('deduplicates links, ignores comments/invalid lines, detects Mix URLs, and chunks at 50', () => {
    expect(isYouTubeMixUrl('https://www.youtube.com/watch?v=abc&list=RDabc&start_radio=1')).toBe(true);
    expect(isYouTubeMixUrl('https://www.youtube.com/playlist?list=PLxyz123')).toBe(false);

    const parsed = parseYouTubeLinks([
      '# exported links',
      'not a url',
      'https://www.youtube.com/watch?v=vid001&t=5s',
      'https://youtu.be/vid001',
      'https://www.youtube.com/watch?v=vid002',
    ].join('\n'));
    expect(parsed.urls).toEqual([
      'https://www.youtube.com/watch?v=vid001',
      'https://www.youtube.com/watch?v=vid002',
    ]);
    expect(parsed.duplicateCount).toBe(1);
    expect(parsed.invalidCount).toBe(1);

    const manyUrls = Array.from({ length: 120 }, (_, i) => `https://www.youtube.com/watch?v=id${i}`);
    const savedPlan = createYouTubeBatchPlan({
      title: 'Big Playlist',
      urls: manyUrls,
      isMix: false,
      meta: { folder: '', album: 'Big Playlist', album_artist: 'Various Artists', organize: true, fetch_metadata: true },
    });
    expect(savedPlan.chunks.map((c) => c.urls.length)).toEqual([YOUTUBE_CHUNK_SIZE, YOUTUBE_CHUNK_SIZE, 20]);

    const mixPlan = createYouTubeBatchPlan({
      title: 'Mix List',
      urls: manyUrls,
      isMix: true,
      meta: { folder: '', album: 'Mix List', album_artist: 'Various Artists', organize: true, fetch_metadata: true },
    });
    expect(mixPlan.totalUrls).toBe(MAX_MIX_VIDEOS);
    expect(mixPlan.chunks).toHaveLength(1);
  });

  it('splits 120 pasted links into 3 chunks of 50 under one shared album and sends chunk 1 first', async () => {
    const queuedPayloads: Array<{ urls: string[]; album?: string; album_artist?: string; batch_id?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-batch' });
      }
      if (url.endsWith('/api/v1/imports/youtube') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        queuedPayloads.push(body);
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
          summary: { total: 0, queued: 0, active: 0, completed: 0, failed: 0, queue_limit: 50, queue_used: 0 },
          jobs: [],
        });
      }
      return jsonResp({});
    }));

    render(() => <App />);
    expect(await screen.findByRole('heading', { name: 'Import Music' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /YouTube & Playlist/i }));

    const links = Array.from({ length: 120 }, (_, i) => `https://www.youtube.com/watch?v=track${i}`);
    fireEvent.input(screen.getByLabelText(/YouTube video or playlist links/i), {
      target: { value: links.join('\n') },
    });
    expect(screen.getByText('3 chunks (50 links/chunk) · 1 album')).toBeInTheDocument();

    fireEvent.input(screen.getByLabelText('Album'), { target: { value: 'Mega Mix 2026' } });
    const submitBtn = screen.getByRole('button', { name: /Queue MP3 Download/i });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(queuedPayloads).toHaveLength(1);
    });
    expect(queuedPayloads[0]!.urls).toHaveLength(50);
    expect(queuedPayloads[0]!.album).toBe('Mega Mix 2026');
    expect(queuedPayloads[0]!.album_artist).toBe('Various Artists');
    expect(queuedPayloads[0]!.batch_id).toBeTruthy();

    expect(await screen.findByText('Chunked YouTube Batch')).toBeInTheDocument();
    expect(screen.getByText('Chunk 1: 0/50')).toBeInTheDocument();
    expect(screen.getByText('Chunk 2: 0/50')).toBeInTheDocument();
    expect(screen.getByText('Chunk 3: 0/20')).toBeInTheDocument();
  });

  it('auto-shows Mix cap badge and extracted child links after probing a Mix URL', async () => {
    const entries = Array.from({ length: 8 }, (_, index) => ({
      id: `m${index + 1}`,
      url: `https://www.youtube.com/watch?v=m${index + 1}`,
      title: `Mix Song ${index + 1}`,
      artist: `Artist ${index + 1}`,
    }));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-mix' });
      }
      if (url.endsWith('/api/v1/imports/youtube/probe') && init?.method === 'POST') {
        return jsonResp({
          title: 'My Mix',
          artist: '',
          album: 'My Mix',
          album_artist: 'Various Artists',
          genre: '',
          year: 0,
          duration_sec: 0,
          thumbnail_url: '',
          is_playlist: true,
          is_mix: true,
          max_applied: 20,
          truncated: true,
          entry_count: entries.length,
          entries,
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
      target: { value: 'https://www.youtube.com/watch?v=m1&list=RDm1&start_radio=1' },
    });
    expect(screen.getByText('Mix · max 20 videos')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Fetch info/i }));
    expect(await screen.findByText('8 extracted links')).toBeInTheDocument();
    expect(screen.getByText('Mix Song 1')).toBeInTheDocument();
    expect(screen.queryByText('Mix Song 8')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 8 tracks' }));
    expect(screen.getByText('Mix Song 8')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer tracks' }));
    expect(screen.queryByText('Mix Song 8')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand into box' }));
    expect(textarea).toHaveValue(entries.map(({ url }) => url).join('\n'));
  });

  it('hides shared Artist override for playlists and supports queue pause, select-all, and bulk delete', async () => {
    const queuedPayloads: Record<string, unknown>[] = [];
    const pausedBodies: Record<string, unknown>[] = [];
    const bulkCancelBodies: Record<string, unknown>[] = [];
    const bulkDeleteBodies: Record<string, unknown>[] = [];
    let currentJobs = [
      {
        id: 'j-1',
        user_id: 'u-1',
        source_type: 'youtube',
        title: 'Song One',
        artist: 'Channel A',
        album: 'Other music',
        album_artist: 'Various Artists',
        status: 'queued',
        progress: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: 'j-2',
        user_id: 'u-1',
        source_type: 'youtube',
        title: 'Song Two',
        artist: 'Channel B',
        album: 'Other music',
        album_artist: 'Various Artists',
        status: 'queued',
        progress: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];
    let paused = false;

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResp({ user: { id: 'u-1', username: 'admin', role: 'admin' }, csrf_token: 'csrf-bulk' });
      }
      if (url.endsWith('/api/v1/imports/youtube/probe') && init?.method === 'POST') {
        return jsonResp({
          title: 'Other music',
          artist: 'Should Not Leak',
          album: 'Other music',
          album_artist: 'Various Artists',
          genre: '',
          year: 0,
          duration_sec: 0,
          thumbnail_url: '',
          is_playlist: true,
          is_mix: false,
          entry_count: 2,
          entries: [
            { id: 'v1', url: 'https://www.youtube.com/watch?v=v1', title: 'Track 1', artist: 'Channel A' },
            { id: 'v2', url: 'https://www.youtube.com/watch?v=v2', title: 'Track 2', artist: 'Channel B' },
          ],
        });
      }
      if (url.endsWith('/api/v1/imports/youtube') && init?.method === 'POST') {
        queuedPayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        return jsonResp({ expanded_count: 2, jobs: [] }, 202);
      }
      if (url.endsWith('/api/v1/imports/queue/pause') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        pausedBodies.push(body);
        paused = Boolean(body.paused);
        return jsonResp({ paused });
      }
      if (url.endsWith('/api/v1/imports/bulk/cancel') && init?.method === 'POST') {
        bulkCancelBodies.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        currentJobs = currentJobs.map((j) => ({ ...j, status: 'cancelled' }));
        return jsonResp({ cancelled: 2 });
      }
      if (url.endsWith('/api/v1/imports/bulk/delete') && init?.method === 'POST') {
        bulkDeleteBodies.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        currentJobs = [];
        return jsonResp({ removed: 2 });
      }
      if (url.startsWith('/api/v1/imports')) {
        const queued = currentJobs.filter((j) => j.status === 'queued').length;
        return jsonResp({
          capabilities: {
            import_dir_configured: true,
            yt_dlp_available: true,
            ffmpeg_available: true,
            max_upload_bytes: 67108864,
          },
          summary: { total: currentJobs.length, queued, active: 0, completed: 0, failed: 0, paused, queue_limit: 50, queue_used: queued },
          jobs: currentJobs,
        });
      }
      return jsonResp({});
    }));

    render(() => <App />);
    expect(await screen.findByText('Song One')).toBeInTheDocument();

    // Pause server queue
    fireEvent.click(screen.getByRole('button', { name: 'Pause queue' }));
    await waitFor(() => expect(pausedBodies[0]).toEqual({ paused: true }));
    expect(await screen.findByText('Queue paused')).toBeInTheDocument();

    // Select all & cancel selected
    fireEvent.click(screen.getByLabelText('Select all (2)'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel selected (2)' }));
    await waitFor(() => expect(bulkCancelBodies[0]).toEqual({ ids: ['j-1', 'j-2'], all_pending: false }));

    // Delete all via confirm dialog
    const deleteAllBtn = screen.getByRole('button', { name: 'Delete all' });
    await waitFor(() => expect(deleteAllBtn).toBeEnabled());
    fireEvent.click(deleteAllBtn);
    expect(await screen.findByText('Delete all import jobs?')).toBeInTheDocument();
    const openDialog = document.querySelector('dialog[open]')!;
    expect(openDialog).not.toBeNull();
    fireEvent.click(
      Array.from(openDialog.querySelectorAll('button')).find((b) => b.textContent?.includes('Delete all'))!,
    );
    await waitFor(() => expect(bulkDeleteBodies[0]).toEqual({ ids: [], all: true }));

    // Playlist probe must NOT leak shared Artist override into submission
    fireEvent.click(screen.getByRole('button', { name: /YouTube & Playlist/i }));
    fireEvent.input(screen.getByLabelText(/YouTube video or playlist links/i), {
      target: { value: 'https://www.youtube.com/playlist?list=PLother' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Fetch info/i }));
    expect(await screen.findByText('Each track keeps its own artist credit. Enter an album name to group the tracks.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Artist')).not.toBeInTheDocument();

    expect(screen.getByLabelText('Album')).toHaveValue('');
    fireEvent.click(await screen.findByRole('button', { name: 'Use suggested album: Other music' }));

    fireEvent.click(screen.getByRole('button', { name: /Queue MP3 Download/i }));
    await waitFor(() => expect(queuedPayloads).toHaveLength(1));
    expect(queuedPayloads[0]?.artist).toBeUndefined();
    expect(queuedPayloads[0]?.album).toBe('Other music');
    expect(queuedPayloads[0]?.album_artist).toBe('Various Artists');
  });
});
