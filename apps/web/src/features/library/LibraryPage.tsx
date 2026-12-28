import { For, Show, createEffect, createSignal, onMount } from 'solid-js';
import { A } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { CoverArt } from '../../components/CoverArt';
import { StateView } from '../../components/StateView';
import { DiscIcon, UserIcon } from '../../components/Icons';
import {
  coverArtUrl,
  fetchAlbums,
  fetchArtists,
  type Album,
  type AlbumSortType,
  type Artist,
} from './libraryApi';

const sortOptions: readonly { value: AlbumSortType; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'recent', label: 'Recently played' },
  { value: 'alphabeticalByName', label: 'A–Z' },
  { value: 'alphabeticalByArtist', label: 'By Artist' },
  { value: 'frequent', label: 'Frequent' },
  { value: 'random', label: 'Random' },
];

export function LibraryPage() {
  const [tab, setTab] = createSignal<'albums' | 'artists'>('albums');
  const [sort, setSort] = createSignal<AlbumSortType>('newest');
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [artists, setArtists] = createSignal<Artist[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined; unavailable?: boolean } | null>(null);

  onMount(() => {
    document.title = 'Library | Vibe Music';
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab() === 'albums') {
        const list = await fetchAlbums(sort(), 48, 0);
        setAlbums(list);
      } else {
        const list = await fetchArtists();
        setArtists(list);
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

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <h1
          id="main-heading"
          tabindex="-1"
          class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
        >
          Library
        </h1>

        <div class="flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-1">
          <button
            type="button"
            aria-pressed={tab() === 'albums'}
            onClick={() => setTab('albums')}
            class={`touch-target inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors ${
              tab() === 'albums'
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <DiscIcon class="h-4 w-4" />
            <span>Albums</span>
          </button>
          <button
            type="button"
            aria-pressed={tab() === 'artists'}
            onClick={() => setTab('artists')}
            class={`touch-target inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors ${
              tab() === 'artists'
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <UserIcon class="h-4 w-4" />
            <span>Artists</span>
          </button>
        </div>
      </div>

      <Show when={tab() === 'albums'}>
        <div class="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
          <For each={sortOptions}>
            {(opt) => (
              <button
                type="button"
                aria-pressed={sort() === opt.value}
                onClick={() => setSort(opt.value)}
                class={`touch-target shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  sort() === opt.value
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                    : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                {opt.label}
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show when={loading()}>
        <StateView kind="loading" title="Loading library" description="Fetching media catalog from your server." />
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
          <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            <For each={albums()}>
              {(al) => (
                <A
                  href={`/albums/${encodeURIComponent(al.id)}`}
                  class="group flex flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-[var(--color-surface-subtle)]"
                >
                  <CoverArt
                    src={coverArtUrl(al.cover_art_id, 300)}
                    alt={`${al.name} cover`}
                    size={300}
                    class="w-full"
                  />
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium text-[var(--color-text)]">{al.name}</p>
                    <p class="truncate text-xs text-[var(--color-text-muted)]">
                      {al.artist || 'Unknown artist'}
                      <Show when={al.year}>
                        <span> &middot; {al.year}</span>
                      </Show>
                    </p>
                  </div>
                </A>
              )}
            </For>
          </div>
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
          <ul class="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
            <For each={artists()}>
              {(ar) => (
                <li>
                  <A
                    href={`/artists/${encodeURIComponent(ar.id)}`}
                    class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--color-surface-subtle)]"
                  >
                    <CoverArt
                      src={coverArtUrl(ar.cover_art_id, 128)}
                      alt={ar.name}
                      size={48}
                      class="h-11 w-11 rounded-full"
                    />
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-medium text-[var(--color-text)]">{ar.name}</p>
                      <p class="tabular-nums text-xs text-[var(--color-text-muted)]">
                        {ar.album_count} {ar.album_count === 1 ? 'album' : 'albums'}
                      </p>
                    </div>
                  </A>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  );
}
