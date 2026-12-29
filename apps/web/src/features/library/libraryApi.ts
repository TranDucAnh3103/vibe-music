import { apiJson } from '../../lib/http';

export interface Artist {
  id: string;
  name: string;
  album_count: number;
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
  album: string;
  album_id?: string | undefined;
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
