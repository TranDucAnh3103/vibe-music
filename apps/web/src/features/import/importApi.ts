import { ApiError, apiJson } from '../../lib/http';

export type ImportSourceType = 'upload' | 'youtube';
export type ImportStatus =
  | 'queued'
  | 'downloading'
  | 'converting'
  | 'scanning'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ImportJob {
  id: string;
  user_id: string;
  batch_id?: string;
  source_type: ImportSourceType;
  source_url?: string;
  title: string;
  artist?: string;
  album_artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  track_number?: number;
  has_cover?: boolean;
  target_folder?: string;
  status: ImportStatus;
  progress: number;
  output_path?: string;
  error_message?: string;
  created_at: string;
  updated_at: string;
}

export interface ImportMetadataOptions {
  title?: string | undefined;
  artist?: string | undefined;
  album_artist?: string | undefined;
  album?: string | undefined;
  genre?: string | undefined;
  year?: number | undefined;
  track_number?: number | undefined;
  organize?: boolean | undefined;
}

export interface YouTubeProbeEntry {
  id: string;
  url: string;
  title: string;
  artist?: string;
  duration_sec?: number;
  thumbnail_url?: string;
}

export interface YouTubeProbeResult {
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  genre: string;
  year: number;
  duration_sec: number;
  thumbnail_url: string;
  is_playlist: boolean;
  is_mix?: boolean;
  entry_count: number;
  max_applied?: number;
  truncated?: boolean;
  entries?: YouTubeProbeEntry[];
}

export interface ImportQueueSummary {
  total: number;
  queued: number;
  active: number;
  completed: number;
  failed: number;
  paused?: boolean;
  queue_limit?: number;
  queue_used?: number;
}

export interface ImportCapabilities {
  import_dir_configured: boolean;
  yt_dlp_available: boolean;
  ffmpeg_available: boolean;
  max_upload_bytes: number;
  storage_used_bytes?: number | undefined;
  storage_quota_bytes?: number | undefined;
  storage_remaining_bytes?: number | undefined;
  import_subpath?: string | undefined;
  vps_root_path?: string | undefined;
}

export interface ImportsResponse {
  capabilities: ImportCapabilities;
  summary: ImportQueueSummary;
  jobs: ImportJob[];
}

export async function fetchImports(limit = 100): Promise<ImportsResponse> {
  return apiJson<ImportsResponse>(`/api/v1/imports?limit=${encodeURIComponent(String(limit))}`);
}

export async function fetchImportProgress(signal: AbortSignal): Promise<Pick<ImportsResponse, 'jobs' | 'summary'>> {
  return apiJson<Pick<ImportsResponse, 'jobs' | 'summary'>>('/api/v1/imports?limit=100&progress_only=1', { signal });
}

export async function probeYouTubeUrl(
  url: string,
  csrfToken: string,
  signal?: AbortSignal,
): Promise<YouTubeProbeResult> {
  return apiJson<YouTubeProbeResult>('/api/v1/imports/youtube/probe', {
    method: 'POST',
    body: { url },
    csrfToken,
    signal,
  });
}

export async function enqueueYouTubeUrls(
  urls: string[],
  folder: string,
  csrfToken: string,
  metadata?: ImportMetadataOptions & { batch_id?: string | undefined; fetch_metadata?: boolean | undefined },
): Promise<{ jobs: ImportJob[]; expanded_count: number }> {
  const body: Record<string, unknown> = { urls, folder };
  if (metadata) {
    if (metadata.batch_id) body.batch_id = metadata.batch_id;
    if (metadata.title?.trim()) body.title = metadata.title.trim();
    if (metadata.artist?.trim()) body.artist = metadata.artist.trim();
    if (metadata.album_artist?.trim()) body.album_artist = metadata.album_artist.trim();
    if (metadata.album?.trim()) body.album = metadata.album.trim();
    if (metadata.genre?.trim()) body.genre = metadata.genre.trim();
    if (metadata.year !== undefined && Number.isInteger(metadata.year) && metadata.year >= 1900 && metadata.year <= 2100) {
      body.year = metadata.year;
    }
    if (
      metadata.track_number !== undefined &&
      Number.isInteger(metadata.track_number) &&
      metadata.track_number >= 1 &&
      metadata.track_number <= 999
    ) {
      body.track_number = metadata.track_number;
    }
    if (metadata.organize !== undefined) body.organize = metadata.organize;
    if (metadata.fetch_metadata !== undefined) body.fetch_metadata = metadata.fetch_metadata;
  }
  return apiJson<{ jobs: ImportJob[]; expanded_count: number }>('/api/v1/imports/youtube', {
    method: 'POST',
    body,
    csrfToken,
  });
}

export async function cancelImportJob(id: string, csrfToken: string): Promise<void> {
  await apiJson<{ status: string }>(`/api/v1/imports/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: {},
    csrfToken,
  });
}

export async function retryImportJob(id: string, csrfToken: string): Promise<ImportJob> {
  const res = await apiJson<{ job: ImportJob }>(`/api/v1/imports/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
    body: {},
    csrfToken,
  });
  return res.job;
}

