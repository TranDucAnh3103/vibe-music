import { For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { A } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { StateView } from '../../components/StateView';
import { SearchIcon } from '../../components/Icons';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { coverArtUrl, searchLibrary, type SearchResult } from './libraryApi';
import { TrackRow } from './TrackRow';

export function SearchPage() {
  const [query, setQuery] = createSignal('');
  const [result, setResult] = createSignal<SearchResult | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let formRef: HTMLFormElement | undefined;

  onMount(() => {
    document.title = 'Search | Vibe Music';
  });

  onCleanup(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
  });

  const runSearch = async (raw: string) => {
    const q = raw.trim();
    if (!q) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await searchLibrary(q, 24);
      setResult(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Search failed.' });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleInput = (val: string) => {
    setQuery(val);
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => void runSearch(val), 280);
  };

  const handleSubmit = (e: SubmitEvent) => {
    e.preventDefault();
    if (debounceTimer) clearTimeout(debounceTimer);
    void runSearch(query());
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    // IME-safe Enter submit (modern-web-guidance: ime-safe-enter-submit)
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      formRef?.requestSubmit();
    }
  };

  const playableTracks = (): PlayableTrack[] =>
    (result()?.tracks ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      album_id: t.album_id,
      cover_art_id: t.cover_art_id,
      duration_sec: t.duration_sec,
    }));

  const hasMatches = () => {
    const r = result();
    return !!r && (r.tracks.length > 0 || r.albums.length > 0 || r.artists.length > 0);
  };

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="flex flex-col gap-4">
        <h1
          id="main-heading"
          tabindex="-1"
          class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
        >
          Search
        </h1>

        <search>
          <form ref={formRef} onSubmit={handleSubmit} class="flex gap-2">
            <label for="library-search-input" class="visually-hidden">
              Search songs, albums, or artists
            </label>
            <input
              id="library-search-input"
              type="search"
              value={query()}
              onInput={(e) => handleInput(e.currentTarget.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search tracks, albums, or artists"
              class="form-input flex-1"
            />
            <Button type="submit" variant="primary" disabled={loading()}>
              <SearchIcon class="h-4 w-4" />
              <span>Search</span>
            </Button>
          </form>
        </search>
      </div>

      <Show when={loading()}>
        <StateView kind="loading" title="Searching" description="Querying your music library." />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title="Search failed"
            description={e().message}
            requestId={e().reqId}
            onRetry={() => void runSearch(query())}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && result() === null}>
        <StateView
          kind="empty"
          title="Search your collection"
          description="Type a song title, artist name, or album to find music."
        />
      </Show>

      <Show when={!loading() && !error() && result() !== null && !hasMatches()}>
        <StateView
          kind="empty"
          title="No matches found"
          description={`Nothing in your library matched "${query().trim()}".`}
        />
      </Show>

      <Show when={!loading() && !error() && hasMatches() && result()}>
        {(r) => (
          <div class="flex flex-col gap-8">
            <Show when={r().tracks.length > 0}>
              <section class="flex flex-col gap-2">
                <h2 class="text-lg font-semibold text-[var(--color-text)]">Tracks</h2>
                <ul class="flex flex-col divide-y divide-[var(--color-border)]/50">
                  <For each={playableTracks()}>
                    {(tr) => (
                      <TrackRow
                        track={tr}
                        showCover
                        queueContext={playableTracks()}
                        onAddToPlaylist={(t) => setPlaylistTarget(t)}
                      />
                    )}
                  </For>
                </ul>
              </section>
            </Show>

            <Show when={r().albums.length > 0}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold text-[var(--color-text)]">Albums</h2>
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <For each={r().albums}>
                    {(al) => (
                      <A
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        class="flex flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-[var(--color-surface-subtle)]"
                      >
                        <CoverArt
                          src={coverArtUrl(al.cover_art_id, 300)}
                          alt={`${al.name} cover`}
                          size={300}
                          class="w-full"
                        />
                        <div class="min-w-0">
                          <p class="truncate text-sm font-medium text-[var(--color-text)]">{al.name}</p>
                          <p class="truncate text-xs text-[var(--color-text-muted)]">{al.artist}</p>
                        </div>
                      </A>
                    )}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={r().artists.length > 0}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold text-[var(--color-text)]">Artists</h2>
                <ul class="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
                  <For each={r().artists}>
                    {(ar) => (
                      <li>
                        <A
                          href={`/artists/${encodeURIComponent(ar.id)}`}
                          class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--color-surface-subtle)]"
                        >
                          <CoverArt
                            src={coverArtUrl(ar.cover_art_id, 128)}
                            alt={ar.name}
                            size={44}
                            class="h-10 w-10 rounded-full"
                          />
                          <span class="truncate text-sm font-medium text-[var(--color-text)]">
                            {ar.name}
                          </span>
                        </A>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>
          </div>
        )}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
