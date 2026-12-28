export type RepeatMode = 'off' | 'all' | 'one';

export interface PlayableTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  album_id?: string | undefined;
  cover_art_id?: string | undefined;
  duration_sec: number;
}
