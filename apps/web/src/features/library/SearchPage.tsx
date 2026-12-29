import { t, translateText, t as translate } from '../../lib/i18n';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from 'solid-js';
import { A, useBeforeLeave, useNavigate, useSearchParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { HorizontalShelf } from '../../components/HorizontalShelf';
import { VirtualCollection } from '../../components/VirtualCollection';
import { SkeletonSearchResults } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { DiscIcon, EditIcon, PlayIcon, SearchIcon, TrashIcon, UserIcon, XIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import {
  coverArtUrl,
  fetchAlbumDetail,
  fetchAlbums,
  fetchArtists,
  isSyntheticSingleAlbum,
  searchLibrary,
  type Album,
  type Artist,
  type SearchResult,
  type SearchKind,
} from './libraryApi';
import { MediaCard } from './MediaCard';
import { useMusicData } from './musicDataContext';
import { useTrackMenu, type CustomMenuAction } from './TrackContextMenu';
import { TrackRow } from './TrackRow';

const RECENT_SEARCHES_PREFIX = 'vibe-recent-searches:';
const PAGE_SIZE = 24;
const filters = [
  { key: 'all', label: 'All' },
  { key: 'tracks', label: 'Tracks' },
  { key: 'albums', label: 'Albums' },
  { key: 'artists', label: 'Artists' },
] as const;

type Filter = SearchKind | 'all';
type SearchSnapshot = {
  key: string;
  result: SearchResult;
  offsets: Record<SearchKind, number>;
  scroll: number;
};
let previousSearch: SearchSnapshot | undefined;

function appendUnique<T extends { id: string }>(previous: T[], incoming: T[]): T[] {
  const ids = new Set(previous.map((item) => item.id));
  return [...previous, ...incoming.filter(({ id }) => {
    if (ids.has(id)) return false;
    ids.add(id);
    return true;
  })];
}

export function SearchPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const player = usePlayer();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const isAdmin = () => auth.user()?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams<{ q?: string; type?: string }>();
  const urlQuery = () => typeof searchParams.q === 'string' ? searchParams.q.trim() : '';
  const filter = (): Filter => filters.find(({ key }) => key === searchParams.type)?.key ?? 'all';
  const [query, setQuery] = createSignal(urlQuery());
  const [result, setResult] = createSignal<SearchResult | null>(null);
  const [browseAlbums, setBrowseAlbums] = createSignal<Album[]>([]);
  const [browseArtists, setBrowseArtists] = createSignal<Artist[]>([]);
  const [recentQueries, setRecentQueries] = createSignal<string[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let formRef: HTMLFormElement | undefined;
  let pageRef!: HTMLDivElement;
  let request: AbortController | undefined;
  let offsets: Record<SearchKind, number> = { tracks: 0, albums: 0, artists: 0 };
  let scrollFrame = 0;
  let lastSearched = '';
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [moreError, setMoreError] = createSignal('');
  const scrollSurface = () => {
    const main = pageRef?.closest('main');
    return main && /auto|scroll/.test(getComputedStyle(main).overflowY) ? main : window;
  };
  const scrollTo = (top: number) => scrollSurface().scrollTo({ top, behavior: 'instant' });
  const snapshotKey = () => JSON.stringify([auth.user()?.id, urlQuery(), filter()]);

  useBeforeLeave((event) => {
    const leavingPage = typeof event.to === 'number' || new URL(event.to, window.location.href).pathname !== '/search';
    const current = result();
    if (!leavingPage || !current || lastSearched !== urlQuery() || !urlQuery()) return;
    const surface = scrollSurface();
    previousSearch = {
      key: snapshotKey(),
      result: current,
      offsets,
      scroll: surface instanceof HTMLElement ? surface.scrollTop : window.scrollY,
    };
  });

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

  createEffect(() => { document.title = `${t('uiSearch')} | Vibe Music`; });

  const reloadBrowse = () => {
    void Promise.allSettled([fetchAlbums('random', 8, 0), fetchArtists()]).then(
      ([alRes, arRes]) => {
        if (alRes.status === 'fulfilled') setBrowseAlbums(alRes.value);
        if (arRes.status === 'fulfilled') setBrowseArtists(arRes.value);
      },
    );
  };

  let lastLibVer = musicData.libraryVersion();
  createEffect(() => {
    const ver = musicData.libraryVersion();
    if (ver === lastLibVer) return;
    lastLibVer = ver;
    untrack(() => {
      reloadBrowse();
      if (lastSearched) void runSearch(lastSearched);
    });
  });

  const albumMenuActions = (al: Album): CustomMenuAction[] => {
    const actions: CustomMenuAction[] = [
      {
        id: 'open',
        label: t('crudOpen'),
        icon: <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(`/albums/${encodeURIComponent(al.id)}`),
      },
      {
        id: 'play',
        label: t('uiPlayNow'),
        icon: <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
        onSelect: () => void playAlbumDirect(al.id),
      },
    ];
    if (isAdmin()) {
      actions.push(
        {
          id: 'edit-album',
          label: t('crudEditAlbum'),
          dividerBefore: true,
          icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
          onSelect: () => trackMenu.openEditAlbum(al),
        },
        {
          id: 'delete-album',
          label: t('crudDeleteAlbum'),
          danger: true,
          icon: <TrashIcon class="h-4 w-4 shrink-0" />,
          onSelect: () => trackMenu.openDeleteAlbum(al),
        },
      );
    }
    return actions;
  };

  const artistMenuActions = (ar: Artist): CustomMenuAction[] => {
    const actions: CustomMenuAction[] = [
      {
        id: 'open',
        label: t('crudOpen'),
        icon: <UserIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(`/artists/${encodeURIComponent(ar.id)}`),
      },
    ];
    if (isAdmin()) {
      actions.push(
        {
          id: 'edit-artist',
          label: t('crudEditArtist'),
          dividerBefore: true,
          icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
          onSelect: () => trackMenu.openEditArtist(ar),
        },
        {
          id: 'delete-artist',
          label: t('crudDeleteArtist'),
          danger: true,
          icon: <TrashIcon class="h-4 w-4 shrink-0" />,
          onSelect: () => trackMenu.openDeleteArtist(ar),
        },
      );
    }
    return actions;
  };

  onMount(() => {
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
    reloadBrowse();
  });

  onCleanup(() => {
    clearTimeout(debounceTimer);
    request?.abort();
    cancelAnimationFrame(scrollFrame);
  });

  const runSearch = async (q: string) => {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    lastSearched = q;
    setResult(null);
    setError(null);
    setMoreError('');
    setLoadingMore(false);
    setLoading(!!q);
    if (!q) return;

    try {
      const matches = await searchLibrary(q, PAGE_SIZE, { signal: controller.signal });
      if (controller.signal.aborted) return;
      offsets = { tracks: matches.tracks.length, albums: matches.albums.length, artists: matches.artists.length };
      setResult(matches);
      recordSearch(q);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof ApiError
        ? { message: err.message, reqId: err.requestId }
        : { message: 'Search failed.' });
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const loadMore = async () => {
    const group = filter();
    const current = result();
    const controller = request;
    if (group === 'all' || !current?.has_more?.[group] || !controller || loadingMore()) return;

    setLoadingMore(true);
    setMoreError('');
    try {
      const page = await searchLibrary(lastSearched, PAGE_SIZE, {
        kind: group, offset: offsets[group], signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      offsets = { ...offsets, [group]: offsets[group] + page[group].length };
      setResult((previous) => previous && ({
        tracks: group === 'tracks' ? appendUnique(previous.tracks, page.tracks) : previous.tracks,
        albums: group === 'albums' ? appendUnique(previous.albums, page.albums) : previous.albums,
        artists: group === 'artists' ? appendUnique(previous.artists, page.artists) : previous.artists,
        has_more: { ...previous.has_more, [group]: page[group].length > 0 && !!page.has_more?.[group] },
      }));
    } catch (err) {
      if (!controller.signal.aborted) setMoreError(err instanceof Error ? err.message : 'Could not load more results.');
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  };

  createEffect(() => {
    const q = urlQuery();
    untrack(() => {
      setQuery(q);
      if (previousSearch?.key === snapshotKey() && q !== lastSearched) {
        const snapshot = previousSearch;
        previousSearch = undefined;
        request?.abort();
        request = new AbortController();
        lastSearched = q;
        offsets = snapshot.offsets;
        setResult(snapshot.result);
        setLoading(false);
        scrollFrame = requestAnimationFrame(() => {
          scrollFrame = requestAnimationFrame(() => scrollTo(snapshot.scroll));
        });
      } else if (q !== lastSearched) {
        void runSearch(q);
      }
    });
  });

  const applyQuery = (value: string) => {
    clearTimeout(debounceTimer);
    const q = value.trim();
    if (q !== urlQuery()) {
      setSearchParams({ q: q || undefined }, { replace: true, scroll: false });
      scrollTo(0);
    } else if (error()) {
      void runSearch(q);
    }
  };

  const handleInput = (val: string, composing: boolean) => {
    setQuery(val);
    clearTimeout(debounceTimer);
    if (!composing) debounceTimer = setTimeout(() => applyQuery(val), 280);
  };

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    applyQuery(query());
  };

  const selectFilter = (next: Filter) => {
    setMoreError('');
    setSearchParams({ type: next === 'all' ? undefined : next }, { replace: true, scroll: false });
    scrollTo(0);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      formRef?.requestSubmit();
    }
  };

  const visibleResult = createMemo<SearchResult | null>(() => {
    const r = result();
    if (!r) return null;
    return {
      ...r,
      tracks: r.tracks.filter((t) => !musicData.isTrackDeleted(t.id, t.album_id)),
      albums: r.albums.filter((al) => !isSyntheticSingleAlbum(al) && !musicData.isAlbumDeleted(al.id) && (!al.artist_id || !musicData.isArtistDeleted(al.artist_id))),
      artists: r.artists.filter((ar) => !musicData.isArtistDeleted(ar.id)),
    };
  });
  const visibleBrowseAlbums = () =>
    browseAlbums().filter((al) => !isSyntheticSingleAlbum(al) && !musicData.isAlbumDeleted(al.id) && (!al.artist_id || !musicData.isArtistDeleted(al.artist_id)));
  const visibleBrowseArtists = () =>
    browseArtists().filter((ar) => !musicData.isArtistDeleted(ar.id));

  const playableTracks = createMemo<PlayableTrack[]>(() =>
    (visibleResult()?.tracks ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      album_id: t.album_id,
      cover_art_id: t.cover_art_id,
      duration_sec: t.duration_sec,
    })),
  );

  const hasMatches = () => {
    const r = visibleResult();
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
    const r = visibleResult();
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
        subtitle: t('albumCount', [ar.album_count]),
        coverArtId: ar.cover_art_id,
        href: `/artists/${encodeURIComponent(ar.id)}`,
        isArtist: true,
        onPlay: undefined,
      };
    }
    return null;
  };

  return (
    <div ref={pageRef} class="motion-stage-in flex flex-col gap-6">
      <div class="flex flex-col gap-4">
        <h1
          id="main-heading"
          tabindex="-1"
          class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
        >
          {t('uiSearch')}
        </h1>

        <search>
          <form ref={formRef} onSubmit={handleSubmit} class="flex min-w-0 flex-nowrap items-stretch gap-2.5">
            <label for="library-search-input" class="visually-hidden">
              {translate('uiSearchSongsAlbumsOrArtists')}
            </label>
            <input
              id="library-search-input"
              type="search"
              value={query()}
              onInput={(e) => handleInput(e.currentTarget.value, e.isComposing)}
              onCompositionEnd={(e) => handleInput(e.currentTarget.value, false)}
              onKeyDown={handleKeyDown}
              placeholder={t('uiSearchTracksAlbumsOrArtists')}
              class="form-input min-w-0 flex-1 rounded-full !px-4 sm:!px-5"
            />
            <Button type="submit" variant="primary" class="min-w-11 shrink-0 !px-3 sm:!px-5">
              <SearchIcon class="h-4 w-4" />
              <span class="sr-only sm:not-sr-only">{t('uiSearch')}</span>
            </Button>
          </form>
        </search>
        <Show when={urlQuery()}>
          <div class="mobile-control-row flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain pb-1" role="group" aria-label={t('uiFilterSearchResults')}>
            <For each={filters}>
              {({ key, label }) => (
                <Button size="sm" class="shrink-0 whitespace-nowrap max-md:w-[4.75rem] max-md:px-2" variant={filter() === key ? 'primary' : 'secondary'}
                  aria-pressed={filter() === key} onClick={() => selectFilter(key)}>
                  {translateText(label)}
                </Button>
              )}
            </For>
          </div>
        </Show>
      </div>

      <Show when={loading()}>
        <SkeletonSearchResults label={t('uiSearching')} />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title={t('uiSearchFailed')}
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
              title={t('uiSearchYourCollection')}
              description={t('uiTypeASongTitleArtistNameOrAlbumToFindMusic')}
            />
          }
        >
          <div class="flex flex-col gap-7">
            <Show when={recentQueries().length > 0}>
              <section class="flex flex-col gap-2.5">
                <div class="flex items-center justify-between gap-2">
                  <h2 class="text-sm font-semibold text-[var(--color-text-muted)]">{t('uiRecentSearches')}</h2>
                  <button
                    type="button"
                    onClick={() => persistRecent([])}
                    class="cursor-pointer text-xs font-medium text-[var(--color-accent)] hover:underline"
                  >
                    {translate('uiClear')}
                  </button>
                </div>
                <div class="mobile-control-row flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain pb-1">
                  <For each={recentQueries()}>
                    {(term) => (
                      <div class="glass-pill inline-flex min-h-10 max-w-[82%] shrink-0 items-center gap-1 rounded-full py-1 pr-1.5 pl-3">
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(term);
                            applyQuery(term);
                          }}
                          class="min-w-0 cursor-pointer truncate whitespace-nowrap text-xs font-medium text-[var(--color-text)]"
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          aria-label={translate('uiRemoveRecentSearch', [term])}
                          onClick={() => persistRecent(recentQueries().filter((q) => q !== term))}
                          class="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)]"
                        >
                          <XIcon class="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={visibleBrowseArtists().length > 0}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                  {t('browseArtists')}
                </h2>
                <div class="mobile-control-row flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain pb-1">
                  <For each={visibleBrowseArtists()}>
                    {(ar) => (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(ar.name);
                          applyQuery(ar.name);
                        }}
                        class="glass-pill pressable inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full py-1.5 pr-4 pl-1.5 text-xs font-semibold whitespace-nowrap text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                      >
                        <CoverArt
                          src={coverArtUrl(ar.cover_art_id, 96)}
                          alt={ar.name}
                          size={32}
                          class="h-8 w-8 rounded-full"
                        />
                        <span>{ar.name}</span>
                      </button>
                    )}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={visibleBrowseAlbums().length > 0}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                  {translate('uiExploreAlbums')}
                </h2>
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <For each={visibleBrowseAlbums()}>
                    {(al) => (
                      <MediaCard
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        title={al.name}
                        subtitle={al.artist}
                        coverArtId={al.cover_art_id}
                        variant="album"
                        isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                        onPlay={() => void playAlbumDirect(al.id)}
                        menuActions={() => albumMenuActions(al)}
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
          title={t('uiNoMatchesFound')}
          description={translate('uiNothingInYourLibraryMatched', [query().trim()])}
        />
      </Show>

      {/* Spotify Top Result + Tracks Split Layout */}
      <Show when={!loading() && !error() && hasMatches() && visibleResult()}>
        {(r) => (
          <div class="flex flex-col gap-7">
            <Show when={filter() === 'all'}>
              <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]">
                <Show when={topResult()}>
                  {(top) => (
                    <section class="flex flex-col gap-3">
                      <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
                        {t('uiTopResult')}
                      </h2>
                      <div class="glass-card pressable-card group relative flex flex-1 flex-col justify-between gap-4 rounded-2xl p-5">
                        <A href={top().href} class="flex flex-col gap-4">
                          <CoverArt
                            src={coverArtUrl(top().coverArtId, 300)}
                            alt={top().title}
                            size={128}
                            zoomOnHover
                            class={`h-28 w-28 shadow-[var(--color-shadow-sm)] ${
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
                              aria-label={translate('uiPlay', [top().title])}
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
                      {t('uiTracks')}
                    </h2>
                    <Show when={r().tracks.length > 6 || r().has_more?.tracks}>
                      <div><Button size="sm" onClick={() => selectFilter('tracks')}>{t('uiViewAllTracks')}</Button></div>
                    </Show>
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
                <HorizontalShelf title={t('uiAlbums')}>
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
                        menuActions={() => albumMenuActions(al)}
                        class="w-[172px] shrink-0 sm:w-[192px]"
                      />
                    )}
                  </For>
                </HorizontalShelf>
              </Show>

              <Show when={r().artists.length > 0}>
                <HorizontalShelf title={t('uiArtists')}>
                  <For each={r().artists}>
                    {(ar) => (
                      <MediaCard
                        href={`/artists/${encodeURIComponent(ar.id)}`}
                        title={ar.name}
                        subtitle={`${ar.album_count} ${ar.album_count === 1 ? 'album' : 'albums'}`}
                        coverArtId={ar.cover_art_id}
                        variant="artist"
                        menuActions={() => artistMenuActions(ar)}
                        class="w-[164px] shrink-0 sm:w-[180px]"
                      />
                    )}
                  </For>
                </HorizontalShelf>
              </Show>
            </Show>

            <Show when={filter() !== 'all'}>
              <Show when={filter() === 'tracks' && playableTracks().length > 0}>
                <VirtualCollection items={playableTracks()} as="ul" class="flex flex-col gap-0.5 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
                  {(track, index) => <TrackRow track={track} index={index()} showCover showAlbumCol
                    queueContext={playableTracks()} onAddToPlaylist={setPlaylistTarget} />}
                </VirtualCollection>
              </Show>
              <Show when={filter() === 'albums' && r().albums.length > 0}>
                <VirtualCollection items={r().albums} grid class="grid gap-4">
                  {(album) => <MediaCard href={`/albums/${encodeURIComponent(album.id)}`} title={album.name}
                    subtitle={album.artist} coverArtId={album.cover_art_id} variant="album"
                    isPlaying={player.currentTrack()?.album_id === album.id && player.isPlaying()}
                    onPlay={() => void playAlbumDirect(album.id)}
                    menuActions={() => albumMenuActions(album)} />}
                </VirtualCollection>
              </Show>
              <Show when={filter() === 'artists' && r().artists.length > 0}>
                <VirtualCollection items={r().artists} grid class="grid gap-4">
                  {(artist) => <MediaCard href={`/artists/${encodeURIComponent(artist.id)}`} title={artist.name}
                    subtitle={`${artist.album_count} albums`} coverArtId={artist.cover_art_id} variant="artist"
                    menuActions={() => artistMenuActions(artist)} />}
                </VirtualCollection>
              </Show>
              <Show when={filter() !== 'all' && !r()[filter() as SearchKind].length}>
                <StateView kind="empty" title={t('uiNoResultsInThisGroup')} description={t('uiChooseAnotherFilterOrSearchForSomethingElse')} />
              </Show>
              <Show when={moreError()}><p role="alert" class="text-sm text-[var(--color-status-error-fg)]">{moreError()}</p></Show>
              <Show when={filter() !== 'all' && r().has_more?.[filter() as SearchKind]}>
                <div><Button disabled={loadingMore()} onClick={() => void loadMore()}>
                  {loadingMore() ? translate('uiLoading') : moreError() ? translate('uiRetryLoadingResults') : translate('uiLoadMoreResults')}
                </Button></div>
              </Show>
            </Show>
          </div>
        )}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
