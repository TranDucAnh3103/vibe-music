import { t, translateText, t as translate } from '../../lib/i18n';
import { ScrollSentinel } from '../../components/ScrollSentinel';
import { VirtualCollection } from '../../components/VirtualCollection';
import { For, Show, createEffect, createResource, createSignal, onCleanup, untrack } from 'solid-js';
import { A, useNavigate, useSearchParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { createLongPress } from '../../lib/longPress';
import { CoverArt } from '../../components/CoverArt';
import { SkeletonMediaGrid } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { DiscIcon, EditIcon, GridIcon, ListIcon, MoreHorizontalIcon, PlayIcon, TrashIcon, UserIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import {
  coverArtUrl,
  fetchAlbumDetail,
  fetchAlbums,
  fetchArtists,
  fetchMusicFolders,
  isSyntheticSingleAlbum,
  type Album,
  type AlbumSortType,
  type Artist,
} from './libraryApi';
import { MediaCard } from './MediaCard';
import { useMusicData } from './musicDataContext';
import { useTrackMenu, type CustomMenuAction } from './TrackContextMenu';
import { TrackRow } from './TrackRow';

const ALBUM_BATCH_SIZE = 24;

const sortOptions: readonly { value: AlbumSortType; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'recent', label: 'Recently played' },
  { value: 'alphabeticalByName', label: 'A-Z' },
  { value: 'alphabeticalByArtist', label: 'By Artist' },
  { value: 'frequent', label: 'Frequent' },
  { value: 'random', label: 'Random' },
];

export function LibraryPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const player = usePlayer();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const isAdmin = () => auth.user()?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams<{ tab?: string; folder?: string }>();
  const [tab, setTab] = createSignal<'albums' | 'artists'>(
    searchParams.tab === 'artists' ? 'artists' : 'albums',
  );
  const [folders] = createResource(fetchMusicFolders);
  const [view, setView] = createSignal<'grid' | 'list'>('grid');
  const [sort, setSort] = createSignal<AlbumSortType>('newest');
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [singles, setSingles] = createSignal<PlayableTrack[]>([]);
  const [artists, setArtists] = createSignal<Artist[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{
    message: string;
    reqId?: string | undefined;
    unavailable?: boolean;
  } | null>(null);

  const [loadingMore, setLoadingMore] = createSignal(false);
  const [hasMore, setHasMore] = createSignal(false);
  const [moreError, setMoreError] = createSignal(false);
  let controller: AbortController | undefined;
  let nextOffset = 0;
  const seen = new Set<string>();

  createEffect(() => { document.title = `${t('library')} | Vibe Music`; });

  const visibleAlbums = () =>
    albums().filter(
      (al) =>
        !isSyntheticSingleAlbum(al) &&
        !musicData.isAlbumDeleted(al.id) &&
        (!al.artist_id || !musicData.isArtistDeleted(al.artist_id)),
    );
  const visibleSingles = () => singles().filter((tr) => !musicData.isTrackDeleted(tr.id, tr.album_id));
  const visibleArtists = () => artists().filter((ar) => !musicData.isArtistDeleted(ar.id));

  const switchTab = (next: 'albums' | 'artists') => {
    setTab(next);
    setSearchParams({ tab: next === 'artists' ? 'artists' : undefined }, { replace: true });
  };

  const appendAlbums = async (selectedSort: AlbumSortType, signal: AbortSignal) => {
    // The server's random sort can repeat entries across pages. Shuffle each
    // stable alphabetical batch so every album can still be reached.
    const type = selectedSort === 'random' ? 'alphabeticalByName' : selectedSort;
    const batch = await fetchAlbums(type, ALBUM_BATCH_SIZE, nextOffset, signal, searchParams.folder);
    if (signal.aborted) return;
    nextOffset += batch.length;
    if (selectedSort === 'random') {
      for (let i = batch.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [batch[i], batch[j]] = [batch[j]!, batch[i]!];
      }
    }
    const unique = batch.filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    setAlbums((previous) => [...previous, ...unique]);
    const synthetic = unique.filter(isSyntheticSingleAlbum);
    if (synthetic.length > 0) {
      const details = await Promise.allSettled(synthetic.map((s) => fetchAlbumDetail(s.id, signal)));
      if (!signal.aborted) {
        const loaded: PlayableTrack[] = [];
        for (const d of details) {
          if (d.status !== 'fulfilled') continue;
          for (const tr of d.value.tracks) {
            loaded.push({
              id: tr.id,
              title: tr.title,
              artist: tr.artist,
              album: '',
              album_id: tr.album_id,
              cover_art_id: tr.cover_art_id,
              duration_sec: tr.duration_sec,
            });
          }
        }
        setSingles((prev) => {
          const ids = new Set(prev.map((x) => x.id));
          return [...prev, ...loaded.filter((x) => !ids.has(x.id))];
        });
      }
    }
    setHasMore(batch.length === ALBUM_BATCH_SIZE && unique.length > 0);
  };

  const load = async (selectedTab: 'albums' | 'artists', selectedSort: AlbumSortType) => {
    controller?.abort();
    const signal = (controller = new AbortController()).signal;
    nextOffset = 0;
    seen.clear();
    setLoading(true);
    setLoadingMore(false);
    setHasMore(false);
    setMoreError(false);
    setAlbums([]);
    setSingles([]);
    setArtists([]);
    setError(null);
    try {
      if (selectedTab === 'albums') {
        await appendAlbums(selectedSort, signal);
      } else {
        const result = await fetchArtists(signal);
        if (!signal.aborted) setArtists(result);
      }
    } catch (err) {
      if (signal.aborted) return;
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
      if (!signal.aborted) setLoading(false);
    }
  };

  const loadMore = async () => {
    const signal = controller?.signal;
    if (!signal || signal.aborted || loadingMore() || !hasMore()) return;
    setLoadingMore(true);
    setMoreError(false);
    try {
      await appendAlbums(sort(), signal);
    } catch {
      if (!signal.aborted) setMoreError(true);
    } finally {
      if (!signal.aborted) setLoadingMore(false);
    }
  };

  createEffect(() => {
    const selectedTab = tab();
    void musicData.libraryVersion();
    if (selectedTab === 'albums') void searchParams.folder;
    const selectedSort = selectedTab === 'albums' ? sort() : 'newest';
    untrack(() => void load(selectedTab, selectedSort));
  });
  onCleanup(() => controller?.abort());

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
            {t('library')}
          </h1>
          <p class="mt-0.5 text-sm text-[var(--color-text-muted)]">
            {translate('uiBrowseYourIndexedAlbumsAndArtists')}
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
              <span>{t('uiAlbums')}</span>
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
              <span>{t('uiArtists')}</span>
            </button>
          </div>

          <div class="glass-pill hidden items-center gap-0.5 rounded-full p-1 sm:flex">
            <button
              type="button"
              aria-label={t('uiGridView')}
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
              aria-label={t('uiListView')}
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

      <Show when={tab() === 'albums' && !folders.error && (folders()?.length ?? 0) > 1}>
        <label class="flex w-fit items-center gap-2 text-sm">
          <span>{t('libraryFolder')}</span>
          <select aria-label={t('librarySelectLabel')} class="form-input" value={searchParams.folder ?? ''} onChange={(event) =>
            setSearchParams({ folder: event.currentTarget.value || undefined }, { replace: true })}>
            <option value="">{t('allLibraries')}</option>
            <For each={folders()}>{(folder) => <option value={folder.id}>{folder.name}</option>}</For>
          </select>
        </label>
      </Show>
      <Show when={tab() === 'albums'}>
        <div class="mobile-control-row flex items-center gap-2 overflow-x-auto pb-1">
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
                {translateText(opt.label)}
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show when={loading()}>
        <SkeletonMediaGrid
          label={translate('uiLoadingLibrary')}
          round={tab() === 'artists'}
          list={view() === 'list'}
        />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind={e().unavailable ? 'empty' : 'error'}
            title={e().unavailable ? translate('uiMediaServerNotConnected') : translate('uiCouldNotLoadLibrary')}
            description={
              e().unavailable
                ? translate('uiConfigureGonicConnectionDetailsOnTheBackend')
                : e().message
            }
            requestId={e().reqId}
            onRetry={() => void load(tab(), sort())}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && tab() === 'albums'}>
        <Show when={visibleSingles().length > 0}>
          <section class="flex flex-col gap-2.5">
            <h2 class="text-base font-semibold tracking-tight text-[var(--color-text)]">
              {t('uiSinglesSection')}
            </h2>
            <div class="glass-panel rounded-2xl p-2">
              <For each={visibleSingles()}>
                {(tr, i) => (
                  <TrackRow
                    index={i()}
                    track={tr}
                    hideAlbumSubtitle
                    queueContext={visibleSingles()}
                  />
                )}
              </For>
            </div>
          </section>
        </Show>

        <Show
          when={visibleAlbums().length > 0}
          fallback={
            <Show when={visibleSingles().length === 0}>
              <StateView
                kind="empty"
                title={translate('uiNoAlbumsFound')}
                description={translate('uiAddMusicFilesToYourLibraryFolder')}
              />
            </Show>
          }
        >
          <Show
            when={view() === 'grid'}
            fallback={
              <VirtualCollection as="ul" items={visibleAlbums()} class="divide-y divide-[var(--color-glass-border)]/50 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
                {(al) => {
                  const lp = createLongPress({
                    onOpen: (pos) =>
                      trackMenu.openActionMenu(
                        { title: al.name, subtitle: al.artist || t('uiUnknownArtist'), coverArtId: al.cover_art_id },
                        albumMenuActions(al),
                        pos,
                      ),
                  });
                  onCleanup(() => lp.dispose());
                  return (
                    <li
                      class="long-press-target flex items-center gap-1 rounded-xl pr-2 hover:bg-[var(--color-glass-subtle)]"
                      onContextMenu={lp.onContextMenu}
                      onPointerDown={lp.onPointerDown}
                      onPointerMove={lp.onPointerMove}
                      onPointerUp={lp.onPointerUp}
                      onPointerCancel={lp.onPointerCancel}
                    >
                      <A
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        onClick={(e) => {
                          if (lp.consumeLongPressClick()) e.preventDefault();
                        }}
                        class="pressable flex min-w-0 flex-1 items-center gap-3.5 rounded-xl px-3 py-2.5"
                      >
                        <CoverArt
                          src={coverArtUrl(al.cover_art_id, 128)}
                          alt={translate('uiCover', [al.name])}
                          size={56}
                          class="h-14 w-14 rounded-xl"
                        />
                        <div class="min-w-0 flex-1">
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                            {al.name}
                          </p>
                          <p class="truncate text-xs text-[var(--color-text-muted)]">
                            {al.artist || translate('uiUnknownArtist')}
                            <Show when={al.year}>
                              <span> &middot; {al.year}</span>
                            </Show>
                          </p>
                        </div>
                        <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                          {al.song_count} {translate('uiTracks2')}
                        </span>
                      </A>
                      <button
                        type="button"
                        aria-label={t('uiMoreOptionsFor', [al.name])}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          trackMenu.openActionMenu(
                            { title: al.name, subtitle: al.artist || t('uiUnknownArtist'), coverArtId: al.cover_art_id },
                            albumMenuActions(al),
                            { x: rect.left - 180, y: rect.bottom + 6 },
                          );
                        }}
                        class="touch-target pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                      >
                        <MoreHorizontalIcon class="h-4 w-4" />
                      </button>
                    </li>
                  );
                }}
              </VirtualCollection>
            }
          >
            <VirtualCollection grid items={visibleAlbums()} class="grid gap-4">
              {(al) => (
                <MediaCard
                  href={`/albums/${encodeURIComponent(al.id)}`}
                  title={al.name}
                  subtitle={
                    al.year
                      ? `${al.artist || t('uiUnknownArtist')} · ${al.year}`
                      : al.artist || t('uiUnknownArtist')
                  }
                  coverArtId={al.cover_art_id}
                  variant="album"
                  isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                  onPlay={() => void playAlbumDirect(al.id)}
                  menuActions={() => albumMenuActions(al)}
                />
              )}
            </VirtualCollection>
          </Show>
          <Show when={hasMore()}>
            <Show when={loadingMore()}>
              <p role="status" class="py-2 text-center text-sm text-[var(--color-text-muted)]">
                {t('uiLoadingMoreAlbums')}
              </p>
            </Show>
            <Show when={!loadingMore() && !moreError() && typeof IntersectionObserver !== 'undefined'}>
              <ScrollSentinel onReach={() => void loadMore()} />
            </Show>
            <Show when={moreError() || (!loadingMore() && typeof IntersectionObserver === 'undefined')}>
              <button
                type="button"
                class="glass-pill pressable self-center rounded-full px-4 py-2 text-sm"
                onClick={() => void loadMore()}
              >
                {moreError() ? translate('uiRetryLoadingAlbums') : translate('uiLoadMoreAlbums')}
              </button>
            </Show>
          </Show>
        </Show>
      </Show>

      <Show when={!loading() && !error() && tab() === 'artists'}>
        <Show
          when={visibleArtists().length > 0}
          fallback={
            <StateView
              kind="empty"
              title={translate('uiNoArtistsFound')}
              description={translate('uiRunALibraryScanInSettingsOnce')}
            />
          }
        >
          <Show
            when={view() === 'grid'}
            fallback={
              <VirtualCollection as="ul" items={visibleArtists()} class="divide-y divide-[var(--color-glass-border)]/50 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
                {(ar) => {
                  const lp = createLongPress({
                    onOpen: (pos) =>
                      trackMenu.openActionMenu(
                        {
                          title: ar.name,
                          subtitle: `${ar.album_count} ${ar.album_count === 1 ? translate('uiAlbum2') : translate('uiAlbums2')}`,
                          coverArtId: ar.cover_art_id,
                          roundCover: true,
                        },
                        artistMenuActions(ar),
                        pos,
                      ),
                  });
                  onCleanup(() => lp.dispose());
                  return (
                    <li
                      class="long-press-target flex items-center gap-1 rounded-xl pr-2 hover:bg-[var(--color-glass-subtle)]"
                      onContextMenu={lp.onContextMenu}
                      onPointerDown={lp.onPointerDown}
                      onPointerMove={lp.onPointerMove}
                      onPointerUp={lp.onPointerUp}
                      onPointerCancel={lp.onPointerCancel}
                    >
                      <A
                        href={`/artists/${encodeURIComponent(ar.id)}`}
                        onClick={(e) => {
                          if (lp.consumeLongPressClick()) e.preventDefault();
                        }}
                        class="pressable flex min-w-0 flex-1 items-center gap-3.5 rounded-xl px-3 py-2.5"
                      >
                        <CoverArt
                          src={coverArtUrl(ar.cover_art_id, 128)}
                          alt={ar.name}
                          size={56}
                          class="h-14 w-14 rounded-full"
                        />
                        <div class="min-w-0 flex-1">
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                            {ar.name}
                          </p>
                          <p class="tabular-nums text-xs text-[var(--color-text-muted)]">
                            {ar.album_count} {ar.album_count === 1 ? translate('uiAlbum2') : translate('uiAlbums2')}
                          </p>
                        </div>
                      </A>
                      <button
                        type="button"
                        aria-label={t('uiMoreOptionsFor', [ar.name])}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          trackMenu.openActionMenu(
                            {
                              title: ar.name,
                              subtitle: `${ar.album_count} ${ar.album_count === 1 ? translate('uiAlbum2') : translate('uiAlbums2')}`,
                              coverArtId: ar.cover_art_id,
                              roundCover: true,
                            },
                            artistMenuActions(ar),
                            { x: rect.left - 180, y: rect.bottom + 6 },
                          );
                        }}
                        class="touch-target pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                      >
                        <MoreHorizontalIcon class="h-4 w-4" />
                      </button>
                    </li>
                  );
                }}
              </VirtualCollection>
            }
          >
            <VirtualCollection grid items={visibleArtists()} class="grid gap-4">
              {(ar) => (
                <MediaCard
                  href={`/artists/${encodeURIComponent(ar.id)}`}
                  title={ar.name}
                  subtitle={`${ar.album_count} ${ar.album_count === 1 ? 'album' : 'albums'}`}
                  coverArtId={ar.cover_art_id}
                  variant="artist"
                  menuActions={() => artistMenuActions(ar)}
                />
              )}
            </VirtualCollection>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
