import { For, Show, createEffect, createSignal } from 'solid-js';
import { A } from '@solidjs/router';
import { EQ_PRESETS, EQ_PRESET_LABELS } from '../../lib/audioEq';
import { formatDuration } from '../../lib/format';
import { AudioVisualizer } from '../../components/AudioVisualizer';
import { CoverArt } from '../../components/CoverArt';
import { EqualizerBars } from '../../components/EqualizerBars';
import {
  HeartFilledIcon,
  HeartIcon,
  HistoryIcon,
  PlusIcon,
  QueueIcon,
  SlidersIcon,
  TimerIcon,
  TrashIcon,
  XIcon,
} from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { fetchHistory, type HistoryEntry } from '../playlists/playlistsApi';
import { usePlayer } from './playerContext';
import type { CrossfadeSeconds, PlayableTrack, SleepTimerMode } from './playerTypes';

const SPEED_STEPS = [0.75, 1, 1.25, 1.5, 2] as const;
const SLEEP_STEPS: readonly SleepTimerMode[] = ['off', 'track', 15, 30, 60];
const CROSSFADE_STEPS: readonly CrossfadeSeconds[] = [0, 2, 4, 6];

/**
 * Spotify-style 3-tab right Liquid Glass sidebar ("Now Playing" | "Queue" | "Recent")
 * for xl+ viewports. Zero nested backdrop-filter per ADR-0002.
 */
