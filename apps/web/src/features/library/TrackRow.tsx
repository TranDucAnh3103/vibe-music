import { Show } from 'solid-js';
import { A } from '@solidjs/router';
import { formatDuration } from '../../lib/format';
import { CoverArt } from '../../components/CoverArt';
import {
  HeartFilledIcon,
  HeartIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
} from '../../components/Icons';
import { coverArtUrl } from './libraryApi';
import { useMusicData } from './musicDataContext';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';

export interface TrackRowProps {
  track: PlayableTrack;
  index?: number | undefined;
  showCover?: boolean | undefined;
  queueContext?: PlayableTrack[] | undefined;
  onAddToPlaylist?: ((track: PlayableTrack) => void) | undefined;
  extraActions?: import('solid-js').JSX.Element;
}

export function TrackRow(props: TrackRowProps) {
  const player = usePlayer();
  const musicData = useMusicData();

  const isCurrent = () => player.currentTrack()?.id === props.track.id;
  const isPlayingCurrent = () => isCurrent() && player.isPlaying();
  const liked = () => musicData.isFavorite(props.track.id);

  const handlePlay = () => {
    if (isCurrent()) {
      player.togglePlayPause();
      return;
    }
    player.playTrack(props.track, props.queueContext);
  };

  const handleLike = () => {
    void musicData.toggleFavorite({
      track_id: props.track.id,
      title: props.track.title,
      artist: props.track.artist,
      album: props.track.album,
      album_id: props.track.album_id,
      cover_art_id: props.track.cover_art_id,
      duration_sec: props.track.duration_sec,
    });
  };

  return (
    <li
      class={`group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--color-surface-subtle)] ${
        isCurrent() ? 'bg-[var(--color-surface-subtle)]' : ''
      }`}
    >
      <div class="flex items-center gap-2.5">
        <button
          type="button"
          aria-label={isPlayingCurrent() ? `Pause ${props.track.title}` : `Play ${props.track.title}`}
          onClick={handlePlay}
          class={`touch-target inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--color-surface)] ${
            isCurrent() ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-muted)]'
          }`}
        >
          <Show
            when={isPlayingCurrent()}
            fallback={
              <Show
                when={props.index !== undefined && !isCurrent()}
                fallback={<PlayIcon class="h-4 w-4 translate-x-[1px]" />}
              >
                <span class="tabular-nums text-xs font-medium group-hover:hidden">
                  {(props.index ?? 0) + 1}
                </span>
                <PlayIcon class="hidden h-4 w-4 translate-x-[1px] group-hover:block" />
              </Show>
            }
          >
            <PauseIcon class="h-4 w-4" />
          </Show>
        </button>

        <Show when={props.showCover}>
          <CoverArt
            src={coverArtUrl(props.track.cover_art_id, 128)}
            alt={`${props.track.album || props.track.title} artwork`}
            size={44}
            class="h-11 w-11"
          />
        </Show>
      </div>

      <div class="min-w-0">
        <p
          class={`truncate text-sm font-medium ${
            isCurrent() ? 'text-[var(--color-accent)]' : 'text-[var(--color-text)]'
          }`}
        >
          {props.track.title}
        </p>
        <p class="truncate text-xs text-[var(--color-text-muted)]">
          <span>{props.track.artist || 'Unknown artist'}</span>
          <Show when={props.track.album}>
            <span> &middot; </span>
            <Show
              when={props.track.album_id}
              fallback={<span>{props.track.album}</span>}
            >
              {(alId) => (
                <A
                  href={`/albums/${encodeURIComponent(alId())}`}
                  class="hover:text-[var(--color-text)] hover:underline"
                >
                  {props.track.album}
                </A>
              )}
            </Show>
          </Show>
        </p>
      </div>

      <div class="flex items-center gap-0.5 sm:gap-1">
        <span class="tabular-nums mr-1 hidden text-xs text-[var(--color-text-muted)] sm:inline">
          {formatDuration(props.track.duration_sec)}
        </span>

        <button
          type="button"
          aria-label={liked() ? `Unlike ${props.track.title}` : `Like ${props.track.title}`}
          aria-pressed={liked()}
          onClick={handleLike}
          class={`touch-target inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--color-surface)] ${
            liked()
              ? 'text-[var(--color-accent)]'
              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
          }`}
        >
          <Show when={liked()} fallback={<HeartIcon class="h-4 w-4" />}>
            <HeartFilledIcon class="h-4 w-4" />
          </Show>
        </button>

        <button
          type="button"
          aria-label={`Add ${props.track.title} to queue`}
          title="Add to queue"
          onClick={() => player.addToQueue(props.track)}
          class="touch-target hidden h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface)] hover:text-[var(--color-text)] sm:inline-flex"
        >
          <QueueIcon class="h-4 w-4" />
        </button>

        <Show when={props.onAddToPlaylist}>
          {(cb) => (
            <button
              type="button"
              aria-label={`Add ${props.track.title} to playlist`}
              title="Add to playlist"
              onClick={() => cb()(props.track)}
              class="touch-target inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface)] hover:text-[var(--color-text)]"
            >
              <PlusIcon class="h-4 w-4" />
            </button>
          )}
        </Show>

        {props.extraActions}
      </div>
    </li>
  );
}
