export type RepeatMode = 'off' | 'all' | 'one';

export type SleepTimerMode = 'off' | 'track' | number;

export type CrossfadeSeconds = 0 | 2 | 4 | 6;

export type RightSidebarTab = 'now' | 'queue' | 'recent';

export interface PlayableTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  album_id?: string | undefined;
  cover_art_id?: string | undefined;
  duration_sec: number;
}
