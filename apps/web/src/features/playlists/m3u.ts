import { fetchTrack, searchLibrary, streamTrackUrl } from '../library/libraryApi';
import type { PlaylistDetail, PlaylistTrack, TrackSnapshot } from './playlistsApi';

export function downloadM3u(playlist: PlaylistDetail) {
  const inline = (value: string) => value.replace(/[\r\n]/g, ' ');
  const contents = ['#EXTM3U'];
  for (const track of playlist.tracks) {
    contents.push(
      `#EXTINF:${Math.round(track.duration_sec)},${inline(track.artist)} - ${inline(track.title || track.track_id)}`,
      `${location.origin}${streamTrackUrl(track.track_id)}`,
    );
  }
  const url = URL.createObjectURL(new Blob([contents.join('\n') + '\n'], { type: 'audio/x-mpegurl;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${playlist.name.replace(/[\\/:*?"<>|]/g, '_')}.m3u8`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function normalized(value: string) {
  return value.trim().normalize('NFKC').toLocaleLowerCase();
}

export async function matchM3u(file: File, known: PlaylistTrack[]) {
  if (file.size > 256_000) throw new Error('M3U_TOO_LARGE');
  const lines = (await file.text()).split(/\r?\n/);
  const entries: { path: string; label: string }[] = [];
  let label = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      label = line.slice(line.indexOf(',') + 1).trim();
    } else if (line && !line.startsWith('#')) {
      entries.push({ path: line, label });
      label = '';
    }
  }
  if (entries.length > 100) throw new Error('M3U_TOO_LARGE');
  const tracks: PlaylistTrack[] = [];
  const unmatched: string[] = [];
  const used = new Set(known.map((track) => track.track_id));
  const knownById = new Map(known.map((track) => [track.track_id, track]));
  let duplicates = 0;
  for (let offset = 0; offset < entries.length; offset += 3) {
    const matches = await Promise.all(entries.slice(offset, offset + 3).map(async ({ path, label: info }) => {
      let local: TrackSnapshot | undefined;
      try {
        const url = new URL(path, location.origin);
        const match = url.origin === location.origin && url.pathname.match(/^\/api\/v1\/stream\/([^/]+)$/);
        if (match) {
          const id = decodeURIComponent(match[1] ?? '');
          local = knownById.get(id);
          if (!local) {
            const track = await fetchTrack(id).catch(() => undefined);
            if (track?.id === id) local = { ...track, track_id: track.id };
          }
        }
      } catch {
        // File paths can still be matched by their display name.
      }
      const display = info || path.split(/[\\/]/).at(-1)?.replace(/\.[^.]+$/, '') || path;
      const [, artist, title] = display.match(/^(.+?) - (.+)$/) ?? [undefined, '', display];
      if (!title && !local) return { display, track: undefined };
      const result = local ? [] : (await searchLibrary(title || display, 20, { kind: 'tracks' })).tracks;
      const exact = result.filter((track) => normalized(track.title) === normalized(title || display)
        && (!artist || normalized(track.artist) === normalized(artist)));
      const match = exact.length === 1 ? exact[0] : undefined;
      const snapshot: TrackSnapshot | undefined = local ?? (match ? { ...match, track_id: match.id } : undefined);
      const track = snapshot ? {
        track_id: snapshot.track_id, title: snapshot.title, artist: snapshot.artist, album: snapshot.album,
        album_id: snapshot.album_id, cover_art_id: snapshot.cover_art_id, duration_sec: snapshot.duration_sec,
        entry_id: '', position: -1, added_at: '',
      } : undefined;
      return { display, track };
    }));
    for (const { display, track } of matches) {
      if (!track) unmatched.push(display);
      else if (used.has(track.track_id)) duplicates++;
      else {
        used.add(track.track_id);
        tracks.push(track);
      }
    }
  }
  return { tracks, unmatched, duplicates };
}
