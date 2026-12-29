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
  album?: string;
  target_folder?: string;
  status: ImportStatus;
  progress: number;
  output_path?: string;
  error_message?: string;
  created_at: string;
  updated_at: string;
}

export interface ImportQueueSummary {
  total: number;
  queued: number;
  active: number;
  completed: number;
  failed: number;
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

export async function enqueueYouTubeUrls(
  urls: string[],
  folder: string,
  csrfToken: string,
): Promise<{ jobs: ImportJob[]; expanded_count: number }> {
  return apiJson<{ jobs: ImportJob[]; expanded_count: number }>('/api/v1/imports/youtube', {
    method: 'POST',
    body: { urls, folder },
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

export async function clearCompletedImports(csrfToken: string): Promise<number> {
  const res = await apiJson<{ removed: number }>('/api/v1/imports/completed', {
    method: 'DELETE',
    csrfToken,
  });
  return res.removed;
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
  onProgress?: ((pct: number) => void) | undefined;
}): Promise<ImportJob> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('file', options.file, options.file.name);
    if (options.relativePath) fd.append('relative_path', options.relativePath);
    if (options.folder) fd.append('folder', options.folder);
    if (options.batchId) fd.append('batch_id', options.batchId);
    fd.append('convert_mp3', options.convertMp3 ? 'true' : 'false');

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
