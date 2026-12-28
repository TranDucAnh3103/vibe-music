import { For, Show, onMount } from 'solid-js';
import { formatDuration } from '../../lib/format';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { StateView } from '../../components/StateView';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
  XIcon,
} from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { usePlayer } from './playerContext';

export function QueuePage() {
  const player = usePlayer();

  onMount(() => {
    document.title = 'Queue | Vibe Music';
  });

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
          >
            Playback Queue
          </h1>
          <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
            {player.queue().length} {player.queue().length === 1 ? 'track' : 'tracks'} queued
          </p>
        </div>

        <Show when={player.queue().length > 0}>
          <Button variant="secondary" onClick={player.clearQueue}>
            <TrashIcon class="h-4 w-4" />
            <span>Clear queue</span>
          </Button>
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
        <ol class="flex flex-col divide-y divide-[var(--color-border)]/50">
          <For each={player.queue()}>
            {(tr, idx) => {
              const isCurrent = () => idx() === player.currentIndex();
              const isPlayingCurrent = () => isCurrent() && player.isPlaying();
              return (
                <li
                  class={`flex items-center gap-3 rounded-lg px-2 py-2 ${
                    isCurrent() ? 'bg-[var(--color-surface-subtle)]' : 'hover:bg-[var(--color-surface-subtle)]/60'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={isPlayingCurrent() ? `Pause ${tr.title}` : `Play ${tr.title}`}
                    onClick={() => (isCurrent() ? player.togglePlayPause() : player.playQueueAt(idx()))}
                    class={`touch-target inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--color-surface)] ${
                      isCurrent() ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    <Show when={isPlayingCurrent()} fallback={<PlayIcon class="h-4 w-4 translate-x-[1px]" />}>
                      <PauseIcon class="h-4 w-4" />
                    </Show>
                  </button>

                  <CoverArt
                    src={coverArtUrl(tr.cover_art_id, 128)}
                    alt={`${tr.album || tr.title} cover`}
                    size={44}
                    class="h-11 w-11"
                  />

                  <div class="min-w-0 flex-1">
                    <p
                      class={`truncate text-sm font-medium ${
                        isCurrent() ? 'text-[var(--color-accent)]' : 'text-[var(--color-text)]'
                      }`}
                    >
                      {tr.title}
                    </p>
                    <p class="truncate text-xs text-[var(--color-text-muted)]">
                      {tr.artist || 'Unknown artist'}
                    </p>
                  </div>

                  <span class="tabular-nums hidden text-xs text-[var(--color-text-muted)] sm:inline">
                    {formatDuration(tr.duration_sec)}
                  </span>

                  <div class="flex items-center">
                    <button
                      type="button"
                      disabled={idx() === 0}
                      aria-label={`Move ${tr.title} up`}
                      onClick={() => player.moveQueueItem(idx(), idx() - 1)}
                      class="touch-target inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] disabled:opacity-30"
                    >
                      <ChevronUpIcon class="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={idx() === player.queue().length - 1}
                      aria-label={`Move ${tr.title} down`}
                      onClick={() => player.moveQueueItem(idx(), idx() + 1)}
                      class="touch-target inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] disabled:opacity-30"
                    >
                      <ChevronDownIcon class="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${tr.title} from queue`}
                      onClick={() => player.removeFromQueue(idx())}
                      class="touch-target inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                    >
                      <XIcon class="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            }}
          </For>
        </ol>
      </Show>
    </div>
  );
}
