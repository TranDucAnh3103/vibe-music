import { For, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { A, useSearchParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { HorizontalShelf } from '../../components/HorizontalShelf';
import { StateView } from '../../components/StateView';
import { PlayIcon, SearchIcon, XIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import {
  coverArtUrl,
  fetchAlbumDetail,
  fetchAlbums,
  fetchArtists,
  searchLibrary,
  type Album,
  type Artist,
  type SearchResult,
} from './libraryApi';
import { MediaCard } from './MediaCard';
import { TrackRow } from './TrackRow';

const RECENT_SEARCHES_PREFIX = 'vibe-recent-searches:';

export function SearchPage() {
  const auth = useAuth();
  const player = usePlayer();
  const [searchParams, setSearchParams] = useSearchParams<{ q?: string }>();
  const [query, setQuery] = createSignal(searchParams.q ?? '');
  const [result, setResult] = createSignal<SearchResult | null>(null);
  const [browseAlbums, setBrowseAlbums] = createSignal<Album[]>([]);
  const [browseArtists, setBrowseArtists] = createSignal<Artist[]>([]);
  const [recentQueries, setRecentQueries] = createSignal<string[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let formRef: HTMLFormElement | undefined;
  let lastSearched = '';

  const recentKey = () => {
    const uid = auth.user()?.id;
    return uid ? `${RECENT_SEARCHES_PREFIX}${uid}` : '';
  };

  const persistRecent = (next: string[]) => {
    setRecentQueries(next);
    const k = recentKey();
    if (!k || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(k, JSON.stringify(next));
    } catch {
      // Ignore storage limits.
    }
  };

  const recordSearch = (term: string) => {
    const cleaned = term.trim();
    if (cleaned.length < 2) return;
    const deduped = [cleaned, ...recentQueries().filter((q) => q.toLowerCase() !== cleaned.toLowerCase())].slice(0, 6);
    persistRecent(deduped);
  };

  onMount(() => {
    document.title = 'Search | Vibe Music';
    const k = recentKey();
    if (k && typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setRecentQueries(parsed.filter((s): s is string => typeof s === 'string').slice(0, 6));
        }
      } catch {
        // Ignore corrupt JSON.
      }
    }
    void Promise.allSettled([fetchAlbums('random', 8, 0), fetchArtists()]).then(
      ([alRes, arRes]) => {
        if (alRes.status === 'fulfilled') setBrowseAlbums(alRes.value);
        if (arRes.status === 'fulfilled') setBrowseArtists(arRes.value);
      },
    );
  });

  onCleanup(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
  });

  const runSearch = async (raw: string) => {
    const q = raw.trim();
    lastSearched = q;
    if (!q) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setResult(await searchLibrary(q, 24));
      recordSearch(q);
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

  createEffect(() => {
    const paramQ = (searchParams.q ?? '').trim();
    if (paramQ && paramQ !== lastSearched) {
      setQuery(paramQ);
      void runSearch(paramQ);
    }
  });

  const handleInput = (val: string) => {
    setQuery(val);
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => void runSearch(val), 280);
  };

  const handleSubmit = (e: SubmitEvent) => {
    e.preventDefault();
    if (debounceTimer) clearTimeout(debounceTimer);
    const trimmed = query().trim();
    setSearchParams({ q: trimmed || undefined }, { replace: true });
    void runSearch(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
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

  const playAlbumDirect = async (albumId: string) => {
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

  const topResult = () => {
    const r = result();
    if (!r) return null;
    if (r.tracks[0]) {
      const t = r.tracks[0];
      return {
        type: 'Track',
        title: t.title,
        subtitle: t.artist || t.album,
        coverArtId: t.cover_art_id,
        href: t.album_id ? `/albums/${encodeURIComponent(t.album_id)}` : '/search',
        isArtist: false,
        onPlay: () => {
          const list = playableTracks();
          if (list[0]) player.playTrack(list[0], list);
        },
      };
    }
    if (r.albums[0]) {
      const al = r.albums[0];
      return {
        type: 'Album',
        title: al.name,
        subtitle: al.artist,
        coverArtId: al.cover_art_id,
        href: `/albums/${encodeURIComponent(al.id)}`,
        isArtist: false,
        onPlay: () => void playAlbumDirect(al.id),
      };
    }
    if (r.artists[0]) {
      const ar = r.artists[0];
      return {
        type: 'Artist',
        title: ar.name,
        subtitle: `${ar.album_count} albums`,
        coverArtId: ar.cover_art_id,
        href: `/artists/${encodeURIComponent(ar.id)}`,
        isArtist: true,
        onPlay: undefined,
      };
    }
    return null;
  };

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <div class="flex flex-col gap-4">
        <h1
          id="main-heading"
          tabindex="-1"
          class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
        >
          Search
        </h1>

        <search>
          <form ref={formRef} onSubmit={handleSubmit} class="flex flex-wrap gap-2.5 sm:flex-nowrap">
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
              class="form-input flex-1 rounded-full !px-5"
            />
            <Button type="submit" variant="primary" disabled={loading()} class="px-5">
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

      {/* Rich Spotify Browse state when no query entered */}
      <Show when={!loading() && !error() && result() === null}>
        <Show
          when={browseAlbums().length > 0 || browseArtists().length > 0}
          fallback={
            <StateView
              kind="empty"
              title="Search your collection"
              description="Type a song title, artist name, or album to find music."
            />
          }
        >
          <div class="flex flex-col gap-7">
            <Show when={recentQueries().length > 0}>
              <section class="flex flex-col gap-2.5">
                <div class="flex items-center justify-between gap-2">
                  <h2 class="text-sm font-semibold text-[var(--color-text-muted)]">Recent Searches</h2>
                  <button
                    type="button"
                    onClick={() => persistRecent([])}
                    class="cursor-pointer text-xs font-medium text-[var(--color-accent)] hover:underline"
                  >
                    Clear
                  </button>
                </div>
                <div class="flex flex-wrap gap-2">
                  <For each={recentQueries()}>
                    {(term) => (
                      <div class="glass-pill inline-flex items-center gap-1 rounded-full py-1 pr-1.5 pl-3">
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(term);
                            setSearchParams({ q: term }, { replace: true });
                            void runSearch(term);
                          }}
                          class="cursor-pointer text-xs font-medium text-[var(--color-text)]"
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove recent search ${term}`}
                          onClick={() => persistRecent(recentQueries().filter((q) => q !== term))}
                          class="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)]"
                        >
                          <XIcon class="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={browseArtists().length > 0}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                  Browse Artists
                </h2>
                <div class="flex flex-wrap gap-2">
                  <For each={browseArtists()}>
                    {(ar) => (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(ar.name);
                          setSearchParams({ q: ar.name }, { replace: true });
                          void runSearch(ar.name);
                        }}
                        class="glass-pill pressable cursor-pointer rounded-full px-4 py-2 text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                      >
                        {ar.name}
                      </button>
                    )}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={browseAlbums().length > 0}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                  Explore Albums
                </h2>
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <For each={browseAlbums()}>
                    {(al) => (
                      <MediaCard
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        title={al.name}
                        subtitle={al.artist}
                        coverArtId={al.cover_art_id}
                        variant="album"
                        isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                        onPlay={() => void playAlbumDirect(al.id)}
                      />
                    )}
                  </For>
                </div>
              </section>
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={!loading() && !error() && result() !== null && !hasMatches()}>
        <StateView
          kind="empty"
          title="No matches found"
          description={`Nothing in your library matched "${query().trim()}".`}
        />
      </Show>

      {/* Spotify Top Result + Tracks Split Layout */}
      <Show when={!loading() && !error() && hasMatches() && result()}>
        {(r) => (
          <div class="flex flex-col gap-7">
            <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]">
              <Show when={topResult()}>
                {(top) => (
                  <section class="flex flex-col gap-3">
                    <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                      Top result
                    </h2>
                    <div class="glass-card pressable-card group relative flex flex-1 flex-col justify-between gap-4 rounded-2xl p-5">
                      <A href={top().href} class="flex flex-col gap-4">
                        <CoverArt
                          src={coverArtUrl(top().coverArtId, 300)}
                          alt={top().title}
                          size={128}
                          zoomOnHover
                          class={`h-24 w-24 shadow-[var(--color-shadow-sm)] ${
                            top().isArtist ? 'rounded-full' : 'rounded-xl'
                          }`}
                        />
                        <div class="min-w-0">
                          <p class="truncate text-2xl font-bold tracking-tight text-[var(--color-text)]">
                            {top().title}
                          </p>
                          <p class="mt-1 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
                            <span class="glass-pill rounded-full px-2.5 py-0.5 text-xs font-medium text-[var(--color-text)]">
                              {top().type}
                            </span>
                            <span class="truncate">{top().subtitle}</span>
                          </p>
                        </div>
                      </A>

                      <Show when={top().onPlay}>
                        {(playFn) => (
                          <button
                            type="button"
                            aria-label={`Play ${top().title}`}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              playFn()();
                            }}
                            class="fab-reveal pressable absolute right-5 bottom-5 inline-flex h-12 w-12 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-lg"
                          >
                            <PlayIcon class="h-5 w-5 translate-x-[1px]" />
                          </button>
                        )}
                      </Show>
                    </div>
                  </section>
                )}
              </Show>

              <Show when={r().tracks.length > 0}>
                <section class="flex flex-col gap-3">
                  <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                    Tracks
                  </h2>
                  <ul class="rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
                    <For each={playableTracks().slice(0, 6)}>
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
            </div>

            <Show when={r().albums.length > 0}>
              <HorizontalShelf title="Albums">
                <For each={r().albums}>
                  {(al) => (
                    <MediaCard
                      href={`/albums/${encodeURIComponent(al.id)}`}
                      title={al.name}
                      subtitle={al.artist}
                      coverArtId={al.cover_art_id}
                      variant="album"
                      isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                      onPlay={() => void playAlbumDirect(al.id)}
                      class="w-[172px] shrink-0 sm:w-[192px]"
                    />
                  )}
                </For>
              </HorizontalShelf>
            </Show>

            <Show when={r().artists.length > 0}>
              <HorizontalShelf title="Artists">
                <For each={r().artists}>
                  {(ar) => (
                    <MediaCard
                      href={`/artists/${encodeURIComponent(ar.id)}`}
                      title={ar.name}
                      subtitle={`${ar.album_count} ${ar.album_count === 1 ? 'album' : 'albums'}`}
                      coverArtId={ar.cover_art_id}
                      variant="artist"
                      class="w-[164px] shrink-0 sm:w-[180px]"
                    />
                  )}
                </For>
              </HorizontalShelf>
            </Show>
          </div>
        )}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
