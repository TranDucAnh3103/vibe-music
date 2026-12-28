import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { ClockIcon, HeartFilledIcon, PlayIcon, SearchIcon, ShuffleIcon } from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { useMusicData } from '../library/musicDataContext';
import { TrackRow } from '../library/TrackRow';
import { AddToPlaylistDialog } from './AddToPlaylistDialog';

type FavSort = 'recent' | 'title' | 'artist' | 'duration';

export function FavoritesPage() {
  const player = usePlayer();
  const musicData = useMusicData();
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  const [filterText, setFilterText] = createSignal('');
  const [sortBy, setSortBy] = createSignal<FavSort>('recent');

  onMount(() => {
    document.title = 'Favorites | Vibe Music';
    void musicData.refreshFavorites();
  });

  const playableTracks = createMemo<PlayableTrack[]>(() => {
    const q = filterText().trim().toLowerCase();
    const list = musicData
      .favorites()
      .map((f) => ({
        id: f.track_id,
        title: f.title || f.track_id,
        artist: f.artist,
        album: f.album,
        album_id: f.album_id,
        cover_art_id: f.cover_art_id,
        duration_sec: f.duration_sec,
      }))
      .filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q),
      );

    switch (sortBy()) {
      case 'title':
        return [...list].sort((a, b) => a.title.localeCompare(b.title));
      case 'artist':
        return [...list].sort((a, b) => a.artist.localeCompare(b.artist));
      case 'duration':
        return [...list].sort((a, b) => a.duration_sec - b.duration_sec);
      default:
        return list;
    }
  });

  const handlePlayAll = () => {
    const list = playableTracks();
    const first = list[0];
    if (first) player.playTrack(first, list);
  };

  const handleShuffle = () => {
    const list = [...playableTracks()];
    if (list.length === 0) return;
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = list[i]!;
      list[i] = list[j]!;
      list[j] = tmp;
    }
    player.playTrack(list[0]!, list);
  };

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <section class="hero-wash glass-card flex flex-col gap-5 rounded-3xl p-6 sm:flex-row sm:items-end sm:p-7">
        <span class="inline-flex h-36 w-36 shrink-0 items-center justify-center rounded-2xl bg-[var(--color-accent-warm)]/18 text-[var(--color-accent-warm)] shadow-[var(--color-shadow-lg)] sm:h-44 sm:w-44">
          <HeartFilledIcon class="h-16 w-16" />
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
          <p class="text-xs font-medium text-[var(--color-text-muted)]">Collection</p>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-3xl font-bold tracking-tight text-[var(--color-text)] sm:text-5xl"
          >
            Favorites
          </h1>
          <p class="tabular-nums mt-1 text-sm text-[var(--color-text-muted)]">
            {musicData.favorites().length} saved{' '}
            {musicData.favorites().length === 1 ? 'track' : 'tracks'}
          </p>
        </div>
      </section>

      <Show when={musicData.favorites().length > 0}>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <button
              type="button"
              aria-label="Play all"
              onClick={handlePlayAll}
              class="touch-target pressable inline-flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_8px_20px_oklch(20%_0.06_200/0.28)] hover:opacity-92"
            >
              <PlayIcon class="h-6 w-6 translate-x-[1px]" />
            </button>
            <Button variant="secondary" onClick={handleShuffle}>
              <ShuffleIcon class="h-4 w-4" />
              <span>Shuffle</span>
            </Button>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="relative">
              <SearchIcon class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <input
                type="search"
                aria-label="Filter favorite tracks"
                value={filterText()}
                onInput={(e) => setFilterText(e.currentTarget.value)}
                placeholder="Filter tracks…"
                class="glass-pill h-9 w-44 rounded-full pr-3 pl-8 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] sm:w-52"
              />
            </div>

            <select
              aria-label="Sort favorites"
              value={sortBy()}
              onChange={(e) => setSortBy(e.currentTarget.value as FavSort)}
              class="glass-pill h-9 cursor-pointer rounded-full px-3 text-xs font-medium text-[var(--color-text)]"
            >
              <option value="recent">Recently saved</option>
              <option value="title">Title (A–Z)</option>
              <option value="artist">Artist (A–Z)</option>
              <option value="duration">Duration</option>
            </select>
          </div>
        </div>
      </Show>

      <Show
        when={musicData.favorites().length > 0}
        fallback={
          <StateView
            kind="empty"
            title="No favorites yet"
            description="Tap the heart icon on any track to save it here."
          />
        }
      >
        <Show
          when={playableTracks().length > 0}
          fallback={
            <StateView
              kind="empty"
              title="No matching favorites"
              description={`No favorite tracks matched "${filterText().trim()}".`}
            />
          }
        >
          <div class="rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2 sm:p-3">
            <div
              aria-hidden="true"
              class="hidden grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.2fr)_auto] items-center gap-3 border-b border-[var(--color-glass-border)]/60 px-2 pb-2 text-xs font-medium text-[var(--color-text-muted)] md:grid"
            >
              <span class="text-center">#</span>
              <span>Title</span>
              <span>Album</span>
              <span class="flex w-44 items-center justify-end pr-16">
                <ClockIcon class="h-3.5 w-3.5" />
              </span>
            </div>

            <ol class="mt-1 flex flex-col gap-0.5">
              <For each={playableTracks()}>
                {(tr, idx) => (
                  <TrackRow
                    track={tr}
                    index={idx()}
                    showCover
                    showAlbumCol
                    queueContext={playableTracks()}
                    onAddToPlaylist={(t) => setPlaylistTarget(t)}
                  />
                )}
              </For>
            </ol>
          </div>
        </Show>
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
