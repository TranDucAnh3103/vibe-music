import { For, Show, createSignal, onMount } from 'solid-js';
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
  PauseIcon,
  PlayIcon,
  TrashIcon,
  XIcon,
} from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { usePlayer } from './playerContext';

export function QueuePage() {
  const player = usePlayer();
  const [dragFromIdx, setDragFromIdx] = createSignal<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = createSignal<number | null>(null);
  const [reorderMode, setReorderMode] = createSignal(false);

  onMount(() => {
    document.title = 'Queue | Vibe Music';
  });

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
            Queue
          </h1>
          <p class="tabular-nums mt-0.5 text-sm text-[var(--color-text-muted)]">
            {player.queue().length} {player.queue().length === 1 ? 'track' : 'tracks'} queued
          </p>
        </div>

        <Show when={player.queue().length > 0}>
          <div class="flex items-center gap-2">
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
              <span>{reorderMode() ? 'Done' : 'Edit order'}</span>
            </button>
            <Button variant="secondary" size="sm" onClick={player.clearQueue}>
              <TrashIcon class="h-4 w-4" />
              <span>Clear queue</span>
            </Button>
          </div>
        </Show>
      </div>

      <Show
        when={player.queue().length > 0}
        fallback={
          <StateView
            kind="empty"
            title="Your queue is empty"
            description="Play an album, playlist, or track from Library to start listening."
          />
        }
      >
        <Show when={player.currentTrack()}>
          {(cur) => (
            <section class="flex flex-col gap-2.5">
              <h2 class="text-sm font-semibold text-[var(--color-text-muted)]">Now playing</h2>
              <div class="glass-card flex items-center gap-3.5 rounded-2xl p-3">
                <button
                  type="button"
                  aria-label={player.isPlaying() ? `Pause ${cur().title}` : `Play ${cur().title}`}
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
                  alt={`${cur().album || cur().title} cover`}
                  size={48}
                  class="h-12 w-12 rounded-xl"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold text-[var(--color-accent)]">
                    {cur().title}
                  </p>
                  <p class="truncate text-xs text-[var(--color-text-muted)]">
                    {cur().artist || 'Unknown artist'}
                  </p>
                </div>
                <EqualizerBars playing={player.isPlaying()} class="text-[var(--color-accent)]" />
                <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                  {formatDuration(cur().duration_sec)}
                </span>
              </div>
            </section>
          )}
        </Show>

        <section class="flex flex-col gap-2.5">
          <h2 class="text-sm font-semibold text-[var(--color-text-muted)]">Next up</h2>
          <Show
            when={upNext().length > 0}
            fallback={
              <p class="rounded-2xl bg-[var(--color-glass-subtle)]/40 px-4 py-3 text-sm text-[var(--color-text-muted)]">
                End of queue reached. Add more tracks or enable repeat.
              </p>
            }
          >
            <ol class="flex flex-col gap-0.5 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
              <For each={upNext()}>
                {(item) => (
                  <li
                    draggable={true}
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
                    class={`flex items-center gap-2.5 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--color-glass-subtle)] ${
                      dragOverIdx() === item.index && dragFromIdx() !== item.index
                        ? 'drag-over-row'
                        : ''
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      title="Drag to reorder"
                      class="hidden cursor-grab text-[var(--color-text-muted)]/60 hover:text-[var(--color-text)] sm:inline-flex"
                    >
                      <GripVerticalIcon class="h-3.5 w-3.5" />
                    </span>

                    <button
                      type="button"
                      aria-label={`Play ${item.track.title}`}
                      onClick={() => player.playQueueAt(item.index)}
                      class="touch-target pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                    >
                      <PlayIcon class="h-4 w-4 translate-x-[1px]" />
                    </button>

                    <CoverArt
                      src={coverArtUrl(item.track.cover_art_id, 128)}
                      alt={`${item.track.album || item.track.title} cover`}
                      size={40}
                      class="h-10 w-10 rounded-lg"
                    />

                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-medium text-[var(--color-text)]">
                        {item.track.title}
                      </p>
                      <p class="truncate text-xs text-[var(--color-text-muted)]">
                        {item.track.artist || 'Unknown artist'}
                      </p>
                    </div>

                    <span class="tabular-nums hidden text-xs text-[var(--color-text-muted)] sm:inline">
                      {formatDuration(item.track.duration_sec)}
                    </span>

                    <div class={`items-center ${reorderMode() ? 'flex' : 'hidden sm:flex'}`}>
                      <button
                        type="button"
                        disabled={item.index <= player.currentIndex() + 1}
                        aria-label={`Move ${item.track.title} up`}
                        onClick={() => player.moveQueueItem(item.index, item.index - 1)}
                        class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] disabled:opacity-30"
                      >
                        <ChevronUpIcon class="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={item.index >= player.queue().length - 1}
                        aria-label={`Move ${item.track.title} down`}
                        onClick={() => player.moveQueueItem(item.index, item.index + 1)}
                        class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] disabled:opacity-30"
                      >
                        <ChevronDownIcon class="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${item.track.title} from queue`}
                        onClick={() => player.removeFromQueue(item.index)}
                        class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                      >
                        <XIcon class="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                )}
              </For>
            </ol>
          </Show>
        </section>
      </Show>
    </div>
  );
}
