export const MAX_MIX_VIDEOS = 20;
export const YOUTUBE_CHUNK_SIZE = 50;
export const MAX_CHUNK_AUTO_RETRIES = 2;

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

export interface ParsedYouTubeLinks {
  urls: string[];
  duplicateCount: number;
  invalidCount: number;
}

export interface YouTubeBatchMeta {
  folder: string;
  artist?: string | undefined;
  album_artist?: string | undefined;
  album: string;
  genre?: string | undefined;
  year?: number | undefined;
  organize: boolean;
  fetch_metadata: boolean;
}

export interface YouTubeChunkState {
  index: number;
  urls: string[];
  status: 'pending' | 'active' | 'done' | 'failed';
  queuedUrls: string[];
  completedUrls: string[];
  failedUrls: string[];
  attemptsByUrl: Record<string, number>;
  error?: string | undefined;
}

export interface YouTubeBatchPlan {
  batchId: string;
  title: string;
  isMix: boolean;
  totalUrls: number;
  chunkSize: number;
  paused: boolean;
  meta: YouTubeBatchMeta;
  chunks: YouTubeChunkState[];
  createdAt: string;
}

export function isValidYouTubeUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_YT_HOSTS.has(host)) return false;
    return Boolean((u.pathname && u.pathname !== '/') || u.search);
  } catch {
    return false;
  }
}

export function isYouTubePlaylistUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.pathname.toLowerCase().includes('/playlist') || Boolean(u.searchParams.get('list'));
  } catch {
    return false;
  }
}

export function isYouTubeMixUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.searchParams.get('start_radio') === '1') return true;
    const listId = (u.searchParams.get('list') ?? '').trim().toUpperCase();
    if (!listId) return false;
    return listId.startsWith('RD') || listId.startsWith('UL') || listId.startsWith('PU');
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be') {
      return u.pathname.replace(/^\/+/, '').split('/')[0]?.trim() ?? '';
    }
    const v = u.searchParams.get('v')?.trim();
    if (v) return v;
    for (const prefix of ['/shorts/', '/live/', '/embed/']) {
      if (u.pathname.startsWith(prefix)) {
        return u.pathname.slice(prefix.length).split('/')[0]?.trim() ?? '';
      }
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

export function youtubeDedupeKey(raw: string): string {
  const trimmed = raw.trim();
  if (isYouTubePlaylistUrl(trimmed)) return `pl:${trimmed}`;
  const vid = extractYouTubeVideoId(trimmed);
  return vid ? `yt:${vid}` : `url:${trimmed}`;
}

export function canonicalizeVideoUrl(raw: string): string {
  const trimmed = raw.trim();
  if (isYouTubePlaylistUrl(trimmed)) return trimmed;
  const vid = extractYouTubeVideoId(trimmed);
  return vid ? `https://www.youtube.com/watch?v=${vid}` : trimmed;
}

export function parseYouTubeLinks(text: string): ParsedYouTubeLinks {
  const rawLines = text
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const seen = new Set<string>();
  const urls: string[] = [];
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const line of rawLines) {
    if (!isValidYouTubeUrl(line)) {
      invalidCount += 1;
      continue;
    }
    const key = youtubeDedupeKey(line);
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    urls.push(canonicalizeVideoUrl(line));
  }

  return { urls, duplicateCount, invalidCount };
}

export function chunkArray<T>(items: T[], size = YOUTUBE_CHUNK_SIZE): T[][] {
  const step = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    out.push(items.slice(i, i + step));
  }
  return out;
}

export function createBatchId(): string {
  return `ytb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultBatchAlbumName(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `YouTube Import ${y}-${m}-${d}`;
}

export function createYouTubeBatchPlan(params: {
  title: string;
  urls: string[];
  isMix: boolean;
  meta: YouTubeBatchMeta;
  chunkSize?: number;
}): YouTubeBatchPlan {
  const chunkSize = params.chunkSize ?? YOUTUBE_CHUNK_SIZE;
  const deduped = parseYouTubeLinks(params.urls.join('\n')).urls;
  const capped = params.isMix ? deduped.slice(0, MAX_MIX_VIDEOS) : deduped;
  const groups = chunkArray(capped, chunkSize);
  return {
    batchId: createBatchId(),
    title: params.title.trim() || params.meta.album,
    isMix: params.isMix,
    totalUrls: capped.length,
    chunkSize,
    paused: false,
    meta: params.meta,
    chunks: groups.map((group, idx) => ({
      index: idx,
      urls: group,
      status: 'pending',
      queuedUrls: [],
      completedUrls: [],
      failedUrls: [],
      attemptsByUrl: {},
    })),
    createdAt: new Date().toISOString(),
  };
}

function batchStorageKey(userId: string): string {
  return `vibe-yt-batch:${userId}`;
}

export function loadSavedYouTubeBatch(userId: string): YouTubeBatchPlan | null {
  if (!userId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(batchStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as YouTubeBatchPlan;
    if (!parsed?.batchId || !Array.isArray(parsed.chunks) || parsed.chunks.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveYouTubeBatch(userId: string, plan: YouTubeBatchPlan | null): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    if (!plan) {
      window.localStorage.removeItem(batchStorageKey(userId));
    } else {
      window.localStorage.setItem(batchStorageKey(userId), JSON.stringify(plan));
    }
  } catch {
    // ignore storage quota errors
  }
}
