import { t } from '../../lib/i18n';
export type RepeatMode = 'off' | 'all' | 'one';

export type SleepTimerMode = 'off' | 'track' | number;
export const MAX_SLEEP_MINUTES = 180;

export type CrossfadeSeconds = 0 | 2 | 4 | 6;

export type RightSidebarTab = 'now' | 'queue' | 'recent';

export interface PlayableTrack {
  spoken_playlist_id?: string | undefined;
  id: string;
  title: string;
  artist: string;
  artist_id?: string | undefined;
  artists?: { id: string; name: string }[] | undefined;
  album: string;
  album_id?: string | undefined;
  cover_art_id?: string | undefined;
  duration_sec: number;
}

const repeatModeMessages = { off: 'repeatModeOff', all: 'repeatModeAll', one: 'repeatModeOne' } as const;

export function repeatModeLabel(mode: RepeatMode): string {
  return t(repeatModeMessages[mode]);
}
