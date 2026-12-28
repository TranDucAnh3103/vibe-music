import { Show } from 'solid-js';
import { A } from '@solidjs/router';
import { formatDuration } from '../../lib/format';
import { CoverArt } from '../../components/CoverArt';
import { RangeSlider } from '../../components/RangeSlider';
import {
  HeartFilledIcon,
  HeartIcon,
  PauseIcon,
  PlayIcon,
  QueueIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';
import { usePlayer } from './playerContext';

export function PlayerBar() {
  const player = usePlayer();
  const musicData = useMusicData();

  return (
    <Show when={player.currentTrack()}>
      {(track) => {
        const liked = () => musicData.isFavorite(track().id);
        const toggleLike = () => {
          void musicData.toggleFavorite({
            track_id: track().id,
            title: track().title,
            artist: track().artist,
            album: track().album,
            album_id: track().album_id,
            cover_art_id: track().cover_art_id,
            duration_sec: track().duration_sec,
          });
        };

        return (
          <aside
            aria-label="Audio player"
            class="surface-glass fixed right-0 bottom-16 left-0 z-30 border-t border-[var(--color-border)] md:bottom-0"
          >
            <Show when={player.playbackError()}>
              {(msg) => (
                <div
                  role="alert"
                  class="border-b border-[var(--color-border)] bg-[var(--color-status-error-bg)] px-4 py-1 text-center text-xs text-[var(--color-status-error-fg)]"
                >
                  {msg()}
                </div>
              )}
            </Show>

            {/* Mobile compact progress hairline */}
            <div class="h-0.5 w-full bg-[var(--color-border)] md:hidden">
              <div
                class="h-full bg-[var(--color-accent)] transition-[width] duration-150"
                style={{
                  width: `${
                    player.duration() > 0
                      ? Math.min(100, (player.currentTime() / player.duration()) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>

            <div class="mx-auto grid max-w-7xl grid-cols-[1fr_auto] items-center gap-3 px-3 py-2 sm:px-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.9fr)] md:gap-4 md:py-2.5">
              {/* Left: artwork + track metadata + like */}
              <div class="flex min-w-0 items-center gap-3">
                <CoverArt
                  src={coverArtUrl(track().cover_art_id, 128)}
                  alt={`${track().album || track().title} cover`}
                  size={48}
                  class="h-11 w-11 shrink-0 md:h-12 md:w-12"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-medium text-[var(--color-text)]">
                    {track().title}
                  </p>
                  <p class="truncate text-xs text-[var(--color-text-muted)]">
                    {track().artist || 'Unknown artist'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={liked() ? 'Remove from favorites' : 'Add to favorites'}
                  aria-pressed={liked()}
                  onClick={toggleLike}
                  class={`touch-target inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--color-surface-subtle)] ${
                    liked()
                      ? 'text-[var(--color-accent)]'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  <Show when={liked()} fallback={<HeartIcon class="h-4 w-4" />}>
                    <HeartFilledIcon class="h-4 w-4" />
                  </Show>
                </button>
              </div>

              {/* Center: transport controls + desktop seek slider */}
              <div class="flex flex-col items-center gap-1">
                <div class="flex items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    aria-label="Toggle shuffle"
                    aria-pressed={player.shuffle()}
                    onClick={player.toggleShuffle}
                    class={`hidden h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--color-surface-subtle)] md:inline-flex ${
                      player.shuffle()
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    <ShuffleIcon class="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label="Previous track"
                    onClick={player.previous}
                    class="touch-target hidden h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-subtle)] sm:inline-flex"
                  >
                    <SkipBackIcon class="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label={player.isPlaying() ? 'Pause' : 'Play'}
                    onClick={player.togglePlayPause}
                    class="touch-target inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] transition-opacity hover:opacity-90"
                  >
                    <Show
                      when={player.isPlaying()}
                      fallback={<PlayIcon class="h-5 w-5 translate-x-[1px]" />}
                    >
                      <PauseIcon class="h-5 w-5" />
                    </Show>
                  </button>

                  <button
                    type="button"
                    aria-label="Next track"
                    onClick={player.next}
                    class="touch-target inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-subtle)]"
                  >
                    <SkipForwardIcon class="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label={`Repeat mode: ${player.repeat()}`}
                    onClick={player.cycleRepeat}
                    class={`hidden h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--color-surface-subtle)] md:inline-flex ${
                      player.repeat() !== 'off'
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    <Show
                      when={player.repeat() === 'one'}
                      fallback={<RepeatIcon class="h-4 w-4" />}
                    >
                      <RepeatOneIcon class="h-4 w-4" />
                    </Show>
                  </button>
                </div>

                <div class="hidden w-full max-w-lg items-center gap-2 md:flex">
                  <span class="tabular-nums w-10 text-right text-xs text-[var(--color-text-muted)]">
                    {formatDuration(player.currentTime())}
                  </span>
                  <RangeSlider
                    min={0}
                    max={Math.max(1, player.duration())}
                    step={1}
                    value={Math.min(player.currentTime(), Math.max(1, player.duration()))}
                    ariaLabel="Playback position"
                    ariaValueText={`${formatDuration(player.currentTime())} of ${formatDuration(player.duration())}`}
                    onInput={(v) => player.seek(v)}
                  />
                  <span class="tabular-nums w-10 text-xs text-[var(--color-text-muted)]">
                    {formatDuration(player.duration())}
                  </span>
                </div>
              </div>

              {/* Right: queue link + volume slider (desktop) */}
              <div class="hidden items-center justify-end gap-2 md:flex">
                <A
                  href="/queue"
                  aria-label="Open queue"
                  class="touch-target inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]"
                >
                  <QueueIcon class="h-4 w-4" />
                </A>
                <button
                  type="button"
                  aria-label={player.muted() ? 'Unmute' : 'Mute'}
                  onClick={player.toggleMute}
                  class="touch-target inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]"
                >
                  <Show
                    when={player.muted() || player.volume() === 0}
                    fallback={<VolumeIcon class="h-4 w-4" />}
                  >
                    <VolumeMuteIcon class="h-4 w-4" />
                  </Show>
                </button>
                <div class="w-24">
                  <RangeSlider
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round((player.muted() ? 0 : player.volume()) * 100)}
                    ariaLabel="Volume"
                    ariaValueText={`${Math.round((player.muted() ? 0 : player.volume()) * 100)}%`}
                    onInput={(v) => player.setVolume(v / 100)}
                  />
                </div>
              </div>
            </div>
          </aside>
        );
      }}
    </Show>
  );
}
