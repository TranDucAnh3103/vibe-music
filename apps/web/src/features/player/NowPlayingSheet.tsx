import { repeatModeLabel } from './playerTypes';
import { localizeError, translateText, t } from '../../lib/i18n';
import { LocalLyrics } from './LocalLyrics';
import { createExitPresence } from '../../lib/motion';
import { SleepTimerControls } from './SleepTimerControls';
import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { A } from '@solidjs/router';
import { formatDuration } from '../../lib/format';
import { EQ_PRESETS, EQ_PRESET_LABELS } from '../../lib/audioEq';
import { AudioVisualizer } from '../../components/AudioVisualizer';
import { CoverArt } from '../../components/CoverArt';
import { EqualizerBars } from '../../components/EqualizerBars';
import { RangeSlider } from '../../components/RangeSlider';
import {
  HeartFilledIcon,
  HeartIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SlidersIcon,
  TimerIcon,
  TrashIcon,
  VolumeIcon,
  VolumeMuteIcon,
  XIcon,
} from '../../components/Icons';
import { isSyntheticSingleAlbum, trackCoverUrl, metadataText } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { usePlayer } from './playerContext';
import type { CrossfadeSeconds, PlayableTrack } from './playerTypes';

const CROSSFADE_OPTIONS: readonly CrossfadeSeconds[] = [0, 2, 4, 6];

export interface NowPlayingSheetProps {
  open: boolean;
  onClose: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;
/**
 * Fullscreen Spotify-style Liquid Glass Now Playing sheet (<dialog>).
 * Supports:
 * - Swipe down on handle to close (dy > 55px)
 * - Swipe left/right on artwork to skip Next/Previous (|dx| > 55px)
 * - Segmented Player | Up Next tabs for instant track switching
 * - Smooth buffered scrubbing, Sleep timer, Speed & 3-band EQ controls
 */
export function NowPlayingSheet(props: NowPlayingSheetProps) {
  const player = usePlayer();
  const musicData = useMusicData();
  const [tab, setTab] = createSignal<'player' | 'queue'>('player');
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  const [sleepMenuOpen, setSleepMenuOpen] = createSignal(false);
  const sleepMenu = createExitPresence(sleepMenuOpen);
  const [scrubPreview, setScrubPreview] = createSignal<number | null>(null);

  // Swipe state for artwork skip and sheet drag-down
  const [artDragX, setArtDragX] = createSignal(0);
  const [sheetDragY, setSheetDragY] = createSignal(0);
  let artStartX = 0;
  let artStartY = 0;
  let artActive = false;
  let artLockedHoriz = false;
  let handleStartY = 0;
  let handleActive = false;

  let dialogRef: HTMLDialogElement | undefined;

  createEffect(() => {
    const dlg = dialogRef;
    if (!dlg) return;
    if (props.open && !dlg.open) {
      setTab('player');
      setSheetDragY(0);
      setArtDragX(0);
      dlg.showModal();
    } else if (!props.open && dlg.open) {
      dlg.close();
    }
  });

  createEffect(() => {
    const dlg = dialogRef;
    if (!dlg) return;
    const onClose = () => {
      dlg.returnValue = '';
      setSleepMenuOpen(false);
      props.onClose();
    };
    dlg.addEventListener('close', onClose);
    onCleanup(() => dlg.removeEventListener('close', onClose));
  });

  const cycleSpeed = () => {
    const cur = player.playbackRate();
    const idx = SPEED_OPTIONS.findIndex((s) => Math.abs(s - cur) < 0.01);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length] ?? 1;
    player.setPlaybackRate(next);
  };

  const cycleEq = () => {
    const cur = player.eqPreset();
    const idx = EQ_PRESETS.indexOf(cur);
    const next = EQ_PRESETS[(idx + 1) % EQ_PRESETS.length] ?? 'flat';
    player.setEqPreset(next);
  };

  const cycleCrossfade = () => {
    const cur = player.crossfadeSec();
    const idx = CROSSFADE_OPTIONS.indexOf(cur);
    const next = CROSSFADE_OPTIONS[(idx + 1) % CROSSFADE_OPTIONS.length] ?? 0;
    player.setCrossfadeSec(next);
  };

  const sleepLabel = () => {
    const mode = player.sleepTimerMode();
    if (mode === 'off') return 'Timer';
    if (mode === 'track') return 'Track end';
    const rem = player.sleepTimerRemainingSec();
    return rem !== null ? formatDuration(rem) : `${mode}m`;
  };

  const displayedTime = () => scrubPreview() ?? player.currentTime();

