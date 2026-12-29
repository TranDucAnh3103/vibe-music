import { t } from '../../lib/i18n';
import { createLongPress } from '../../lib/longPress';
import { Show, createSignal, onCleanup, type JSX } from 'solid-js';
import { A } from '@solidjs/router';
import { formatDuration } from '../../lib/format';
import { CoverArt } from '../../components/CoverArt';
import { EqualizerBars } from '../../components/EqualizerBars';
import { useToast } from '../../components/ToastContext';
import {
  HeartFilledIcon,
  HeartIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
} from '../../components/Icons';
import { albumLinkId, isSyntheticSingleAlbum, trackCoverUrl, metadataText } from './libraryApi';
import { useMusicData } from './musicDataContext';
import { useTrackMenu, type CustomMenuAction } from './TrackContextMenu';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';

export interface TrackRowProps {
  track: PlayableTrack;
  index?: number | undefined;
  showCover?: boolean | undefined;
  showAlbumCol?: boolean | undefined;
  hideAlbumSubtitle?: boolean | undefined;
  queueContext?: PlayableTrack[] | undefined;
  extraMenuActions?: CustomMenuAction[] | undefined;
  onAddToPlaylist?: ((track: PlayableTrack) => void) | undefined;
  extraActions?: JSX.Element;
  leadingHandle?: JSX.Element;
  draggable?: boolean | undefined;
  onDragStart?: ((e: DragEvent) => void) | undefined;
  onDragOver?: ((e: DragEvent) => void) | undefined;
  onDragLeave?: ((e: DragEvent) => void) | undefined;
  onDrop?: ((e: DragEvent) => void) | undefined;
  dragOver?: boolean | undefined;
}