export async function updateImportJob(
  id: string,
  payload: {
    title?: string | undefined;
    artist?: string | undefined;
    album_artist?: string | undefined;
    album?: string | undefined;
    genre?: string | undefined;
    year?: number | undefined;
    track_number?: number | undefined;
    target_folder?: string | undefined;
  },
  csrfToken: string,
): Promise<ImportJob> {
  const res = await apiJson<{ job: ImportJob }>(`/api/v1/imports/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
    csrfToken,
  });
  return res.job;
}

export async function deleteImportJob(id: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/imports/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    csrfToken,
  });
}

export async function clearCompletedImports(csrfToken: string): Promise<number> {
  const res = await apiJson<{ removed: number }>('/api/v1/imports/completed', {
    method: 'DELETE',
    csrfToken,
  });
  return res.removed;
}

export async function setImportQueuePaused(paused: boolean, csrfToken: string): Promise<boolean> {
  const res = await apiJson<{ paused: boolean }>('/api/v1/imports/queue/pause', {
    method: 'POST',
    body: { paused },
    csrfToken,
  });
  return res.paused;
}

export async function bulkCancelImports(
  params: { ids?: string[]; all_pending?: boolean },
  csrfToken: string,
): Promise<number> {
  const res = await apiJson<{ cancelled: number }>('/api/v1/imports/bulk/cancel', {
    method: 'POST',
    body: { ids: params.ids ?? [], all_pending: Boolean(params.all_pending) },
    csrfToken,
  });
  return res.cancelled;
}

export async function bulkDeleteImports(
  params: { ids?: string[]; all?: boolean },
  csrfToken: string,
): Promise<number> {
  const res = await apiJson<{ removed: number }>('/api/v1/imports/bulk/delete', {
    method: 'POST',
    body: { ids: params.ids ?? [], all: Boolean(params.all) },
    csrfToken,
  });
  return res.removed;
}

export async function bulkRetryImports(
  params: { ids?: string[]; all_failed?: boolean },
  csrfToken: string,
): Promise<number> {
  const res = await apiJson<{ retried: number }>('/api/v1/imports/bulk/retry', {
    method: 'POST',
    body: { ids: params.ids ?? [], all_failed: Boolean(params.all_failed) },
    csrfToken,
  });
  return res.retried;
}

/**
 * Streams a single audio file upload with real byte-level progress via XMLHttpRequest.
 */
export function uploadAudioFile(options: {
  file: File;
  relativePath?: string | undefined;
  folder: string;
  batchId: string;
  convertMp3: boolean;
  csrfToken: string;
  title?: string | undefined;
  artist?: string | undefined;
  albumArtist?: string | undefined;
  album?: string | undefined;
  genre?: string | undefined;
  year?: number | undefined;
  trackNumber?: number | undefined;
  organize?: boolean | undefined;
  cover?: File | undefined;
  coverIfMissing?: boolean | undefined;
  onProgress?: ((pct: number) => void) | undefined;
}): Promise<ImportJob> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('file', options.file, options.file.name);
    if (options.relativePath) fd.append('relative_path', options.relativePath);
    if (options.folder) fd.append('folder', options.folder);
    if (options.batchId) fd.append('batch_id', options.batchId);
    fd.append('convert_mp3', options.convertMp3 ? 'true' : 'false');
    if (options.title?.trim()) fd.append('title', options.title.trim());
    if (options.artist?.trim()) fd.append('artist', options.artist.trim());
    if (options.albumArtist?.trim()) fd.append('album_artist', options.albumArtist.trim());
    if (options.album?.trim()) fd.append('album', options.album.trim());
    if (options.genre?.trim()) fd.append('genre', options.genre.trim());
    if (options.year !== undefined && Number.isInteger(options.year) && options.year >= 1900 && options.year <= 2100) {
      fd.append('year', String(options.year));
    }
    if (
      options.trackNumber !== undefined &&
      Number.isInteger(options.trackNumber) &&
      options.trackNumber >= 1 &&
      options.trackNumber <= 999
    ) {
      fd.append('track_number', String(options.trackNumber));
    }
    if (options.organize !== undefined) {
      fd.append('organize', options.organize ? 'true' : 'false');
    }
    if (options.cover) {
      fd.append('cover', options.cover, options.cover.name);
      if (options.coverIfMissing) fd.append('cover_if_missing', 'true');
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/v1/imports/upload');
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-CSRF-Token', options.csrfToken);
    xhr.setRequestHeader('Accept', 'application/json');

    xhr.upload.addEventListener('progress', (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        options.onProgress?.(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    });

    xhr.addEventListener('load', () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          job?: ImportJob;
          error?: { code?: string; message?: string; request_id?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.job) {
          resolve(parsed.job);
          return;
        }
        reject(
          new ApiError({
            status: xhr.status,
            code: parsed.error?.code ?? `HTTP_${xhr.status}`,
            message: parsed.error?.message ?? `Upload failed (HTTP ${xhr.status}).`,
            requestId: parsed.error?.request_id,
          }),
        );
      } catch {
        reject(
          new ApiError({
            status: xhr.status,
            code: `HTTP_${xhr.status}`,
            message: `Upload failed (HTTP ${xhr.status}).`,
          }),
        );
      }
    });

    xhr.addEventListener('error', () => {
      reject(
        new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Network error during audio upload.',
          isNetworkError: true,
        }),
      );
    });

    xhr.send(fd);
  });
}
