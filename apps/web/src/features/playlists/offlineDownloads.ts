import { streamTrackUrl } from '../library/libraryApi';
import type { TrackSnapshot } from './playlistsApi';

export interface OfflinePlaylist {
  id: string;
  name: string;
  tracks: TrackSnapshot[];
  bytes: number;
}

type DownloadCollection = Omit<OfflinePlaylist, 'bytes'>;

const prefix = 'vibe-offline-v1:';
const root = '/__vibe_downloads__/';
const cachePrefix = (userId: string) => `${prefix}${encodeURIComponent(userId)}:`;
const meta = `${root}manifest`;
const audio = (id: string) => `${root}audio/${encodeURIComponent(id)}`;
const cap = 250 * 1024 * 1024;

function idFor(user: string, playlist: string) {
  return cachePrefix(user) + encodeURIComponent(playlist);
}

export async function listOffline(user: string): Promise<OfflinePlaylist[]> {
  const playlists: OfflinePlaylist[] = [];
  if (!('caches' in globalThis)) return playlists;
  for (const name of (await caches.keys()).filter((key) => key.startsWith(cachePrefix(user)))) {
    const cache = await caches.open(name);
    const manifest = await cache.match(meta);
    if (manifest) playlists.push(await manifest.json() as OfflinePlaylist);
  }
  return playlists;
}

export function removeOffline(user: string, playlist: string) {
  const remove = () => caches.delete(idFor(user, playlist));
  return navigator.locks ? navigator.locks.request(cachePrefix(user), remove) : remove();
}

export function saveOffline(
  user: string, playlist: DownloadCollection, signal: AbortSignal, progress: (done: number, total: number) => void,
) {
  const save = () => writeOffline(user, playlist, signal, progress);
  return navigator.locks ? navigator.locks.request(cachePrefix(user), { signal }, save) : save();
}

async function writeOffline(
  user: string, playlist: DownloadCollection, signal: AbortSignal, progress: (done: number, total: number) => void,
) {
  signal.throwIfAborted();
  if (!('caches' in globalThis) || !playlist.tracks.length) throw new Error('OFFLINE_UNAVAILABLE');
  const existing = await listOffline(user);
  if (existing.some((item) => item.id === playlist.id)) return;
  const stats = await navigator.storage?.estimate();
  const remaining = stats?.quota === undefined ? cap : Math.max(0, stats.quota - (stats.usage ?? 0));
  const budget = Math.min(cap - existing.reduce((sum, item) => sum + item.bytes, 0), remaining);
  const name = idFor(user, playlist.id);
  const cache = await caches.open(name);
  const distinct = [...new Map(playlist.tracks.map((track) => [track.track_id, track])).values()];
  let bytes = 0;
  let done = 0;
  try {
    for (const track of distinct) {
      if (signal.aborted) throw signal.reason;
      const url = streamTrackUrl(track.track_id);
      const response = await fetch(url, { signal, credentials: 'same-origin', cache: 'no-store' });
      const contentType = response.headers.get('Content-Type') ?? '';
      const length = Number(response.headers.get('Content-Length'));
      if (!response.ok || !/^(audio\/|application\/octet-stream|video\/)/i.test(contentType) || !response.body) {
        throw new Error('OFFLINE_STREAM');
      }
      if (Number.isFinite(length) && bytes + length > budget) throw new Error('OFFLINE_QUOTA');
      const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > budget) controller.error(new Error('OFFLINE_QUOTA'));
          else controller.enqueue(chunk);
        },
      }));
      await cache.put(audio(track.track_id), new Response(stream, { headers: { 'Content-Type': contentType } }));
      progress(++done, distinct.length);
    }
    signal.throwIfAborted();
    await cache.put(meta, new Response(JSON.stringify({
      id: playlist.id, name: playlist.name, tracks: playlist.tracks, bytes,
    } satisfies OfflinePlaylist)));
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
}

export async function offlineTrack(user: string, track: string): Promise<Blob | undefined> {
  if (!('caches' in globalThis)) return undefined;
  for (const name of (await caches.keys()).filter((key) => key.startsWith(cachePrefix(user)))) {
    const cache = await caches.open(name);
    if (!await cache.match(meta)) continue;
    const response = await cache.match(audio(track));
    if (response) return await response.blob();
  }
}
