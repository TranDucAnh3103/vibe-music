import { t } from '../../lib/i18n';
import { apiJson } from '../../lib/http';

export interface Artist {
  id: string;
  name: string;
  album_count: number;
  track_count?: number;
  cover_art_id?: string | undefined;
}

export interface Album {
  id: string;
  name: string;
  artist: string;
  artist_id?: string | undefined;
  cover_art_id?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
  song_count: number;
  duration_sec: number;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  artist_id?: string | undefined;
  artists?: { id: string; name: string }[];
  album: string;
  album_id?: string | undefined;
  standalone?: boolean;
  cover_art_id?: string | undefined;
  track_number?: number | undefined;
  disc_number?: number | undefined;
  duration_sec: number;
  bit_rate?: number | undefined;
  content_type?: string | undefined;
  suffix?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
}

export interface AlbumDetail extends Album {
  tracks: Track[];
}

export interface ArtistDetail extends Artist {
  albums: Album[];
  tracks?: Track[];
}

export type SearchKind = 'tracks' | 'albums' | 'artists';

export interface SearchResult {
  has_more?: Partial<Record<SearchKind, boolean>>;
  artists: Artist[];
  albums: Album[];
  tracks: Track[];
}

export type AlbumSortType =
  | 'newest'
  | 'recent'
  | 'alphabeticalByName'
  | 'alphabeticalByArtist'
  | 'frequent'
  | 'random';

export function coverArtUrl(coverArtId: string | undefined, size = 300): string | undefined {
  if (!coverArtId) return undefined;
  return `/api/v1/library/cover/${encodeURIComponent(coverArtId)}?size=${size}`;
}

export function metadataText(value?: string): string {
  const text = value?.trim() ?? '';
  return /^(?:<?unknow[n]?>?|unknown (?:artist|album|genre))$/i.test(text) ? '' : text;
}

export function isSyntheticSingleAlbum(album: Pick<Album, 'name'>): boolean {
  const low = metadataText(album.name).toLowerCase();
  return low === '' || low === 'singles';
}

export function albumLinkId(track: Pick<Track, 'album' | 'album_id'>): string | undefined {
  return isSyntheticSingleAlbum({ name: track.album ?? '' }) ? undefined : track.album_id;
}

export function trackCoverUrl(track: Pick<Track, 'id' | 'cover_art_id' | 'album' | 'album_id'>, size = 300) {
  const cover = track.cover_art_id;
  if (!cover || cover === track.album_id) return undefined;
  // Older queues and favorites may still hold a synthetic album's shared artwork.
  if (isSyntheticSingleAlbum({ name: track.album }) && cover !== track.id && !cover.startsWith('embedded:')) {
    return undefined;
  }
  return coverArtUrl(cover, size);
}

export function streamTrackUrl(trackId: string, quality: 'original' | 'saver' = 'original'): string {
  return `/api/v1/stream/${encodeURIComponent(trackId)}${quality === 'saver' ? '?quality=saver' : ''}`;
}

export async function fetchAlbums(
  type: AlbumSortType = 'newest',
  size = 24,
  offset = 0,
  signal?: AbortSignal,
  folder?: string,
): Promise<Album[]> {
  const qs = new URLSearchParams({
    type,
    size: String(size),
    offset: String(offset),
  });
  if (folder) qs.set('folder', folder);
  const res = await apiJson<{ albums: Album[] }>(`/api/v1/library/albums?${qs.toString()}`, { signal });
  return res.albums ?? [];
}

export async function fetchAlbumDetail(albumId: string, signal?: AbortSignal): Promise<AlbumDetail> {
  return apiJson<AlbumDetail>(`/api/v1/library/albums/${encodeURIComponent(albumId)}`, { signal });
}

export async function fetchArtists(signal?: AbortSignal): Promise<Artist[]> {
  const res = await apiJson<{ artists: Artist[] }>('/api/v1/library/artists', { signal });
  return res.artists ?? [];
}

export async function fetchArtistDetail(artistId: string, signal?: AbortSignal): Promise<ArtistDetail> {
  return apiJson<ArtistDetail>(`/api/v1/library/artists/${encodeURIComponent(artistId)}`, { signal });
}

export async function searchLibrary(
  query: string,
  limit = 20,
  options: { kind?: SearchKind; offset?: number; signal?: AbortSignal } = {},
): Promise<SearchResult> {
  const qs = new URLSearchParams({ q: query, limit: String(limit) });
  if (options.kind) qs.set('kind', options.kind);
  if (options.offset) qs.set('offset', String(options.offset));
  const res = await apiJson<SearchResult>(`/api/v1/library/search?${qs.toString()}`, { signal: options.signal });
  return {
    has_more: res.has_more ?? {},
    artists: res.artists ?? [],
    albums: res.albums ?? [],
    tracks: res.tracks ?? [],
  };
}