export function NowPlayingSidebar() {
  const player = usePlayer();
  const musicData = useMusicData();
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  const [history, setHistory] = createSignal<HistoryEntry[]>([]);
  const [loadingHist, setLoadingHist] = createSignal(false);

  createEffect(() => {
    if (player.rightSidebarTab() === 'recent' && player.nowPlayingOpen()) {
      setLoadingHist(true);
      void fetchHistory(15)
        .then((items) => setHistory(items))
        .catch(() => {})
        .finally(() => setLoadingHist(false));
    }
  });

  const upcoming = () => {
    const q = player.queue();
    const start = player.currentIndex() + 1;
    if (start <= 0 || start >= q.length) return [];
    return q.slice(start, start + 6).map((track, offset) => ({
      track,
      queueIndex: start + offset,
    }));
  };

  const recentTracks = (): PlayableTrack[] =>
    history().map((h) => ({
      id: h.track_id,
      title: h.title || h.track_id,
      artist: h.artist,
      album: h.album,
      album_id: h.album_id,
      cover_art_id: h.cover_art_id,
      duration_sec: h.duration_sec,
    }));

  const cycleSleep = () => {
    const cur = player.sleepTimerMode();
    const idx = SLEEP_STEPS.indexOf(cur);
    const next = SLEEP_STEPS[(idx + 1) % SLEEP_STEPS.length] ?? 'off';
    player.setSleepTimer(next);
  };

  const cycleSpeed = () => {
    const cur = player.playbackRate();
    const idx = SPEED_STEPS.findIndex((s) => Math.abs(s - cur) < 0.01);
    player.setPlaybackRate(SPEED_STEPS[(idx + 1) % SPEED_STEPS.length] ?? 1);
  };

  const cycleEq = () => {
    const cur = player.eqPreset();
    const idx = EQ_PRESETS.indexOf(cur);
    player.setEqPreset(EQ_PRESETS[(idx + 1) % EQ_PRESETS.length] ?? 'flat');
  };

  const cycleCrossfade = () => {
    const cur = player.crossfadeSec();
    const idx = CROSSFADE_STEPS.indexOf(cur);
    player.setCrossfadeSec(CROSSFADE_STEPS[(idx + 1) % CROSSFADE_STEPS.length] ?? 0);
  };

  const sleepText = () => {
    const m = player.sleepTimerMode();
    if (m === 'off') return 'Timer';
    if (m === 'track') return 'Track';
    const rem = player.sleepTimerRemainingSec();
    return rem !== null ? formatDuration(rem) : `${m}m`;
  };

  return (
    <Show when={player.nowPlayingOpen() && player.currentTrack()}>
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
            aria-label="Now playing details"
            class="glass-pane motion-panel-in hidden h-full w-[308px] shrink-0 flex-col overflow-hidden rounded-2xl xl:flex"
          >
            {/* Tabbed Header */}
            <div class="flex items-center justify-between gap-2 border-b border-[var(--color-glass-border)]/55 px-3 py-2.5">
              <div class="glass-pill flex items-center gap-0.5 rounded-full p-0.5">
                <For
                  each={[
                    { id: 'now', label: 'Now' },
                    { id: 'queue', label: 'Queue' },
                    { id: 'recent', label: 'Recent' },
                  ] as const}
                >
                  {(t) => (
                    <button
                      type="button"
                      aria-pressed={player.rightSidebarTab() === t.id}
                      onClick={() => player.setRightSidebarTab(t.id)}
                      class={`pressable cursor-pointer rounded-full px-2.5 py-1 text-xs font-semibold ${
                        player.rightSidebarTab() === t.id
                          ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                          : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      {t.label}
                    </button>
                  )}
                </For>
              </div>

              <button
                type="button"
                aria-label="Hide now playing panel"
                onClick={() => player.setNowPlayingOpen(false)}
                class="pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
              >
                <XIcon class="h-4 w-4" />
              </button>
            </div>

            {/* NOW PLAYING TAB */}
            <Show when={player.rightSidebarTab() === 'now'}>
              <div class="app-shell-scroll flex flex-1 flex-col gap-4 p-4">
                <CoverArt
                  src={coverArtUrl(track().cover_art_id, 512)}
                  alt={`${track().album || track().title} cover`}
                  size={320}
                  priority="high"
                  class="w-full rounded-2xl shadow-[var(--color-shadow-sm)]"
                />

                <AudioVisualizer playing={player.isPlaying()} bars={20} class="h-5" />

                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <Show
                      when={track().album_id}
                      fallback={
                        <p class="truncate text-lg font-bold tracking-tight text-[var(--color-text)]">
                          {track().title}
                        </p>
                      }
                    >
                      {(alId) => (
                        <A
                          href={`/albums/${encodeURIComponent(alId())}`}
                          class="block truncate text-lg font-bold tracking-tight text-[var(--color-text)] hover:underline"
                        >
                          {track().title}
                        </A>
                      )}
                    </Show>
                    <p class="truncate text-sm text-[var(--color-text-muted)]">
                      {track().artist || 'Unknown artist'}
                    </p>
                    <Show when={track().album}>
                      <p class="truncate text-xs text-[var(--color-text-muted)]/85">
                        {track().album}
                      </p>
                    </Show>
                  </div>

                  <button
                    type="button"
                    aria-label={liked() ? 'Remove from favorites' : 'Add to favorites'}
                    aria-pressed={liked()}
                    data-liked={liked() ? 'true' : 'false'}
                    onClick={toggleLike}
                    class={`heart-pop pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--color-glass-subtle)] ${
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

                {/* Audio Power Controls strip */}
                <div class="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    aria-label="Cycle sleep timer"
                    onClick={cycleSleep}
                    class={`tabular-nums pressable flex cursor-pointer items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-semibold ${
                      player.sleepTimerMode() !== 'off'
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <TimerIcon class="h-3.5 w-3.5 shrink-0" />
                    <span class="truncate">{sleepText()}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Cycle playback speed"
                    onClick={cycleSpeed}
                    class={`tabular-nums pressable flex cursor-pointer items-center justify-center rounded-xl py-2 text-[11px] font-semibold ${
                      player.playbackRate() !== 1
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {player.playbackRate()}&times;
                  </button>
                  <button
                    type="button"
                    aria-label="Cycle equalizer preset"
                    onClick={cycleEq}
                    class={`pressable flex cursor-pointer items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-semibold ${
                      player.eqPreset() !== 'flat'
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <SlidersIcon class="h-3.5 w-3.5 shrink-0" />
                    <span class="truncate">{EQ_PRESET_LABELS[player.eqPreset()]}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Cycle crossfade duration"
                    onClick={cycleCrossfade}
                    class={`tabular-nums pressable flex cursor-pointer items-center justify-center rounded-xl py-2 text-[11px] font-semibold ${
                      player.crossfadeSec() > 0
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {player.crossfadeSec() > 0 ? `${player.crossfadeSec()}s` : 'Fade'}
                  </button>
                </div>

                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPlaylistTarget(track())}
                    class="glass-pill pressable inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                  >
                    <PlusIcon class="h-3.5 w-3.5" />
                    <span>Add to playlist</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => player.setRightSidebarTab('queue')}
                    class="glass-pill pressable inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                  >
                    <QueueIcon class="h-3.5 w-3.5" />
                    <span>Queue</span>
                  </button>
                </div>

                <section class="flex flex-col gap-2 border-t border-[var(--color-glass-border)]/55 pt-3.5">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="text-xs font-semibold text-[var(--color-text)]">Next in queue</h3>
                    <button
                      type="button"
                      onClick={() => player.setRightSidebarTab('queue')}
                      class="cursor-pointer text-xs font-medium text-[var(--color-accent)] hover:underline"
                    >
                      View all
                    </button>
                  </div>

                  <Show
                    when={upcoming().length > 0}
                    fallback={
                      <p class="rounded-xl bg-[var(--color-glass-subtle)]/65 px-3 py-2.5 text-xs text-[var(--color-text-muted)]">
                        No upcoming tracks queued.
                      </p>
                    }
                  >
                    <ul class="flex flex-col gap-1">
                      <For each={upcoming()}>
                        {(item) => (
                          <li>
                            <button
                              type="button"
                              onClick={() => player.playQueueAt(item.queueIndex)}
                              class="pressable flex w-full cursor-pointer items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-[var(--color-glass-subtle)]"
                            >
                              <CoverArt
                                src={coverArtUrl(item.track.cover_art_id, 128)}
                                alt={item.track.album || item.track.title}
                                size={36}
                                class="h-9 w-9 rounded-lg"
                              />
                              <div class="min-w-0 flex-1">
                                <p class="truncate text-xs font-semibold text-[var(--color-text)]">
                                  {item.track.title}
                                </p>
                                <p class="truncate text-[11px] text-[var(--color-text-muted)]">
                                  {item.track.artist || 'Unknown artist'}
                                </p>
                              </div>
                              <span class="tabular-nums text-[11px] text-[var(--color-text-muted)]">
                                {formatDuration(item.track.duration_sec)}
                              </span>
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </section>
              </div>
            </Show>

            {/* QUEUE TAB */}
            <Show when={player.rightSidebarTab() === 'queue'}>
              <div class="app-shell-scroll flex flex-1 flex-col gap-3 p-3">
                <div class="flex items-center justify-between px-1">
                  <span class="tabular-nums text-xs font-medium text-[var(--color-text-muted)]">
                    {player.queue().length} tracks
                  </span>
                  <button
                    type="button"
                    onClick={player.clearQueue}
                    class="pressable inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium text-[var(--color-status-error-fg)] hover:bg-[var(--color-status-error-bg)]"
                  >
                    <TrashIcon class="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                </div>

                <ul class="flex flex-col gap-0.5">
                  <For each={player.queue()}>
                    {(item, idx) => {
                      const isCur = () => idx() === player.currentIndex();
                      return (
                        <li
                          class={`group flex items-center gap-2 rounded-xl p-1.5 ${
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
                              src={coverArtUrl(item.cover_art_id, 128)}
                              alt={item.title}
                              size={36}
                              class="h-9 w-9 rounded-lg"
                            />
                            <div class="min-w-0 flex-1">
                              <p
                                class={`truncate text-xs font-semibold ${
                                  isCur() ? 'text-[var(--color-accent)]' : 'text-[var(--color-text)]'
                                }`}
                              >
                                {item.title}
                              </p>
                              <p class="truncate text-[11px] text-[var(--color-text-muted)]">
                                {item.artist || 'Unknown artist'}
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
                            aria-label={`Remove ${item.title} from queue`}
                            onClick={() => player.removeFromQueue(idx())}
                            class="hover-reveal inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                          >
                            <XIcon class="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    }}
                  </For>
                </ul>
              </div>
            </Show>

            {/* RECENT TAB */}
            <Show when={player.rightSidebarTab() === 'recent'}>
              <div class="app-shell-scroll flex flex-1 flex-col gap-2 p-3">
                <div class="flex items-center gap-1.5 px-1 text-xs font-medium text-[var(--color-text-muted)]">
                  <HistoryIcon class="h-3.5 w-3.5" />
                  <span>Recently played</span>
                </div>

                <Show
                  when={!loadingHist() && recentTracks().length > 0}
                  fallback={
                    <p class="rounded-xl bg-[var(--color-glass-subtle)]/65 px-3 py-3 text-xs text-[var(--color-text-muted)]">
                      {loadingHist() ? 'Loading history…' : 'No recent tracks yet.'}
                    </p>
                  }
                >
                  <ul class="flex flex-col gap-0.5">
                    <For each={recentTracks()}>
                      {(tr) => (
                        <li>
                          <button
                            type="button"
                            onClick={() => player.playTrack(tr, recentTracks())}
                            class="pressable flex w-full cursor-pointer items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-[var(--color-glass-subtle)]"
                          >
                            <CoverArt
                              src={coverArtUrl(tr.cover_art_id, 128)}
                              alt={tr.title}
                              size={36}
                              class="h-9 w-9 rounded-lg"
                            />
                            <div class="min-w-0 flex-1">
                              <p class="truncate text-xs font-semibold text-[var(--color-text)]">
                                {tr.title}
                              </p>
                              <p class="truncate text-[11px] text-[var(--color-text-muted)]">
                                {tr.artist || 'Unknown artist'}
                              </p>
                            </div>
                            <span class="tabular-nums text-[11px] text-[var(--color-text-muted)]">
                              {formatDuration(tr.duration_sec)}
                            </span>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </Show>

            <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
          </aside>
        );
      }}
    </Show>
  );
}
