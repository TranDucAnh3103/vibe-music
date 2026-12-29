import { repeatModeLabel } from './playerTypes';
import { localizeError, t } from '../../lib/i18n';
import { createExitPresence } from '../../lib/motion';
import { ModalDialog } from '../../components/ModalDialog';
import { SleepTimerControls } from './SleepTimerControls';
import { Show, createSignal } from 'solid-js';
import { A } from '@solidjs/router';
import { formatDuration } from '../../lib/format';
import { CoverArt } from '../../components/CoverArt';
import { RangeSlider } from '../../components/RangeSlider';
import {
  HeartFilledIcon,
  HeartIcon,
  MaximizeIcon,
  PanelRightIcon,
  PauseIcon,
  PlayIcon,
  QueueIcon,
  RefreshIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  TimerIcon,
  VolumeIcon,
  VolumeMuteIcon,
  XIcon,
} from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';
import { NowPlayingSheet } from './NowPlayingSheet';
import { usePlayer } from './playerContext';

export interface PlayerBarProps {
  navHidden?: boolean | undefined;
}

export function PlayerBar(props: PlayerBarProps) {
  const player = usePlayer();
  const musicData = useMusicData();
  const [expanded, setExpanded] = createSignal(false);
  const [timerOpen, setTimerOpen] = createSignal(false);
  const [scrubPreview, setScrubPreview] = createSignal<number | null>(null);
  const presence = createExitPresence(player.currentTrack);

  // Mobile mini-player swipe gesture state
  const [dragX, setDragX] = createSignal(0);
  const [dragY, setDragY] = createSignal(0);
  const [dragging, setDragging] = createSignal(false);
  let startX = 0;
  let startY = 0;
  let pointerId: number | null = null;
  let movedEnough = false;

  const resetGesture = () => {
    setDragging(false);
    setDragX(0);
    setDragY(0);
    pointerId = null;
  };

  return (
    <Show when={presence.value()}>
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

        const shownTime = () => scrubPreview() ?? player.currentTime();
        const progressPct = () =>
          player.duration() > 0
            ? Math.min(100, (shownTime() / player.duration()) * 100)
            : 0;

        const timerBadge = () => {
          const mode = player.sleepTimerMode();
          if (mode === 'off') return null;
          if (mode === 'track') return 'Track';
          const rem = player.sleepTimerRemainingSec();
          return rem !== null ? formatDuration(rem) : `${mode}m`;
        };

        const dragHint = () => {
          if (dragX() < -42) return 'Next track →';
          if (dragX() > 42) return '← Previous';
          if (dragY() < -34) return '↑ Expand';
          if (dragY() > 38) return '↓ Dismiss';
          return null;
        };

        return (
          <>
            <aside
              aria-label={t('uiAudioPlayer')}
              data-nav-hidden={props.navHidden ? 'true' : 'false'}
              inert={presence.leaving()}
              aria-hidden={presence.leaving() ? 'true' : undefined}
              data-leaving={presence.leaving() ? 'true' : undefined}
              style={
                dragging()
                  ? {
                      transform: `translate3d(${dragX()}px, ${dragY()}px, 0)`,
                      opacity: dragY() > 16 ? Math.max(0.55, 1 - dragY() / 160) : 1,
                      transition: 'none',
                    }
                  : undefined
              }
              class="glass-floating chrome-player swipe-pan-y fixed right-3 bottom-[5.125rem] left-3 z-30 overflow-hidden rounded-2xl md:static md:right-auto md:bottom-auto md:left-auto md:shrink-0 md:rounded-2xl"
              onPointerDown={(e) => {
                // Only engage swipe gestures on narrow mobile viewports and non-slider controls.
                if (typeof window !== 'undefined' && window.innerWidth >= 768) return;
                if ((e.target as HTMLElement).closest('input, button')) {
                  return;
                }
                pointerId = e.pointerId;
                startX = e.clientX;
                startY = e.clientY;
                movedEnough = false;
                setDragging(true);
              }}
              onPointerMove={(e) => {
                if (pointerId !== e.pointerId) return;
                const dx = e.clientX - startX;
                const dy = e.clientY - startY;
                if (!movedEnough && Math.hypot(dx, dy) < 8) return;
                movedEnough = true;
                if (Math.abs(dx) >= Math.abs(dy)) {
                  setDragX(Math.max(-100, Math.min(100, dx * 0.72)));
                  setDragY(0);
                } else {
                  setDragX(0);
                  setDragY(Math.max(-72, Math.min(82, dy * 0.78)));
                }
              }}
              onPointerUp={(e) => {
                if (pointerId !== e.pointerId) return;
                const dx = dragX();
                const dy = dragY();
                const didSwipe = movedEnough;
                resetGesture();
                if (!didSwipe) return;
                if (dx < -50) player.next();
                else if (dx > 50) player.previous();
                else if (dy < -40) setExpanded(true);
                else if (dy > 46) player.dismissPlayer();
              }}
              onPointerCancel={resetGesture}
            >
              {/* Directional swipe gesture hint overlay on mobile */}
              <Show when={dragHint()}>
                {(hint) => (
                  <div
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center bg-[var(--color-accent-soft)] py-0.5 text-[11px] font-semibold text-[var(--color-accent)] md:hidden"
                  >
                    {hint()}
                  </div>
                )}
              </Show>

              <Show when={player.playbackStatus()}>
                <p role="status" class="border-b border-[var(--color-glass-border)] px-3 py-1.5 text-center text-xs font-medium text-[var(--color-text-muted)]">
                  {player.playbackStatus()}
                </p>
              </Show>

              {/* Honest playback error banner with Retry action */}
              <Show when={player.playbackError()}>
                {(msg) => (
                  <div
                    role="alert"
                    class="flex items-center justify-center gap-3 border-b border-[var(--color-glass-border)] bg-[var(--color-status-error-bg)] px-4 py-1.5 text-xs font-medium text-[var(--color-status-error-fg)]"
                  >
                    <span>{localizeError(msg(), 'browserPlaybackError')}</span>
                    <button
                      type="button"
                      onClick={player.retryPlayback}
                      class="pressable inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--color-glass-floating)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--color-text)]"
                    >
                      <RefreshIcon class="h-3 w-3" />
                      <span>{t('uiRetry')}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={t('uiDismissPlaybackError')}
                      onClick={player.clearPlaybackError}
                      class="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full hover:bg-black/10"
                    >
                      <XIcon class="h-3 w-3" />
                    </button>
                  </div>
                )}
              </Show>

              {/* Mobile hairline progress indicator */}
              <div class="h-0.5 w-full bg-[var(--color-glass-border)] md:hidden">
                <div
                  class="h-full bg-[var(--color-accent)] transition-[width] duration-150"
                  style={{ width: `${progressPct()}%` }}
                />
              </div>

              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 px-2.5 py-2 sm:gap-2 sm:px-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.05fr)] md:gap-4 md:py-2.5">
                {/* Left: cover + title/artist + heart */}
                <div class="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    aria-label={t('uiExpandNowPlayingControls')}
                    onClick={() => {
                      if (!movedEnough) setExpanded(true);
                    }}
                    class="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl text-left md:hidden"
                  >
                    <CoverArt
                      src={coverArtUrl(track().cover_art_id, 128)}
                      alt={t('uiCover', [track().album || track().title])}
                      size={40}
                      class="h-10 w-10 shrink-0 rounded-lg"
                    />
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-semibold leading-tight text-[var(--color-text)]">
                        {track().title}
                      </p>
                      <p class="truncate text-xs leading-tight text-[var(--color-text-muted)]">
                        {track().artist || t('uiUnknownArtist')}
                      </p>
                    </div>
                  </button>

                  <div class="hidden min-w-0 items-center gap-3 md:flex">
                    <CoverArt
                      src={coverArtUrl(track().cover_art_id, 128)}
                      alt={t('uiCover', [track().album || track().title])}
                      size={56}
                      class="h-13 w-13 shrink-0 rounded-xl shadow-sm"
                    />
                    <div class="min-w-0">
                      <Show
                        when={track().album_id}
                        fallback={
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                            {track().title}
                          </p>
                        }
                      >
                        {(alId) => (
                          <A
                            href={`/albums/${encodeURIComponent(alId())}`}
                            class="block truncate text-sm font-semibold text-[var(--color-text)] hover:underline"
                          >
                            {track().title}
                          </A>
                        )}
                      </Show>
                      <p class="truncate text-xs text-[var(--color-text-muted)]">
                        {track().artist || t('uiUnknownArtist')}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={liked() ? t('uiRemoveFromFavorites2') : t('uiAddToFavorites')}
                    aria-pressed={liked()}
                    data-liked={liked() ? 'true' : 'false'}
                    onClick={toggleLike}
                    class={`heart-pop touch-target pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] ${
                      liked()
                        ? 'text-[var(--color-accent-warm)]'
                        : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <Show when={liked()} fallback={<HeartIcon class="h-4 w-4" />}>
                      <HeartFilledIcon class="h-4 w-4" />
                    </Show>
                  </button>
                </div>

                {/* Center: transport controls + buffered smooth seek slider */}
                <div class="flex flex-col items-center gap-0.5">
                  <div class="flex items-center gap-1 sm:gap-2">
                    <button
                      type="button"
                      aria-label={t('uiToggleShuffle')}
                      aria-pressed={player.shuffle()}
                      onClick={player.toggleShuffle}
                      class={`pressable hidden h-8 w-8 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] md:inline-flex ${
                        player.shuffle()
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      <ShuffleIcon class="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      aria-label={t('uiPreviousTrack')}
                      onClick={player.previous}
                      class="touch-target pressable hidden h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)] sm:inline-flex"
                    >
                      <SkipBackIcon class="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      aria-label={player.playRequested() ? t('pauseTrack') : t('playTrack')}
                      onClick={player.togglePlayPause}
                      class="touch-target pressable inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_4px_14px_oklch(20%_0.06_200/0.25)] hover:opacity-92"
                    >
                      <Show
                        when={player.playRequested()}
                        fallback={<PlayIcon class="h-4.5 w-4.5 translate-x-[1px]" />}
                      >
                        <PauseIcon class="h-4.5 w-4.5" />
                      </Show>
                    </button>

                    <button
                      type="button"
                      aria-label={t('uiNextTrack')}
                      onClick={player.next}
                      class="touch-target pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                    >
                      <SkipForwardIcon class="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      aria-label={t('uiRepeatMode', [repeatModeLabel(player.repeat())])}
                      onClick={player.cycleRepeat}
                      class={`pressable hidden h-8 w-8 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] md:inline-flex ${
                        player.repeat() !== 'off'
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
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

                  <div class="hidden w-full max-w-xl items-center gap-2.5 md:flex">
                    <span class="tabular-nums w-9 text-right text-[11px] text-[var(--color-text-muted)]">
                      {formatDuration(shownTime())}
                    </span>
                    <RangeSlider
                      min={0}
                      max={Math.max(1, player.duration())}
                      step={1}
                      value={Math.min(shownTime(), Math.max(1, player.duration()))}
                      bufferedValue={player.bufferedTime()}
                      ariaLabel="Playback position"
                      ariaValueText={`${formatDuration(shownTime())} of ${formatDuration(player.duration())}`}
                      onInput={(v) => setScrubPreview(v)}
                      onCommit={(v) => {
                        setScrubPreview(null);
                        player.seek(v);
                      }}
                    />
                    <span class="tabular-nums w-9 text-[11px] text-[var(--color-text-muted)]">
                      {formatDuration(player.duration())}
                    </span>
                  </div>
                </div>

                {/* Right: Timer/Speed pills + Now Playing + Queue + Volume + Expand + Dismiss */}
                <div class="hidden items-center justify-end gap-1 md:flex">
                  <button
                    type="button"
                    aria-label={t('uiSetSleepTimer')}
                    aria-haspopup="dialog"
                    onClick={() => setTimerOpen(true)}
                    class={`tabular-nums pressable inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${
                      timerBadge()
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)]'
                    }`}
                  >
                    <TimerIcon class="h-4 w-4" />
                    <Show when={timerBadge()}>{(label) => <span>{label()}</span>}</Show>
                  </button>

                  <Show when={player.playbackRate() !== 1}>
                    <button
                      type="button"
                      aria-label={t('uiResetPlaybackSpeed')}
                      onClick={() => player.setPlaybackRate(1)}
                      class="tabular-nums pressable inline-flex h-7 cursor-pointer items-center rounded-full bg-[var(--color-accent-soft)] px-2 text-[11px] font-semibold text-[var(--color-accent)]"
                    >
                      {player.playbackRate()}&times;
                    </button>
                  </Show>

                  <button
                    type="button"
                    aria-label={t('uiToggleNowPlayingPanel')}
                    aria-pressed={player.nowPlayingOpen()}
                    title={t('uiNowPlayingPanelQ')}
                    onClick={player.toggleNowPlaying}
                    class={`pressable hidden h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] xl:inline-flex ${
                      player.nowPlayingOpen()
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <PanelRightIcon class="h-4 w-4" />
                  </button>

                  <A
                    href="/queue"
                    aria-label={t('uiOpenQueue')}
                    title={t('uiQueue')}
                    class="touch-target pressable inline-flex h-8.5 w-8.5 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                  >
                    <QueueIcon class="h-4 w-4" />
                  </A>

                  <button
                    type="button"
                    aria-label={player.muted() ? t('uiUnmute') : t('uiMute')}
                    onClick={player.toggleMute}
                    class="touch-target pressable inline-flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                  >
                    <Show
                      when={player.muted() || player.volume() === 0}
                      fallback={<VolumeIcon class="h-4 w-4" />}
                    >
                      <VolumeMuteIcon class="h-4 w-4" />
                    </Show>
                  </button>

                  <div class="w-22">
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

                  <button
                    type="button"
                    aria-label={t('uiOpenNowPlayingView')}
                    title={t('uiFullScreenPlayer')}
                    onClick={() => setExpanded(true)}
                    class="touch-target pressable inline-flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                  >
                    <MaximizeIcon class="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label={t('uiDismissPlayer')}
                    title={t('uiClosePlayer')}
                    onClick={player.dismissPlayer}
                    class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                  >
                    <XIcon class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </aside>

            <ModalDialog open={timerOpen() && !presence.leaving()} title={t('uiSleepTimer')} onClose={() => setTimerOpen(false)}>
              <SleepTimerControls onSet={() => setTimerOpen(false)} />
            </ModalDialog>
            <NowPlayingSheet open={expanded() && !presence.leaving()} onClose={() => setExpanded(false)} />
          </>
        );
      }}
    </Show>
  );
}
