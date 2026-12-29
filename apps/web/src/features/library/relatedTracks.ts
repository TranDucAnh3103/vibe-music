import { fetchTrack, searchLibrary, type Track } from './libraryApi';
import type { PlayableTrack } from '../player/playerTypes';

export async function relatedTracks(seed: PlayableTrack, exclude: Iterable<string> = []): Promise<PlayableTrack[]> {
  const metadata = await fetchTrack(seed.id).catch(() => undefined);
  const artist = metadata?.artist || seed.artist;
  const terms = [...new Set([artist, metadata?.genre || seed.album].filter(Boolean))];
  if (!terms.length) return [];
  const responses = await Promise.allSettled(terms.map((term) => searchLibrary(term, 25, { kind: 'tracks' })));
  const candidates = new Map<string, Track>();
  const seen = new Set([seed.id, ...exclude]);
  for (const response of responses) {
    if (response.status !== 'fulfilled') continue;
    for (const track of response.value.tracks) if (!seen.has(track.id)) candidates.set(track.id, track);
  }
  const same = (left?: string, right?: string) => !!left && !!right && left.toLocaleLowerCase() === right.toLocaleLowerCase();
  const weight = (track: Track) =>
    (same(track.artist, artist) ? 5 : 0) +
    (same(track.genre, metadata?.genre) ? 4 : 0) +
    (track.album_id && track.album_id === seed.album_id ? 2 : 0) +
    (track.year && metadata?.year && Math.abs(track.year - metadata.year) <= 5 ? 1 : 0);
  return [...candidates.values()].filter((track) => weight(track) >= 2)
    .sort((a, b) => weight(b) - weight(a) || a.id.localeCompare(b.id)).slice(0, 12);
}