export async function fetchTrack(trackId: string, signal?: AbortSignal): Promise<Track> {
  return apiJson<Track>(`/api/v1/library/tracks/${encodeURIComponent(trackId)}`, { signal });
}

export async function fetchMusicFolders() {
  const response = await apiJson<{ folders: { id: string; name: string }[] }>('/api/v1/library/folders');
  return response.folders ?? [];
}

export interface LibraryPatchPayload {
  title?: string | undefined;
  name?: string | undefined;
  artist?: string | undefined;
  album_artist?: string | undefined;
  album?: string | undefined;
  genre?: string | undefined;
  year?: number | undefined;
  track_number?: number | undefined;
  organize?: boolean | undefined;
  cover?: File | null | undefined;
}

function buildLibraryPatchRequest(payload: LibraryPatchPayload, csrfToken: string) {
  if (payload.cover) {
    const fd = new FormData();
    if (payload.title) fd.append('title', payload.title);
    if (payload.name) fd.append('name', payload.name);
    if (payload.artist) fd.append('artist', payload.artist);
    if (payload.album_artist) fd.append('album_artist', payload.album_artist);
    if (payload.album) fd.append('album', payload.album);
    if (payload.genre) fd.append('genre', payload.genre);
    if (payload.year && payload.year > 0) fd.append('year', String(payload.year));
    if (payload.track_number && payload.track_number > 0) fd.append('track_number', String(payload.track_number));
    if (payload.organize !== undefined) fd.append('organize', payload.organize ? 'true' : 'false');
    fd.append('cover', payload.cover, payload.cover.name);
    return {
      method: 'PATCH',
      credentials: 'include' as const,
      headers: { 'X-CSRF-Token': csrfToken, Accept: 'application/json' },
      body: fd,
    };
  }
  const jsonBody: Record<string, string | number | boolean> = {};
  if (payload.title) jsonBody.title = payload.title;
  if (payload.name) jsonBody.name = payload.name;
  if (payload.artist) jsonBody.artist = payload.artist;
  if (payload.album_artist) jsonBody.album_artist = payload.album_artist;
  if (payload.album) jsonBody.album = payload.album;
  if (payload.genre) jsonBody.genre = payload.genre;
  if (payload.year && payload.year > 0) jsonBody.year = payload.year;
  if (payload.track_number && payload.track_number > 0) jsonBody.track_number = payload.track_number;
  if (payload.organize !== undefined) jsonBody.organize = payload.organize;
  return {
    method: 'PATCH',
    credentials: 'include' as const,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      Accept: 'application/json',
    },
    body: JSON.stringify(jsonBody),
  };
}

async function patchLibraryEntity(url: string, payload: LibraryPatchPayload, csrfToken: string): Promise<void> {
  const res = await fetch(url, buildLibraryPatchRequest(payload, csrfToken));
  if (!res.ok) {
    const parsed = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(parsed.error?.message ?? `Request failed (HTTP ${res.status}).`);
  }
}

export async function updateTrack(trackId: string, payload: LibraryPatchPayload, csrfToken: string): Promise<void> {
  await patchLibraryEntity(`/api/v1/library/tracks/${encodeURIComponent(trackId)}`, payload, csrfToken);
}

export async function deleteTrack(trackId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/library/tracks/${encodeURIComponent(trackId)}`, { method: 'DELETE', csrfToken });
}

export async function updateAlbum(albumId: string, payload: LibraryPatchPayload, csrfToken: string): Promise<void> {
  await patchLibraryEntity(`/api/v1/library/albums/${encodeURIComponent(albumId)}`, payload, csrfToken);
}

export async function deleteAlbum(albumId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/library/albums/${encodeURIComponent(albumId)}`, { method: 'DELETE', csrfToken });
}

export async function updateArtist(artistId: string, payload: LibraryPatchPayload, csrfToken: string): Promise<void> {
  await patchLibraryEntity(`/api/v1/library/artists/${encodeURIComponent(artistId)}`, payload, csrfToken);
}

export async function deleteArtist(artistId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/library/artists/${encodeURIComponent(artistId)}`, { method: 'DELETE', csrfToken });
}

export function artistCardSubtitle(artist: Artist): string {
  return artist.track_count
    ? t('uiTracks3', [artist.track_count])
    : `${artist.album_count} ${t(artist.album_count === 1 ? 'uiAlbum2' : 'uiAlbums2')}`;
}

export function fetchSingles(size: number, offset: number, signal?: AbortSignal) {
  return apiJson<{ tracks: Track[]; has_more: boolean }>(`/api/v1/library/singles?size=${size}&offset=${offset}`, { signal });
}