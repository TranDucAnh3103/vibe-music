import type { PlayableTrack } from '../player/playerTypes';
import { fetchFavorites, fetchHistory, type TrackSnapshot } from '../playlists/playlistsApi';
import { fetchAlbums, fetchAlbumDetail } from '../library/libraryApi';

export function playable(snapshot: TrackSnapshot): PlayableTrack {
  return { ...snapshot, id: snapshot.track_id, title: snapshot.title || snapshot.track_id };
}

function score(text: string): number {
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export async function loadDailyMix(userId: string): Promise<PlayableTrack[]> {
  const now = new Date();
  const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  const key = `vibe-daily-mix:${userId}`;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as { day: string; tracks: PlayableTrack[] } | null;
    if (saved?.day === day && Array.isArray(saved.tracks) && saved.tracks.length) return saved.tracks;
  } catch {
    // A blocked or outdated cache can be recreated.
  }
  const [favorites, history] = await Promise.all([fetchFavorites(), fetchHistory(40)]);
  const tracks = new Map([...history, ...favorites].map((track) => [track.track_id, playable(track)]));
  if (!tracks.size) {
    const [first] = await fetchAlbums('newest', 1, 0);
    if (first) {
      const album = await fetchAlbumDetail(first.id);
      for (const track of album.tracks) {
        tracks.set(track.id, { ...track, album: track.album || album.name, artist: track.artist || album.artist });
      }
    }
  }
  const seed = `${userId}:${day}`;
  const mix = [...tracks.values()].sort((a, b) => score(seed + a.id) - score(seed + b.id) || a.id.localeCompare(b.id)).slice(0, 30);
  if (mix.length) {
    try {
      localStorage.setItem(key, JSON.stringify({ day, tracks: mix }));
    } catch {
      // Deterministic ordering remains available without local storage.
    }
  }
  return mix;
}