  return (
    <>
      <dialog
        ref={dialogRef}
        aria-label={t('uiNowPlaying')}
        class="dialog-sheet"
        style={
          sheetDragY() > 0
            ? { transform: `translateY(${sheetDragY()}px)`, transition: 'none' }
            : undefined
        }
        {...({ closedby: 'any' } as Record<string, unknown>)}
      >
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
              <div class="now-playing-content min-w-0 px-3 min-[380px]:px-5">
                {/* Swipe-down handle + header */}
                <div
                  class="swipe-pan-y flex flex-col gap-2"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    handleActive = true;
                    handleStartY = e.clientY;
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!handleActive) return;
                    const dy = Math.max(0, e.clientY - handleStartY);
                    setSheetDragY(Math.min(180, dy));
                  }}
                  onPointerUp={() => {
                    if (!handleActive) return;
                    handleActive = false;
                    if (sheetDragY() > 55) {
                      setSheetDragY(0);
                      dialogRef?.close();
                    } else {
                      setSheetDragY(0);
                    }
                  }}
                  onPointerCancel={() => {
                    handleActive = false;
                    setSheetDragY(0);
                  }}
                >
                  <div class="mx-auto h-1 w-10 rounded-full bg-[var(--color-text-muted)]/40" aria-hidden="true" />
                  <div class="flex items-center justify-between gap-2">
                    <div class="glass-pill mobile-control-row flex min-w-0 items-center gap-0.5 rounded-full p-0.5">
                      <button
                        type="button"
                        aria-pressed={tab() === 'player'}
                        onClick={() => setTab('player')}
                        class={`pressable cursor-pointer rounded-full px-3 py-1 text-xs font-semibold ${
                          tab() === 'player'
                            ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                            : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                        }`}
                      >
                        {t('uiPlayer')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={tab() === 'queue'}
                        onClick={() => setTab('queue')}
                        class={`tabular-nums pressable cursor-pointer rounded-full px-3 py-1 text-xs font-semibold ${
                          tab() === 'queue'
                            ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                            : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                        }`}
                      >
                        {t('upNextCount', [player.queue().length])}
                      </button>
                    </div>

                    <button
                      type="button"
                      aria-label={t('uiCloseDialog')}
                      onClick={() => dialogRef?.close()}
                      class="touch-target pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                    >
                      <XIcon class="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <Show
                  when={tab() === 'player'}
                  fallback={
                    <div class="flex flex-col gap-3">
                      <div class="flex items-center justify-between">
                        <p class="tabular-nums text-xs text-[var(--color-text-muted)]">
                          {t('uiTapAnySongToSwitchImmediately')}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            player.clearQueue();
                            dialogRef?.close();
                          }}
                          class="pressable inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--color-status-error-fg)] hover:bg-[var(--color-status-error-bg)]"
                        >
                          <TrashIcon class="h-3.5 w-3.5" />
                          <span>{t('uiClear')}</span>
                        </button>
                      </div>

                      <ol class="flex max-h-[56dvh] flex-col gap-1 overflow-y-auto">
                        <For each={player.queue()}>
                          {(qTrack, idx) => {
                            const isCur = () => idx() === player.currentIndex();
                            return (
                              <li
                                class={`flex items-center gap-2.5 rounded-xl p-2 ${
                                  isCur()
                                    ? 'bg-[var(--color-accent-soft)]'
                                    : 'hover:bg-[var(--color-glass-subtle)]'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => player.playQueueAt(idx())}
                                  class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                                >
                                  <CoverArt
                                    src={trackCoverUrl(qTrack, 128)}
                                    alt={qTrack.title}
                                    size={40}
                                    class="h-10 w-10 rounded-lg"
                                  />
                                  <div class="min-w-0 flex-1">
                                    <p
                                      class={`truncate text-sm font-medium ${
                                        isCur()
                                          ? 'font-semibold text-[var(--color-accent)]'
                                          : 'text-[var(--color-text)]'
                                      }`}
                                    >
                                      {qTrack.title}
                                    </p>
                                    <p class="truncate text-xs text-[var(--color-text-muted)]">
                                      {metadataText(qTrack.artist)}
                                    </p>
                                  </div>
                                  <Show when={isCur()}>
                                    <EqualizerBars
                                      playing={player.isPlaying()}
                                      class="text-[var(--color-accent)]"
                                    />
                                  </Show>
                                </button>
                                <button
                                  type="button"
                                  aria-label={t('uiRemove', [qTrack.title])}
                                  onClick={() => player.removeFromQueue(idx())}
                                  class="touch-target inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                                >
                                  <XIcon class="h-3.5 w-3.5" />
                                </button>
                              </li>
                            );
                          }}
                        </For>
                      </ol>
                    </div>
                  }
                >
                  {/* Swipeable cover art area (left = next, right = previous) */}
                  <div
                    class="now-playing-art swipe-pan-y relative mx-auto w-full select-none"
                    onPointerDown={(e) => {
                      artActive = true;
                      artLockedHoriz = false;
                      artStartX = e.clientX;
                      artStartY = e.clientY;
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (!artActive) return;
                      const dx = e.clientX - artStartX;
                      const dy = e.clientY - artStartY;
                      if (!artLockedHoriz) {
                        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                          artLockedHoriz = true;
                        } else {
                          return;
                        }
                      }
                      setArtDragX(Math.max(-110, Math.min(110, dx)));
                    }}
                    onPointerUp={() => {
                      if (!artActive) return;
                      const dx = artDragX();
                      artActive = false;
                      artLockedHoriz = false;
                      setArtDragX(0);
                      if (dx < -55) player.next();
                      else if (dx > 55) player.previous();
                    }}
                    onPointerCancel={() => {
                      artActive = false;
                      artLockedHoriz = false;
                      setArtDragX(0);
                    }}
                  >
                    <div
                      style={
                        artDragX() !== 0
                          ? {
                              transform: `translateX(${artDragX()}px) rotate(${artDragX() * 0.03}deg)`,
                              transition: 'none',
                            }
                          : { transition: 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)' }
                      }
                    >
                      <CoverArt
                        src={trackCoverUrl(track(), 512)}
                        alt={t('uiCover', [track().album || track().title])}
                        size={260}
                        priority="high"
                        class="w-full rounded-2xl shadow-[var(--color-shadow-lg)]"
                      />
                    </div>
                    <div class="mt-2 hidden flex-col items-center gap-1 min-[42rem]:flex">
                      <AudioVisualizer playing={player.isPlaying()} bars={18} />
                      <p class="text-center text-[11px] text-[var(--color-text-muted)]">
                        {t('uiSwipeCoverLeftRightToSkipTrack')}
                      </p>
                    </div>
                  </div>

                  {/* Track title + Like + Add to playlist */}
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                      <h2 class="truncate text-xl font-bold tracking-tight text-[var(--color-text)]">
                        {track().title}
                      </h2>
                      <Show when={metadataText(track().artist) || !isSyntheticSingleAlbum({ name: track().album })}>
                        <p class="mt-0.5 truncate text-sm text-[var(--color-text-muted)]">
                          {[metadataText(track().artist), isSyntheticSingleAlbum({ name: track().album }) ? '' : track().album].filter(Boolean).join(' · ')}
                        </p>
                      </Show>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label={liked() ? t('uiRemoveFromFavorites2') : t('uiAddToFavorites')}
                        aria-pressed={liked()}
                        data-liked={liked() ? 'true' : 'false'}
                        onClick={toggleLike}
                        class={`heart-pop touch-target pressable inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] ${
                          liked() ? 'text-[var(--color-accent-warm)]' : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        <Show when={liked()} fallback={<HeartIcon class="h-5 w-5" />}>
                          <HeartFilledIcon class="h-5 w-5" />
                        </Show>
                      </button>
                      <button
                        type="button"
                        aria-label={t('uiAddToPlaylist3')}
                        onClick={() => setPlaylistTarget(track())}
                        class="touch-target pressable inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        <PlusIcon class="h-5 w-5" />
                      </button>
                    </div>
                  </div>

                  <Show when={player.playbackStatus() || player.playbackError()}>
                    <div class="flex flex-wrap items-center justify-center gap-2 text-sm text-[var(--color-text-muted)]">
                      <span role={player.playbackError() ? 'alert' : 'status'}>
                        {player.playbackError() ? localizeError(player.playbackError()!, 'browserPlaybackError') : player.playbackStatus()}
                      </span>
                      <Show when={player.playbackError()}>
                        <button type="button" onClick={player.retryPlayback}
                          class="glass-pill min-h-9 cursor-pointer rounded-full px-3 text-xs font-semibold">
                          {t('uiRetry')}
                        </button>
                      </Show>
                    </div>
                  </Show>

                  {/* Smooth buffered seek slider */}
                  <div class="w-full">
                    <RangeSlider
                      min={0}
                      max={Math.max(1, player.duration())}
                      step={1}
                      value={Math.min(displayedTime(), Math.max(1, player.duration()))}
                      bufferedValue={player.bufferedTime()}
                      ariaLabel="Now playing seek position"
                      onInput={(v) => setScrubPreview(v)}
                      onCommit={(v) => {
                        setScrubPreview(null);
                        player.seek(v);
                      }}
                    />
                    <div class="tabular-nums flex justify-between text-xs text-[var(--color-text-muted)]">
                      <span>{formatDuration(displayedTime())}</span>
                      <span>{formatDuration(player.duration())}</span>
                    </div>
                  </div>

                  {/* Main transport controls */}
                  <div class="flex items-center justify-center gap-2 [&>button]:shrink-0 min-[380px]:gap-3">
                    <button
                      type="button"
                      aria-label={t('uiToggleShuffle')}
                      aria-pressed={player.shuffle()}
                      onClick={player.toggleShuffle}
                      class={`touch-target pressable inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] ${
                        player.shuffle()
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'text-[var(--color-text-muted)]'
                      }`}
                    >
                      <ShuffleIcon class="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('uiPreviousTrack')}
                      onClick={player.previous}
                      class="touch-target pressable inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                    >
                      <SkipBackIcon class="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label={player.playRequested() ? t('pauseTrack') : t('playTrack')}
                      onClick={player.togglePlayPause}
                      class="touch-target pressable inline-flex h-14 w-14 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.3),0_6px_20px_oklch(20%_0.06_200/0.28)]"
                    >
                      <Show
                        when={player.playRequested()}
                        fallback={<PlayIcon class="h-6 w-6 translate-x-[1px]" />}
                      >
                        <PauseIcon class="h-6 w-6" />
                      </Show>
                    </button>
                    <button
                      type="button"
                      aria-label={t('uiNextTrack')}
                      onClick={player.next}
                      class="touch-target pressable inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                    >
                      <SkipForwardIcon class="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('uiRepeatMode', [repeatModeLabel(player.repeat())])}
                      onClick={player.cycleRepeat}
                      class={`touch-target pressable inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] ${
                        player.repeat() !== 'off'
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'text-[var(--color-text-muted)]'
                      }`}
                    >
                      <Show
                        when={player.repeat() === 'one'}
                        fallback={<RepeatIcon class="h-5 w-5" />}
                      >
                        <RepeatOneIcon class="h-5 w-5" />
                      </Show>
                    </button>
                  </div>

                  {/* Power feature chips: Sleep timer, Speed, EQ */}
                  <div class="compact-action-row flex items-center justify-[safe_center] gap-2">
                    <button
                      type="button"
                      aria-expanded={sleepMenuOpen()}
                      onClick={() => setSleepMenuOpen((prev) => !prev)}
                      class={`pressable inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${
                        player.sleepTimerMode() !== 'off'
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      <TimerIcon class="h-3.5 w-3.5" />
                      <span class="tabular-nums">{sleepLabel()}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={t('uiCyclePlaybackSpeed')}
                      onClick={cycleSpeed}
                      class={`tabular-nums pressable inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium ${
                        player.playbackRate() !== 1
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      <span>{player.playbackRate()}&times;</span>
                    </button>

                    <button
                      type="button"
                      aria-label={t('uiCycleEqualizerPreset')}
                      onClick={cycleEq}
                      class={`pressable inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${
                        player.eqPreset() !== 'flat'
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      <SlidersIcon class="h-3.5 w-3.5" />
                      <span>{translateText(EQ_PRESET_LABELS[player.eqPreset()])}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={t('uiCycleCrossfadeDuration')}
                      onClick={cycleCrossfade}
                      class={`tabular-nums pressable inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium ${
                        player.crossfadeSec() > 0
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      <span>{player.crossfadeSec() > 0 ? t('uiFadeS', [player.crossfadeSec()]) : t('uiFadeOff')}</span>
                    </button>
                  </div>

                  <Show when={sleepMenu.value()}>
                    <SleepTimerControls leaving={sleepMenu.leaving()} onSet={() => setSleepMenuOpen(false)} />
                  </Show>

                  <LocalLyrics />

                  {/* Volume row */}
                  <div class="flex w-full min-w-0 items-center gap-2">
                    <button
                      type="button"
                      aria-label={player.muted() ? t('uiUnmute') : t('uiMute')}
                      onClick={player.toggleMute}
                      class="touch-target pressable inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)]"
                    >
                      <Show
                        when={player.muted() || player.volume() === 0}
                        fallback={<VolumeIcon class="h-4 w-4" />}
                      >
                        <VolumeMuteIcon class="h-4 w-4" />
                      </Show>
                    </button>
                    <div class="min-w-0 flex-1">
                      <RangeSlider
                        min={0}
                        max={100}
                        step={1}
                        value={Math.round((player.muted() ? 0 : player.volume()) * 100)}
                        ariaLabel="Modal volume"
                        onInput={(v) => player.setVolume(v / 100)}
                      />
                    </div>
                    <A
                      href="/queue"
                      onClick={() => dialogRef?.close()}
                      class="glass-pill pressable inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--color-text)]"
                    >
                      <span>{t('uiFullQueue')}</span>
                    </A>
                  </div>
                </Show>
              </div>
            );
          }}
        </Show>
      </dialog>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </>
  );
}
