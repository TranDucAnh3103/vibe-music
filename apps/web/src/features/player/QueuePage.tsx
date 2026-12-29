import { t } from '../../lib/i18n';
import { createLongPress } from '../../lib/longPress';
import { createEffect, For, Show, createSignal, onCleanup } from 'solid-js';
import { formatDuration } from '../../lib/format';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { EqualizerBars } from '../../components/EqualizerBars';
import { StateView } from '../../components/StateView';
import {
  ArrowUpDownIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
  XIcon,
} from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { useTrackMenu, type CustomMenuAction } from '../library/TrackContextMenu';
import { usePlayer } from './playerContext';

export function QueuePage() {
  const player = usePlayer();
  const trackMenu = useTrackMenu();
  const [dragFromIdx, setDragFromIdx] = createSignal<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = createSignal<number | null>(null);
  const [reorderMode, setReorderMode] = createSignal(false);

  const queueItemActions = (index: number, title: string): CustomMenuAction[] => [
    ...(index > player.currentIndex() + 1
      ? [{
          id: 'move-up',
          label: t('uiMoveUp', [title]),
          icon: <ChevronUpIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
          onSelect: () => player.moveQueueItem(index, index - 1),
        }]
      : []),
    ...(index < player.queue().length - 1
      ? [{
          id: 'move-down',
          label: t('uiMoveDown', [title]),
          icon: <ChevronDownIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
          onSelect: () => player.moveQueueItem(index, index + 1),
        }]
      : []),
    {
      id: 'remove-queue',
      label: t('uiRemoveFromQueue'),
      danger: true,
      icon: <TrashIcon class="h-4 w-4 shrink-0" />,
      onSelect: () => player.removeFromQueue(index),
    },
  ];

  createEffect(() => { document.title = `${t('uiQueue')} | Vibe Music`; });

  const upNext = () =>
    player
      .queue()
      .map((track, index) => ({ track, index }))
      .filter((item) => item.index > player.currentIndex());

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            {t('uiQueue')}
          </h1>
          <p class="tabular-nums mt-0.5 text-sm text-[var(--color-text-muted)]">
            {player.queue().length} {player.queue().length === 1 ? t('uiTrack') : t('uiTracks2')} {t('uiQueued')}
          </p>
        </div>

        <Show when={player.queue().length > 0}>
          <div class="mobile-control-row flex items-center gap-2">
            <Button size="sm" aria-pressed={player.autoplay()} onClick={() => player.setAutoplay(!player.autoplay())}>
              {t('autoplay')}
            </Button>
            <button
              type="button"
              aria-pressed={reorderMode()}
              onClick={() => setReorderMode((prev) => !prev)}
              class={`pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold sm:hidden ${
                reorderMode()
                  ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                  : 'glass-pill text-[var(--color-text)]'
              }`}
            >
              <ArrowUpDownIcon class="h-3.5 w-3.5" />
              <span>{reorderMode() ? t('uiDone') : t('uiEditOrder')}</span>
            </button>
            <Button variant="secondary" size="sm" onClick={player.clearQueue}>
              <TrashIcon class="h-4 w-4" />
              <span>{t('uiClearQueue')}</span>
            </Button>
          </div>
        </Show>
      </div>

      <Show
        when={player.queue().length > 0}
        fallback={
          <StateView
            kind="empty"
            title={t('uiYourQueueIsEmpty')}
            description={t('uiPlayAnAlbumPlaylistOrTrackFrom')}
          />
        }
      >
        <Show when={player.currentTrack()}>
          {(cur) => {
            const curLp = createLongPress({
              onOpen: (pos) => trackMenu.openTrackMenu(cur(), pos, player.queue()),
            });
            onCleanup(() => curLp.dispose());
            return (
              <section class="flex flex-col gap-2.5">
                <h2 class="text-sm font-semibold text-[var(--color-text-muted)]">{t('uiNowPlaying2')}</h2>
                <div
                  class="glass-card long-press-target flex items-center gap-3.5 rounded-2xl p-3"
                  onContextMenu={curLp.onContextMenu}
                  onPointerDown={curLp.onPointerDown}
                  onPointerMove={curLp.onPointerMove}
                  onPointerUp={curLp.onPointerUp}
                  onPointerCancel={curLp.onPointerCancel}
                >
                  <button
                    type="button"
                    aria-label={player.isPlaying() ? t('uiPause', [cur().title]) : t('uiPlay', [cur().title])}
                    onClick={player.togglePlayPause}
                    class="touch-target pressable inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)]"
                  >
                    <Show
                      when={player.isPlaying()}
                      fallback={<PlayIcon class="h-4 w-4 translate-x-[1px]" />}
                    >
                      <PauseIcon class="h-4 w-4" />
                    </Show>
                  </button>
                  <CoverArt
                    src={coverArtUrl(cur().cover_art_id, 128)}
                    alt={t('uiCover', [cur().album || cur().title])}
                    size={56}
                    class="h-14 w-14 rounded-xl"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-semibold text-[var(--color-accent)]">
                      {cur().title}
                    </p>
                    <p class="truncate text-xs text-[var(--color-text-muted)]">
                      {cur().artist || t('uiUnknownArtist')}
                    </p>
                  </div>
                  <EqualizerBars playing={player.isPlaying()} class="text-[var(--color-accent)]" />
                  <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                    {formatDuration(cur().duration_sec)}
                  </span>
                  <button
                    type="button"
                    aria-label={t('uiMoreOptionsFor', [cur().title])}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      trackMenu.openTrackMenu(cur(), { x: rect.left - 190, y: rect.bottom + 6 }, player.queue());
                    }}
                    class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                  >
                    <MoreHorizontalIcon class="h-4 w-4" />
                  </button>
                </div>
              </section>
            );
          }}
        </Show>

        <section class="flex flex-col gap-2.5">
          <h2 class="text-sm font-semibold text-[var(--color-text-muted)]">{t('uiNextUp')}</h2>
          <Show
            when={upNext().length > 0}
            fallback={
              <p class="rounded-2xl bg-[var(--color-glass-subtle)]/40 px-4 py-3 text-sm text-[var(--color-text-muted)]">
                {t('uiEndOfQueueReachedAddMoreTracks')}
              </p>
            }
          >
            <ol class="flex flex-col gap-0.5 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
              <For each={upNext()}>
                {(item) => {
                  const lp = createLongPress({
                    onOpen: (pos) =>
                      trackMenu.openTrackMenu(
                        item.track,
                        pos,
                        player.queue(),
                        queueItemActions(item.index, item.track.title),
                      ),
                  });
                  onCleanup(() => lp.dispose());
                  return (
                    <li
                      draggable={true}
                      onContextMenu={lp.onContextMenu}
                      onPointerDown={lp.onPointerDown}
                      onPointerMove={lp.onPointerMove}
                      onPointerUp={lp.onPointerUp}
                      onPointerCancel={lp.onPointerCancel}
                      onDragEnd={() => {
                        setDragFromIdx(null);
                        setDragOverIdx(null);
                      }}
                      onDragStart={(e) => {
                        setDragFromIdx(item.index);
                        if (e.dataTransfer) {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(item.index));
                        }
                      }}
                      onDragOver={(e) => {
                        if (dragFromIdx() === null) return;
                        e.preventDefault();
                        setDragOverIdx(item.index);
                      }}
                      onDragLeave={() => {
                        if (dragOverIdx() === item.index) setDragOverIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = dragFromIdx();
                        setDragFromIdx(null);
                        setDragOverIdx(null);
                        if (from !== null && from !== item.index) {
                          player.moveQueueItem(from, item.index);
                        }
                      }}
                      class={`long-press-target flex items-center gap-2.5 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--color-glass-subtle)] ${
                        dragOverIdx() === item.index && dragFromIdx() !== item.index
                          ? 'drag-over-row'
                          : ''
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        title={t('uiDragToReorder')}
                        class="hidden cursor-grab text-[var(--color-text-muted)]/60 hover:text-[var(--color-text)] sm:inline-flex"
                      >
                        <GripVerticalIcon class="h-3.5 w-3.5" />
                      </span>

                      <button
                        type="button"
                        aria-label={t('uiPlay', [item.track.title])}
                        onClick={() => {
                          if (lp.consumeLongPressClick()) return;
                          player.playQueueAt(item.index);
                        }}
                        class="touch-target pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                      >
                        <PlayIcon class="h-4 w-4 translate-x-[1px]" />
                      </button>

                      <CoverArt
                        src={coverArtUrl(item.track.cover_art_id, 128)}
                        alt={t('uiCover', [item.track.album || item.track.title])}
                        size={48}
                        class="h-12 w-12 rounded-xl"
                      />

                      <div class="min-w-0 flex-1">
                        <p class="truncate text-sm font-medium text-[var(--color-text)]">
                          {item.track.title}
                        </p>
                        <p class="truncate text-xs text-[var(--color-text-muted)]">
                          {item.track.artist || t('uiUnknownArtist')}
                        </p>
                      </div>

                      <span class="tabular-nums hidden text-xs text-[var(--color-text-muted)] sm:inline">
                        {formatDuration(item.track.duration_sec)}
                      </span>

                      <div class={`items-center ${reorderMode() ? 'flex' : 'hidden sm:flex'}`}>
                        <button
                          type="button"
                          disabled={item.index <= player.currentIndex() + 1}
                          aria-label={t('uiMoveUp', [item.track.title])}
                          onClick={() => player.moveQueueItem(item.index, item.index - 1)}
                          class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] disabled:opacity-30"
                        >
                          <ChevronUpIcon class="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={item.index >= player.queue().length - 1}
                          aria-label={t('uiMoveDown', [item.track.title])}
                          onClick={() => player.moveQueueItem(item.index, item.index + 1)}
                          class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] disabled:opacity-30"
                        >
                          <ChevronDownIcon class="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('uiRemoveFromQueue2', [item.track.title])}
                          onClick={() => player.removeFromQueue(item.index)}
                          class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                        >
                          <XIcon class="h-4 w-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        aria-label={t('uiMoreOptionsFor', [item.track.title])}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          trackMenu.openTrackMenu(
                            item.track,
                            { x: rect.left - 190, y: rect.bottom + 6 },
                            player.queue(),
                            queueItemActions(item.index, item.track.title),
                          );
                        }}
                        class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                      >
                        <MoreHorizontalIcon class="h-4 w-4" />
                      </button>
                    </li>
                  );
                }}
              </For>
            </ol>
          </Show>
        </section>
      </Show>
    </div>
  );
}
