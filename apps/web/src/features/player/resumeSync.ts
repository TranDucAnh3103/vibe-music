import { ApiError, apiJson } from '../../lib/http';
import type { TrackSnapshot } from '../playlists/playlistsApi';
import type { PlayableTrack } from './playerTypes';

interface Resume {
  track: TrackSnapshot;
  position_sec: number;
  version: number;
  updated_at: string;
}

export function createResumeSync() {
  let user: string | undefined;
  let version: number | undefined;
  let suspended = false;
  let pending = false;
  let lastWrite = 0;
  let generation = 0;
  let lastPosition: number | undefined;
  let lastTrack: string | undefined;

  async function open(userId: string) {
    user = userId;
    lastWrite = 0;
    lastPosition = undefined;
    lastTrack = undefined;
    suspended = pending = false;
    version = undefined;
    const call = ++generation;
    try {
      const response = await apiJson<{ resume: Resume | null }>('/api/v1/resume');
      if (generation !== call) return;
      version = response.resume?.version ?? 0;
      return response.resume;
    } catch {
      return;
    }
  }

  function close() {
    user = undefined;
    version = undefined;
    generation++;
  }

  async function save(userId: string, csrfToken: string, track: PlayableTrack, time: number, force: boolean) {
    if (user !== userId || version === undefined || pending || suspended || !Number.isFinite(time) ||
      (!force && Date.now() - lastWrite < 15_000) || (lastTrack === track.id && lastPosition === time)) return;
    const call = generation;
    pending = true;
    lastWrite = Date.now();
    try {
      const response = await apiJson<{ resume: Resume }>('/api/v1/resume', {
        method: 'PUT',
        csrfToken,
        body: {
          track: {
            track_id: track.id, title: track.title, artist: track.artist, album: track.album,
            cover_art_id: track.cover_art_id, album_id: track.album_id, duration_sec: track.duration_sec,
          },
          position_sec: time,
          playlist_id: track.spoken_playlist_id,
          version,
        },
      });
      if (generation !== call) return;
      version = response.resume.version;
      lastTrack = track.id;
      lastPosition = time;
    } catch (error) {
      if (generation === call && error instanceof ApiError && error.status === 409) suspended = true;
    } finally {
      if (generation === call) pending = false;
    }
  }

  return { open, close, save };
}
