import { For, Show, createEffect, createSignal, onMount } from 'solid-js';
import { A, useSearchParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { CoverArt } from '../../components/CoverArt';
import { StateView } from '../../components/StateView';
import { DiscIcon, GridIcon, ListIcon, UserIcon } from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import {
  coverArtUrl,
  fetchAlbumDetail,
  fetchAlbums,
  fetchArtists,
  type Album,
  type AlbumSortType,
  type Artist,
} from './libraryApi';
import { MediaCard } from './MediaCard';

const sortOptions: readonly { value: AlbumSortType; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'recent', label: 'Recently played' },
  { value: 'alphabeticalByName', label: 'A-Z' },
  { value: 'alphabeticalByArtist', label: 'By Artist' },
  { value: 'frequent', label: 'Frequent' },
  { value: 'random', label: 'Random' },
];

export function LibraryPage() {
  const player = usePlayer();
  const [searchParams, setSearchParams] = useSearchParams<{ tab?: string }>();
  const [tab, setTab] = createSignal<'albums' | 'artists'>(
    searchParams.tab === 'artists' ? 'artists' : 'albums',
  );
  const [view, setView] = createSignal<'grid' | 'list'>('grid');
  const [sort, setSort] = createSignal<AlbumSortType>('newest');
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [artists, setArtists] = createSignal<Artist[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{
    message: string;
    reqId?: string | undefined;
    unavailable?: boolean;
  } | null>(null);

  onMount(() => {
    document.title = 'Library | Vibe Music';
  });

  const switchTab = (next: 'albums' | 'artists') => {
    setTab(next);
    setSearchParams({ tab: next === 'artists' ? 'artists' : undefined }, { replace: true });
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab() === 'albums') {
        setAlbums(await fetchAlbums(sort(), 48, 0));
      } else {
        setArtists(await fetchArtists());
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError({
          message: err.message,
          reqId: err.requestId,
          unavailable: err.status === 503,
        });
      } else {
        setError({ message: 'Failed to load music library.' });
      }
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    void tab();
    void sort();
    void load();
  });

  const playAlbumDirect = async (albumId: string) => {
    if (player.currentTrack()?.album_id === albumId) {
      player.togglePlayPause();
      return;
    }
    const detail = await fetchAlbumDetail(albumId);
    const list: PlayableTrack[] = detail.tracks.map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist || detail.artist,
      album: t.album || detail.name,
      album_id: t.album_id || detail.id,
      cover_art_id: t.cover_art_id || detail.cover_art_id,
      duration_sec: t.duration_sec,
    }));
    if (list[0]) player.playTrack(list[0], list);
  };

  return (
    <div class="motion-stage-in flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            Library
          </h1>
          <p class="mt-0.5 text-sm text-[var(--color-text-muted)]">
            Browse your indexed albums and artists.
          </p>
        </div>

        <div class="flex items-center gap-2">
          <div class="glass-pill flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              aria-pressed={tab() === 'albums'}
              onClick={() => switchTab('albums')}
              class={`pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${
                tab() === 'albums'
                  ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              <DiscIcon class="h-3.5 w-3.5" />
              <span>Albums</span>
            </button>
            <button
              type="button"
              aria-pressed={tab() === 'artists'}
              onClick={() => switchTab('artists')}
              class={`pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${
                tab() === 'artists'
                  ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              <UserIcon class="h-3.5 w-3.5" />
              <span>Artists</span>
            </button>
          </div>

          <div class="glass-pill hidden items-center gap-0.5 rounded-full p-1 sm:flex">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={view() === 'grid'}
              onClick={() => setView('grid')}
              class={`pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full ${
                view() === 'grid'
                  ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              <GridIcon class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={view() === 'list'}
              onClick={() => setView('list')}
              class={`pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full ${
                view() === 'list'
                  ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              <ListIcon class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <Show when={tab() === 'albums'}>
        <div class="no-scrollbar scroll-fade-x flex items-center gap-2 overflow-x-auto pr-4 pb-0.5 sm:pr-0">
          <For each={sortOptions}>
            {(opt) => (
              <button
                type="button"
                aria-pressed={sort() === opt.value}
                onClick={() => setSort(opt.value)}
                class={`pressable h-9 shrink-0 cursor-pointer rounded-full px-4 text-xs font-semibold ${
                  sort() === opt.value
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                    : 'glass-pill text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]'
                }`}
              >
                {opt.label}
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show when={loading()}>
        <StateView
          kind="loading"
          title="Loading library"
          description="Fetching media catalog from your server."
        />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind={e().unavailable ? 'empty' : 'error'}
            title={e().unavailable ? 'Media server not connected' : 'Could not load library'}
            description={
              e().unavailable
                ? 'Configure Gonic connection details on the backend and run a library scan from Settings.'
                : e().message
            }
            requestId={e().reqId}
            onRetry={() => void load()}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && tab() === 'albums'}>
        <Show
          when={albums().length > 0}
          fallback={
            <StateView
              kind="empty"
              title="No albums found"
              description="Add music files to your library folder and trigger a library scan in Settings."
            />
          }
        >
          <Show
            when={view() === 'grid'}
            fallback={
              <ul class="divide-y divide-[var(--color-glass-border)]/50 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
                <For each={albums()}>
                  {(al) => (
                    <li>
                      <A
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        class="pressable flex items-center gap-3.5 rounded-xl px-3 py-2.5 hover:bg-[var(--color-glass-subtle)]"
                      >
                        <CoverArt
                          src={coverArtUrl(al.cover_art_id, 128)}
                          alt={`${al.name} cover`}
                          size={48}
                          class="h-12 w-12 rounded-lg"
                        />
                        <div class="min-w-0 flex-1">
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                            {al.name}
                          </p>
                          <p class="truncate text-xs text-[var(--color-text-muted)]">
                            {al.artist || 'Unknown artist'}
                            <Show when={al.year}>
                              <span> &middot; {al.year}</span>
                            </Show>
                          </p>
                        </div>
                        <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                          {al.song_count} tracks
                        </span>
                      </A>
                    </li>
                  )}
                </For>
              </ul>
            }
          >
            <div class="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
              <For each={albums()}>
                {(al) => (
                  <MediaCard
                    href={`/albums/${encodeURIComponent(al.id)}`}
                    title={al.name}
                    subtitle={
                      al.year
                        ? `${al.artist || 'Unknown artist'} · ${al.year}`
                        : al.artist || 'Unknown artist'
                    }
                    coverArtId={al.cover_art_id}
                    variant="album"
                    isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                    onPlay={() => void playAlbumDirect(al.id)}
                  />
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Show>

      <Show when={!loading() && !error() && tab() === 'artists'}>
        <Show
          when={artists().length > 0}
          fallback={
            <StateView
              kind="empty"
              title="No artists found"
              description="Run a library scan in Settings once audio files are available."
            />
          }
        >
          <Show
            when={view() === 'grid'}
            fallback={
              <ul class="divide-y divide-[var(--color-glass-border)]/50 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
                <For each={artists()}>
                  {(ar) => (
                    <li>
                      <A
                        href={`/artists/${encodeURIComponent(ar.id)}`}
                        class="pressable flex items-center gap-3.5 rounded-xl px-3 py-2.5 hover:bg-[var(--color-glass-subtle)]"
                      >
                        <CoverArt
                          src={coverArtUrl(ar.cover_art_id, 128)}
                          alt={ar.name}
                          size={48}
                          class="h-12 w-12 rounded-full"
                        />
                        <div class="min-w-0 flex-1">
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                            {ar.name}
                          </p>
                          <p class="tabular-nums text-xs text-[var(--color-text-muted)]">
                            {ar.album_count} {ar.album_count === 1 ? 'album' : 'albums'}
                          </p>
                        </div>
                      </A>
                    </li>
                  )}
                </For>
              </ul>
            }
          >
            <div class="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
              <For each={artists()}>
                {(ar) => (
                  <MediaCard
                    href={`/artists/${encodeURIComponent(ar.id)}`}
                    title={ar.name}
                    subtitle={`${ar.album_count} ${ar.album_count === 1 ? 'album' : 'albums'}`}
                    coverArtId={ar.cover_art_id}
                    variant="artist"
                  />
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