export function TrackRow(props: TrackRowProps) {
  const player = usePlayer();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const toast = useToast();

  // Touch swipe-right to queue
  const [swipeX, setSwipeX] = createSignal(0);
  let touchStartX = 0;
  let touchStartY = 0;
  let touchActive = false;
  let touchLockedHoriz = false;

  const isCurrent = () => player.currentTrack()?.id === props.track.id;
  const isPlayingCurrent = () => isCurrent() && player.isPlaying();
  const liked = () => musicData.isFavorite(props.track.id);
  const showCover = () => props.showCover !== false;

  const longPress = createLongPress({
    onOpen: (pos) =>
      trackMenu.openTrackMenu(props.track, pos, props.queueContext, props.extraMenuActions),
  });
  onCleanup(() => longPress.dispose());

  const handlePlay = () => {
    if (longPress.consumeLongPressClick()) return;
    if (isCurrent()) {
      player.togglePlayPause();
      return;
    }
    player.playTrack(props.track, props.queueContext);
  };

  const handleMoreClick = (e: MouseEvent) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    trackMenu.openTrackMenu(
      props.track,
      { x: rect.left - 190, y: rect.bottom + 6 },
      props.queueContext,
      props.extraMenuActions,
    );
  };

  const handleLike = (e: MouseEvent) => {
    e.stopPropagation();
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

  const handleQueue = (e: MouseEvent) => {
    e.stopPropagation();
    player.addToQueue(props.track);
    toast.showToast(t('uiAddedToQueue', [props.track.title]));
  };

  return (
    <li
      draggable={props.draggable}
      onDragStart={props.onDragStart}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
      onContextMenu={longPress.onContextMenu}
      onPointerDown={(e) => {
        longPress.onPointerDown(e);
        if (e.pointerType !== 'touch') return;
        touchActive = true;
        touchLockedHoriz = false;
        touchStartX = e.clientX;
        touchStartY = e.clientY;
      }}
      onPointerMove={(e) => {
        longPress.onPointerMove(e);
        if (!touchActive) return;
        const dx = e.clientX - touchStartX;
        const dy = e.clientY - touchStartY;
        if (!touchLockedHoriz) {
          if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
            touchActive = false;
            return;
          }
          if (dx > 14 && dx > Math.abs(dy) * 1.5) {
            touchLockedHoriz = true;
          } else {
            return;
          }
        }
        setSwipeX(Math.max(0, Math.min(84, dx * 0.78)));
      }}
      onPointerUp={() => {
        longPress.onPointerUp();
        if (!touchActive) return;
        const dx = swipeX();
        touchActive = false;
        touchLockedHoriz = false;
        if (dx !== 0) setSwipeX(0);
        if (dx >= 58) {
          player.addToQueue(props.track);
          toast.showToast(t('queuedTrack', [props.track.title]));
        }
      }}
      onPointerCancel={() => {
        longPress.onPointerCancel();
        touchActive = false;
        touchLockedHoriz = false;
        if (swipeX() !== 0) setSwipeX(0);
      }}
      class={`swipe-pan-y long-press-target group relative cursor-pointer overflow-clip rounded-xl transition-colors ${
        props.dragOver ? 'drag-over-row' : ''
      } ${
        isCurrent()
          ? 'bg-[var(--color-accent-soft)]'
          : 'hover:bg-[var(--color-glass-subtle)]'
      }`}
    >
      {/* Touch swipe-right queue reveal cue */}
      <Show when={swipeX() > 8}>
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-0 flex items-center bg-[var(--color-accent-soft)] px-3 text-xs font-semibold text-[var(--color-accent)]"
        >
          <QueueIcon class="mr-1 h-3.5 w-3.5" />
          <span>{t('uiQueue')}</span>
        </div>
      </Show>

      <div
        style={
          swipeX() > 0
            ? { transform: `translateX(${swipeX()}px)`, transition: 'none' }
            : { transition: 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)' }
        }
        class={`grid items-center gap-3 px-2 py-2 ${
          props.showAlbumCol
            ? 'grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,2fr)_minmax(0,1.2fr)_auto]'
            : 'grid-cols-[auto_minmax(0,1fr)_auto]'
        }`}
      >
        <div class="flex items-center justify-center gap-1">
          {props.leadingHandle}
          <button
            type="button"
            aria-label={isPlayingCurrent() ? t('uiPause', [props.track.title]) : t('uiPlay', [props.track.title])}
            onClick={(e) => {
              e.stopPropagation();
              handlePlay();
            }}
            class={`touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-floating)] ${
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
              <span class="inline-flex group-hover:hidden">
                <EqualizerBars playing={isPlayingCurrent()} />
              </span>
              <PauseIcon class="hidden h-4 w-4 group-hover:block" />
            </Show>
          </button>
        </div>

        <div class="min-w-0">
          <button
            type="button"
            onClick={handlePlay}
            class="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-lg text-left"
          >
            <Show when={showCover()}>
              <CoverArt
                src={trackCoverUrl(props.track, 128)}
                alt={t('trackArtwork', [props.track.album || props.track.title])}
                size={48}
                zoomOnHover
                class="h-12 w-12 rounded-xl"
              />
            </Show>
            <span class="min-w-0 flex-1">
              <span
                class={`block truncate text-sm font-semibold ${
                  isCurrent() ? 'text-[var(--color-accent)]' : 'text-[var(--color-text)]'
                }`}
              >
                {props.track.title}
              </span>
              <Show when={[metadataText(props.track.artist),
                !props.showAlbumCol && !props.hideAlbumSubtitle && !isSyntheticSingleAlbum({ name: props.track.album }) ? props.track.album : '',
              ].filter(Boolean).join(' · ')}>
                {(subtitle) => <span class="block truncate text-xs text-[var(--color-text-muted)]">{subtitle()}</span>}
              </Show>
            </span>
          </button>
        </div>

        <Show when={props.showAlbumCol}>
          <div class="hidden min-w-0 md:block">
            <Show
              when={albumLinkId(props.track)}
              fallback={
                <span class="block truncate text-xs text-[var(--color-text-muted)]">
                  {isSyntheticSingleAlbum({ name: props.track.album }) ? '—' : props.track.album}
                </span>
              }
            >
              {(albumID) => (
                <A
                  href={`/albums/${encodeURIComponent(albumID())}`}
                  onClick={(e) => e.stopPropagation()}
                  class="block truncate text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:underline"
                >
                  {props.track.album}
                </A>
              )}
            </Show>
          </div>
        </Show>

        <div class="flex items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            aria-label={liked() ? t('uiUnlike', [props.track.title]) : t('uiLike', [props.track.title])}
            aria-pressed={liked()}
            data-liked={liked() ? 'true' : 'false'}
            onClick={handleLike}
            class={`heart-pop touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-floating)] ${
              liked()
                ? 'text-[var(--color-accent-warm)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <Show when={liked()} fallback={<HeartIcon class="h-4 w-4" />}>
              <HeartFilledIcon class="h-4 w-4" />
            </Show>
          </button>

          <span class="tabular-nums mx-1 hidden w-10 text-right text-xs text-[var(--color-text-muted)] sm:inline">
            {formatDuration(props.track.duration_sec)}
          </span>

          <button
            type="button"
            aria-label={t('uiAddToQueue2', [props.track.title])}
            title={t('uiAddToQueue')}
            onClick={handleQueue}
            class="touch-target pressable hidden h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)] sm:inline-flex"
          >
            <QueueIcon class="h-4 w-4" />
          </button>

          <Show when={props.onAddToPlaylist}>
            {(cb) => (
              <button
                type="button"
                aria-label={t('uiAddToPlaylist2', [props.track.title])}
                title={t('uiAddToPlaylist3')}
                onClick={(e) => {
                  e.stopPropagation();
                  cb()(props.track);
                }}
                class="touch-target pressable hidden h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)] sm:inline-flex"
              >
                <PlusIcon class="h-4 w-4" />
              </button>
            )}
          </Show>

          {props.extraActions}

          <button
            type="button"
            aria-label={t('uiMoreOptionsFor', [props.track.title])}
            title={t('uiMoreOptions')}
            onClick={handleMoreClick}
            class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
          >
            <MoreHorizontalIcon class="h-4 w-4" />
          </button>
        </div>
      </div>
    </li>
  );
}
