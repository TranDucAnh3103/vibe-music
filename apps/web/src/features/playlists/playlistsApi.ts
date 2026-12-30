import { apiJson } from '../../lib/http';

export interface TrackSnapshot {
  track_id: string;
  title: string;
  artist: string;
  album: string;
  album_id?: string | undefined;
  cover_art_id?: string | undefined;
  duration_sec: number;
}

export interface FavoriteTrack extends TrackSnapshot {
  created_at: string;
}

export interface Playlist {
  kind?: 'music' | 'audiobook' | 'podcast';
  id: string;
  name: string;
  description: string;
  track_count: number;
  cover_art_id?: string | undefined;
  created_at: string;
  updated_at: string;
}

export interface PlaylistTrack extends TrackSnapshot {
  entry_id: string;
  position: number;
  added_at: string;
}

export interface PlaylistDetail extends Playlist {
  tracks: PlaylistTrack[];
}

export interface SharedPlaylist {
  id: string;
  name: string;
  owner: string;
  can_edit: boolean;
  track_count?: number | undefined;
  cover_art_id?: string | undefined;
}

export function fetchSharedPlaylists(): Promise<SharedPlaylist[]> {
  return apiJson<{ playlists: SharedPlaylist[] }>('/api/v1/shared-playlists').then((data) => data.playlists ?? []);
}

export function fetchSharedPlaylist(id: string) {
  return apiJson<PlaylistDetail & { can_edit: boolean }>(`/api/v1/shared-playlists/${encodeURIComponent(id)}`);
}

export function editSharedPlaylist(
  id: string, version: string, remove: string[], insert: (TrackSnapshot & { position: number })[], csrfToken: string,
) {
  return apiJson(`/api/v1/shared-playlists/${encodeURIComponent(id)}/batch`, {
    method: 'POST', csrfToken, body: { version, remove, insert },
  });
}

export interface HistoryEntry extends TrackSnapshot {
  id: number;
  played_at: string;
}

/**
 * Keeps only the newest listening history entry per unique track_id while
 * preserving chronological order.
 */
export function dedupeHistory(entries: readonly HistoryEntry[]): HistoryEntry[] {
  const seen = new Set<string>();
  const out: HistoryEntry[] = [];
  for (const entry of entries) {
    if (!entry.track_id || seen.has(entry.track_id)) continue;
    seen.add(entry.track_id);
    out.push(entry);
  }
  return out;
}

export async function fetchFavorites(): Promise<FavoriteTrack[]> {
  const res = await apiJson<{ favorites: FavoriteTrack[] }>('/api/v1/favorites');
  return res.favorites ?? [];
}

export async function addFavorite(track: TrackSnapshot, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/favorites/${encodeURIComponent(track.track_id)}`, {
    method: 'PUT',
    body: {
      title: track.title,
      artist: track.artist,
      album: track.album,
      album_id: track.album_id ?? '',
      cover_art_id: track.cover_art_id ?? '',
      duration_sec: track.duration_sec,
    },
    csrfToken,
  });
}

export async function removeFavorite(trackId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/favorites/${encodeURIComponent(trackId)}`, {
    method: 'DELETE',
    csrfToken,
  });
}

export async function clearFavorites(csrfToken: string): Promise<void> {
  await apiJson('/api/v1/favorites', {
    method: 'DELETE',
    csrfToken,
  });
}

export async function fetchPlaylists(): Promise<Playlist[]> {
  const res = await apiJson<{ playlists: Playlist[] }>('/api/v1/playlists');
  return res.playlists ?? [];
}

export async function fetchPlaylistDetail(playlistId: string, signal?: AbortSignal): Promise<PlaylistDetail> {
  return apiJson<PlaylistDetail>(`/api/v1/playlists/${encodeURIComponent(playlistId)}`, { signal });
}

export async function createPlaylist(
  name: string,
  description: string,
  csrfToken: string,
): Promise<Playlist> {
  const res = await apiJson<{ playlist: Playlist }>('/api/v1/playlists', {
    method: 'POST',
    body: { name, description },
    csrfToken,
  });
  return res.playlist;
}

export async function updatePlaylist(
  playlistId: string,
  name: string,
  description: string,
  csrfToken: string,
): Promise<Playlist> {
  const res = await apiJson<{ playlist: Playlist }>(
    `/api/v1/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: 'PATCH',
      body: { name, description },
      csrfToken,
    },
  );
  return res.playlist;
}

export async function deletePlaylist(playlistId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/playlists/${encodeURIComponent(playlistId)}`, {
    method: 'DELETE',
    csrfToken,
  });
}

export async function addTrackToPlaylist(
  playlistId: string,
  track: TrackSnapshot,
  csrfToken: string,
): Promise<PlaylistTrack> {
  const res = await apiJson<{ track: PlaylistTrack }>(
    `/api/v1/playlists/${encodeURIComponent(playlistId)}/tracks`,
    {
      method: 'POST',
      body: {
        track_id: track.track_id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        album_id: track.album_id ?? '',
        cover_art_id: track.cover_art_id ?? '',
        duration_sec: track.duration_sec,
      },
      csrfToken,
    },
  );
  return res.track;
}

export async function removeTrackFromPlaylist(
  playlistId: string,
  entryId: string,
  csrfToken: string,
): Promise<void> {
  await apiJson(
    `/api/v1/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(entryId)}`,
    {
      method: 'DELETE',
      csrfToken,
    },
  );
}

export async function reorderPlaylistTracks(
  playlistId: string,
  entryIds: string[],
  csrfToken: string,
): Promise<void> {
  await apiJson(`/api/v1/playlists/${encodeURIComponent(playlistId)}/tracks/order`, {
    method: 'PUT',
    body: { entry_ids: entryIds },
    csrfToken,
  });
}

export async function fetchHistoryPage(limit: number, offset: number) {
  const res = await apiJson<{ history: HistoryEntry[]; next_offset?: number }>(`/api/v1/history?limit=${limit}&offset=${offset}`);
  const history = res.history ?? [];
  return { history, nextOffset: res.next_offset ?? offset + history.length };
}

export async function fetchHistory(limit = 20, offset = 0): Promise<HistoryEntry[]> {
  return (await fetchHistoryPage(limit, offset)).history;
}

export async function recordPlay(track: TrackSnapshot, csrfToken: string): Promise<void> {
  await apiJson('/api/v1/history', {
    method: 'POST',
    body: {
      track_id: track.track_id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      album_id: track.album_id ?? '',
      cover_art_id: track.cover_art_id ?? '',
      duration_sec: track.duration_sec,
    },
    csrfToken,
  });
}

export async function deleteHistoryEntry(id: number, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/history/${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
    csrfToken,
  });
}

export async function clearHistory(csrfToken: string): Promise<void> {
  await apiJson('/api/v1/history', {
    method: 'DELETE',
    csrfToken,
  });
}

export async function applyPlaylistBatch(
  id: string, version: string, remove: string[], insert: PlaylistTrack[], csrfToken: string,
): Promise<void> {
  await apiJson(`/api/v1/playlists/${encodeURIComponent(id)}/batch`, {
    method: 'POST', csrfToken, body: { version, remove, insert },
  });
}
