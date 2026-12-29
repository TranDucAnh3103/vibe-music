import { loadDailyMix } from '../features/discovery/dailyMix';
import { t, translateText, t as translate } from '../lib/i18n';
import { formatDuration } from '../lib/format';
import { For, Show, createEffect, createSignal } from 'solid-js';
import { A, useNavigate } from '@solidjs/router';
import { Button } from '../components/Button';
import { CoverArt } from '../components/CoverArt';
import { HorizontalShelf } from '../components/HorizontalShelf';
import { ModalDialog } from '../components/ModalDialog';
import { SkeletonHomePage, SkeletonShell } from '../components/Skeleton';
import { StateView } from '../components/StateView';
import { useToast } from '../components/ToastContext';
import {
  ClockIcon,
  DiscIcon,
  EditIcon,
  HeartFilledIcon,
  ListMusicIcon,
  PauseIcon,
  PlayIcon,
  RadioIcon,
  TrashIcon,
  UserIcon,
} from '../components/Icons';
import { useAuth } from '../features/auth/authContext';
import {
  coverArtUrl,
  fetchAlbumDetail,
  fetchAlbums,
  fetchArtists,
  isSyntheticSingleAlbum,
  type Album,
  type Artist,
} from '../features/library/libraryApi';
import { ConfirmDeleteDialog } from '../features/library/LibraryCrudDialogs';
import { MediaCard } from '../features/library/MediaCard';
import { useMusicData } from '../features/library/musicDataContext';
import { useTrackMenu, type CustomMenuAction } from '../features/library/TrackContextMenu';
import { TrackRow } from '../features/library/TrackRow';
import { usePlayer } from '../features/player/playerContext';
import type { PlayableTrack } from '../features/player/playerTypes';
import { AddToPlaylistDialog } from '../features/playlists/AddToPlaylistDialog';
import {
  dedupeHistory,
  deletePlaylist,
  fetchHistory,
  fetchPlaylistDetail,
  updatePlaylist,
  type HistoryEntry,
  type Playlist,
} from '../features/playlists/playlistsApi';

type HomeFilter = 'all' | 'albums' | 'artists' | 'playlists' | 'recent';

export function HomePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const player = usePlayer();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const toast = useToast();
  const isAdmin = () => auth.user()?.role === 'admin';

  const [filter, setFilter] = createSignal<HomeFilter>('all');
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [singles, setSingles] = createSignal<PlayableTrack[]>([]);
  const [artists, setArtists] = createSignal<Artist[]>([]);
  const [history, setHistory] = createSignal<HistoryEntry[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [mediaUnavailable, setMediaUnavailable] = createSignal(false);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  const [editPl, setEditPl] = createSignal<Playlist | null>(null);
  const [editPlName, setEditPlName] = createSignal('');
  const [editPlDesc, setEditPlDesc] = createSignal('');
  const [deletePl, setDeletePl] = createSignal<Playlist | null>(null);
  const [plBusy, setPlBusy] = createSignal(false);
  let dashboardRequest = 0;

  createEffect(() => { document.title = `${t('uiHome')} | Vibe Music`; });

  createEffect(() => {
    void musicData.libraryVersion();
    if (auth.status() === 'unauthenticated') {
      navigate('/login', { replace: true });
    } else if (auth.status() === 'authenticated') {
      void loadDashboard();
    }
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

  const playlistMenuActions = (pl: Playlist): CustomMenuAction[] => {
    const actions: CustomMenuAction[] = [
      {
        id: 'open',
        label: t('crudOpen'),
        icon: <ListMusicIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(`/playlists/${encodeURIComponent(pl.id)}`),
      },
    ];
    if (pl.track_count > 0) {
      actions.push({
        id: 'play',
        label: t('uiPlayNow'),
        icon: <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
        onSelect: () => void playPlaylistDirect(pl.id),
      });
    }
    actions.push(
      {
        id: 'edit-playlist',
        label: t('uiEditPlaylist'),
        dividerBefore: true,
        icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => {
          setEditPlName(pl.name);
          setEditPlDesc(pl.description);
          setEditPl(pl);
        },
      },
      {
        id: 'delete-playlist',
        label: t('uiDeletePlaylist'),
        danger: true,
        icon: <TrashIcon class="h-4 w-4 shrink-0" />,
        onSelect: () => {
          setDeletePl(pl);
        },
      },
    );
    return actions;
  };

  const handleSavePlEdit = async (e: SubmitEvent) => {
    e.preventDefault();
    const target = editPl();
    const csrf = auth.csrfToken();
    if (!target || !csrf || !editPlName().trim() || plBusy()) return;
    setPlBusy(true);
    try {
      await updatePlaylist(target.id, editPlName().trim(), editPlDesc().trim(), csrf);
      await musicData.refreshPlaylists();
      setEditPl(null);
      toast.showToast(t('uiPlaylistUpdated'));
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('uiFailedToUpdatePlaylist') });
    } finally {
      setPlBusy(false);
    }
  };

  const handleConfirmDeletePl = async () => {
    const target = deletePl();
    const csrf = auth.csrfToken();
    if (!target || !csrf || plBusy()) return;
    setPlBusy(true);
    try {
      await deletePlaylist(target.id, csrf);
      await musicData.refreshPlaylists();
      setDeletePl(null);
      toast.showToast(t('uiPlaylistDeleted'));
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('uiFailedToDeletePlaylist') });
    } finally {
      setPlBusy(false);
    }
  };

  const loadDashboard = async () => {
    const request = ++dashboardRequest;
    if (request === 1) setLoading(true);
    setMediaUnavailable(false);
    try {
      const [alRes, arRes, hiRes] = await Promise.allSettled([
        fetchAlbums('newest', 12, 0),
        fetchArtists(),
        fetchHistory(8),
      ]);
      if (request !== dashboardRequest) return;
      if (alRes.status === 'fulfilled') {
        const allAlbums = alRes.value;
        setAlbums(allAlbums);
        const synthetic = allAlbums.filter(isSyntheticSingleAlbum);
        if (synthetic.length > 0) {
          const details = await Promise.allSettled(synthetic.map((s) => fetchAlbumDetail(s.id)));
          if (request !== dashboardRequest) return;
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
          setSingles(loaded);
        } else {
          setSingles([]);
        }
      } else {
        setMediaUnavailable(true);
      }
      if (arRes.status === 'fulfilled') {
        setArtists(arRes.value);
      }
      if (hiRes.status === 'fulfilled') {
        setHistory(hiRes.value);
      }
    } finally {
      if (request === dashboardRequest) setLoading(false);
    }
  };

  const visibleAlbums = () =>
    albums().filter(
      (al) =>
        !isSyntheticSingleAlbum(al) &&
        !musicData.isAlbumDeleted(al.id) &&
        (!al.artist_id || !musicData.isArtistDeleted(al.artist_id)),
    );
  const visibleSingles = () => singles().filter((tr) => !musicData.isTrackDeleted(tr.id, tr.album_id));
  const visibleArtists = () => artists().filter((ar) => !musicData.isArtistDeleted(ar.id));

  const recentTracks = (): PlayableTrack[] =>
    dedupeHistory(history())
      .filter((h) => !musicData.isTrackDeleted(h.track_id, h.album_id))
      .map((h) => ({
        id: h.track_id,
        title: h.title || h.track_id,
        artist: h.artist,
        album: h.album,
        album_id: h.album_id,
        cover_art_id: h.cover_art_id,
        duration_sec: h.duration_sec,
      }));

  const favoriteTracks = (): PlayableTrack[] =>
    musicData
      .favorites()
      .filter((f) => !musicData.isTrackDeleted(f.track_id, f.album_id))
      .map((f) => ({
        id: f.track_id,
        title: f.title || f.track_id,
        artist: f.artist,
        album: f.album,
        album_id: f.album_id,
        cover_art_id: f.cover_art_id,
        duration_sec: f.duration_sec,
      }));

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

  const playPlaylistDirect = async (playlistId: string) => {
    const detail = await fetchPlaylistDetail(playlistId);
    const list: PlayableTrack[] = detail.tracks.map((t) => ({
      id: t.track_id,
      title: t.title || t.track_id,
      artist: t.artist,
      album: t.album,
      album_id: t.album_id,
      cover_art_id: t.cover_art_id,
      duration_sec: t.duration_sec,
    }));
    if (list[0]) player.playTrack(list[0], list);
  };

  const playFavoritesDirect = () => {
    const list = favoriteTracks();
    if (list[0]) player.playTrack(list[0], list);
  };

  const playDailyMix = async () => {
    const user = auth.user();
    if (!user) return;
    try {
      const mix = await loadDailyMix(user.id);
      if (auth.user()?.id === user.id && mix[0]) player.playTrack(mix[0], mix);
    } catch {
      navigate('/daily-mix');
    }
  };


  type QuickTile = {
    key: string;
    href: string;
    title: string;
    subtitle: string;
    coverArtId?: string | undefined;
    isFav?: boolean | undefined;
    isMix?: boolean | undefined;
    isPlaying?: boolean | undefined;
    onPlay?: (() => void) | undefined;
  };

  const quickPicks = (): QuickTile[] => {
    const usedCovers = new Set<string>();
    const tiles: QuickTile[] = [
      {
        key: 'favorites',
        href: '/favorites',
        title: t('uiFavorites'),
        subtitle: t('savedCount', [musicData.favorites().length]),
        isFav: true,
        onPlay: favoriteTracks().length > 0 ? playFavoritesDirect : undefined,
      },
      {
        key: 'daily-mix',
        href: '/daily-mix',
        title: t('dailyMix'),
        subtitle: t('favoritesAndRecent'),
        isMix: true,
        onPlay: favoriteTracks().length > 0 || recentTracks().length > 0 || albums().length > 0 ? () => void playDailyMix() : undefined,
      },
    ];
    for (const pl of musicData.playlists().slice(0, 1)) {
      if (pl.cover_art_id) usedCovers.add(pl.cover_art_id);
      tiles.push({
        key: `pl-${pl.id}`,
        href: `/playlists/${encodeURIComponent(pl.id)}`,
        title: pl.name,
        subtitle: t('uiTracks3', [pl.track_count]),
        coverArtId: pl.cover_art_id,
        onPlay: pl.track_count > 0 ? () => void playPlaylistDirect(pl.id) : undefined,
      });
    }
    const distinctAlbums = visibleAlbums().filter((al) => !al.cover_art_id || !usedCovers.has(al.cover_art_id));
    for (const al of [...distinctAlbums, ...visibleAlbums()]) {
      if (tiles.length >= 6) break;
      if (tiles.some((t) => t.key === `al-${al.id}`)) continue;
      tiles.push({
        key: `al-${al.id}`,
        href: `/albums/${encodeURIComponent(al.id)}`,
        title: al.name,
        subtitle: al.artist,
        coverArtId: al.cover_art_id,
        isPlaying: player.currentTrack()?.album_id === al.id && player.isPlaying(),
        onPlay: () => void playAlbumDirect(al.id),
      });
    }
    return tiles;
  };

  const filterChips: readonly { id: HomeFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'albums', label: 'Albums' },
    { id: 'artists', label: 'Artists' },
    { id: 'playlists', label: 'Playlists' },
    { id: 'recent', label: 'Recent' },
  ];

  const showAlbums = () => filter() === 'all' || filter() === 'albums';
  const showArtists = () => filter() === 'all' || filter() === 'artists';
  const showPlaylists = () =>
    (filter() === 'all' || filter() === 'playlists') && musicData.playlists().length > 0;
  const showRecent = () =>
    (filter() === 'all' || filter() === 'recent') && recentTracks().length > 0;

  return (
    <Show
      when={auth.status() === 'authenticated' && auth.user()}
      fallback={
        <div class="motion-stage-in">
          <h1 id="main-heading" tabindex="-1" class="visually-hidden">
            {translate('uiCheckingSession')}
          </h1>
          <SkeletonShell label={t('uiVerifyingSession')} />
        </div>
      }
    >
      {(user) => (
        <div class="motion-stage-in flex flex-col gap-6">
          {/* Header + Spotify Filter Chips */}
          <div class="flex flex-col gap-4">
            <div class="flex min-w-0 items-end justify-between gap-3">
              <div>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
                >
                  {t('uiListenNow')}
                </h1>
                <p class="mt-0.5 hidden text-sm text-[var(--color-text-muted)] sm:block">
                  {translate('uiSignedInAs')}{' '}
                  <span class="font-medium text-[var(--color-text)]">{user().username}</span>{' '}
                  &middot; {musicData.favorites().length}{' '}
                  {musicData.favorites().length === 1 ? translate('uiFavorite') : translate('uiFavorites2')} &middot;{' '}
                  {musicData.playlists().length}{' '}
                  {musicData.playlists().length === 1 ? translate('uiPlaylist') : translate('uiPlaylists2')}
                </p>
              </div>

              <Show when={!player.playRequested() && player.currentTrack()}>{(track) => (
                <button
                  type="button"
                  onClick={player.togglePlayPause}
                  title={track().title}
                  class="pressable flex min-h-10 max-w-[58%] items-center gap-2 rounded-full bg-[var(--color-accent)] px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-[var(--color-accent-contrast)]"
                >
                  <PlayIcon class="size-4 shrink-0" />
                  <span class="truncate">{t('continueListening')}<span class="hidden md:inline"> · {track().title} · {formatDuration(player.currentTime())}</span></span>
                </button>
              )}</Show>
            </div>

            <div class="mobile-control-row flex min-w-0 items-center gap-2 overflow-x-auto overscroll-x-contain pb-1">
              <For each={filterChips}>
                {(chip) => (
                  <button
                    type="button"
                    aria-pressed={filter() === chip.id}
                    onClick={() => setFilter(chip.id)}
                    class={`pressable min-h-10 shrink-0 cursor-pointer truncate rounded-full px-2.5 text-xs font-semibold max-md:w-[4.75rem] md:px-4 ${
                      filter() === chip.id
                        ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                        : 'glass-pill text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {translateText(chip.label)}
                  </button>
                )}
              </For>
            </div>
          </div>

          <Show when={loading()}>
            <SkeletonHomePage label={translate('uiLoadingYourFeed')} />
          </Show>

          <Show when={!loading()}>
            {/* Spotify 6-Tile Quick Picks Compact Grid */}
            <Show when={filter() === 'all'}>
              <section aria-label={translate('uiQuickPicks2')} class="no-scrollbar flex min-w-0 snap-x snap-proximity gap-2.5 overflow-x-auto overscroll-x-contain pb-1 md:grid md:grid-cols-2 md:overflow-visible xl:grid-cols-3">
                <For each={quickPicks()}>
                  {(tile) => (
                    <div class="glass-card pressable-card group relative flex h-16 w-[min(17rem,82vw)] shrink-0 snap-start items-center gap-2 overflow-clip rounded-xl pr-2.5 md:w-auto md:min-w-0 md:pr-0">
                      <A
                        href={tile.href}
                        class={`flex h-full min-w-0 flex-1 items-center gap-3 md:group-hover:pr-14 md:group-focus-within:pr-14 ${
                          tile.isPlaying ? 'md:pr-14' : 'md:pr-3'
                        }`}
                      >
                        <Show
                          when={!tile.isFav && !tile.isMix}
                          fallback={
                            <span
                              class={`inline-flex h-16 w-16 shrink-0 items-center justify-center ${
                                tile.isFav
                                  ? 'bg-[var(--color-accent-warm)]/18 text-[var(--color-accent-warm)]'
                                  : 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                              }`}
                            >
                              <Show when={tile.isFav} fallback={<RadioIcon class="h-6 w-6" />}>
                                <HeartFilledIcon class="h-6 w-6" />
                              </Show>
                            </span>
                          }
                        >
                          <CoverArt
                            src={coverArtUrl(tile.coverArtId, 160)}
                            alt={translate('uiCover', [tile.title])}
                            size={64}
                            priority="high"
                            class="h-16 w-16 rounded-none border-0 border-r border-[var(--color-glass-border)]/50"
                          />
                        </Show>
                        <div class="min-w-0">
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                            {tile.title}
                          </p>
                          <p class="tabular-nums truncate text-xs text-[var(--color-text-muted)]">
                            {tile.subtitle}
                          </p>
                        </div>
                      </A>

                      <Show when={tile.onPlay}>
                        {(playFn) => (
                          <button
                            type="button"
                            data-playing={tile.isPlaying ? 'true' : 'false'}
                            aria-label={tile.isPlaying ? translate('uiPause', [tile.title]) : translate('uiPlay', [tile.title])}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              playFn()();
                            }}
                            class="fab-reveal pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-md md:absolute md:right-3"
                          >
                            <Show
                              when={tile.isPlaying}
                              fallback={<PlayIcon class="h-4 w-4 translate-x-[1px]" />}
                            >
                              <PauseIcon class="h-4 w-4" />
                            </Show>
                          </button>
                        )}
                      </Show>
                    </div>
                  )}
                </For>
              </section>
            </Show>

            {/* Recently Added Albums Horizontal Shelf */}
            <Show when={showAlbums()}>
              <Show
                when={visibleAlbums().length > 0}
                fallback={
                  <Show when={visibleSingles().length === 0}>
                    <StateView
                      kind="empty"
                      title={mediaUnavailable() ? translate('uiMediaServerNotConnected') : translate('uiNoAlbumsIndexedYet')}
                      description={
                        mediaUnavailable()
                          ? translate('uiConnectGonicToTheBackendAndScan')
                          : translate('uiAddAudioFilesToYourMusicDirectory')
                      }
                    />
                  </Show>
                }
              >
                <HorizontalShelf title={translate('uiRecentlyAdded')} seeAllHref="/library" seeAllLabel={t('showAll')}>
                  <For each={visibleAlbums()}>
                    {(al) => (
                      <MediaCard
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        title={al.name}
                        subtitle={al.artist || t('uiUnknownArtist')}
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
            </Show>

            {/* Standalone Singles (no synthetic "Unknown Album" card) */}
            <Show when={showAlbums() && visibleSingles().length > 0}>
              <section class="flex flex-col gap-3">
                <div class="flex items-center justify-between gap-2">
                  <h2 class="text-lg font-bold tracking-tight text-[var(--color-text)] sm:text-xl">
                    {t('uiSinglesSection')}
                  </h2>
                  <A href="/library" class="text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                    {t('showAll')}
                  </A>
                </div>
                <div class="glass-panel rounded-2xl p-2">
                  <For each={visibleSingles()}>
                    {(tr, i) => (
                      <TrackRow
                        index={i()}
                        track={tr}
                        hideAlbumSubtitle
                        queueContext={visibleSingles()}
                        onAddToPlaylist={setPlaylistTarget}
                      />
                    )}
                  </For>
                </div>
              </section>
            </Show>

            {/* Artists Horizontal Shelf */}
            <Show when={showArtists() && visibleArtists().length > 0}>
              <HorizontalShelf
                title={translate('uiYourArtists')}
                seeAllHref="/library?tab=artists"
                seeAllLabel={t('showAll')}
              >
                <For each={visibleArtists()}>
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

            {/* Playlists Horizontal Shelf */}
            <Show when={showPlaylists()}>
              <HorizontalShelf title={translate('uiYourPlaylists')} seeAllHref="/playlists" seeAllLabel={t('showAll')}>
                <For each={musicData.playlists()}>
                  {(pl) => (
                    <MediaCard
                      href={`/playlists/${encodeURIComponent(pl.id)}`}
                      title={pl.name}
                      subtitle={`${pl.track_count} ${pl.track_count === 1 ? 'track' : 'tracks'}`}
                      coverArtId={pl.cover_art_id}
                      variant="playlist"
                      onPlay={pl.track_count > 0 ? () => void playPlaylistDirect(pl.id) : undefined}
                      menuActions={() => playlistMenuActions(pl)}
                      class="w-[172px] shrink-0 sm:w-[192px]"
                    />
                  )}
                </For>
              </HorizontalShelf>
            </Show>

            {/* Recently Played Tracklist Table */}
            <Show when={showRecent()}>
              <section class="flex flex-col gap-3">
                <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)] sm:text-xl">
                  {t('recent')}
                </h2>

                <div class="rounded-2xl bg-[var(--color-glass-subtle)]/40 p-2 sm:p-3">
                  <div
                    aria-hidden="true"
                    class="hidden grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.2fr)_auto] items-center gap-3 border-b border-[var(--color-glass-border)]/60 px-2 pb-2 text-xs font-medium text-[var(--color-text-muted)] md:grid"
                  >
                    <span class="text-center">#</span>
                    <span>{t('uiTitle')}</span>
                    <span>{t('uiAlbum')}</span>
                    <span class="flex w-36 items-center justify-end pr-8">
                      <ClockIcon class="h-3.5 w-3.5" />
                    </span>
                  </div>

                  <ol class="mt-1 flex flex-col gap-0.5">
                    <For each={recentTracks()}>
                      {(tr, idx) => (
                        <TrackRow
                          track={tr}
                          index={idx()}
                          showCover
                          showAlbumCol
                          queueContext={recentTracks()}
                          onAddToPlaylist={(t) => setPlaylistTarget(t)}
                        />
                      )}
                    </For>
                  </ol>
                </div>
              </section>
            </Show>
          </Show>

          <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
          <Show when={editPl()}>
            <ModalDialog open title={t('uiEditPlaylist')} onClose={() => setEditPl(null)}>
              <form onSubmit={(e) => void handleSavePlEdit(e)} class="flex flex-col gap-4">
                <label class="flex flex-col gap-1.5 text-sm font-medium">
                  {t('uiName')}
                  <input class="form-input" required maxlength={120} autofocus value={editPlName()} onInput={(e) => setEditPlName(e.currentTarget.value)} />
                </label>
                <label class="flex flex-col gap-1.5 text-sm font-medium">
                  {t('uiDescription')}
                  <textarea class="form-input min-h-20" rows={2} maxlength={500} value={editPlDesc()} onInput={(e) => setEditPlDesc(e.currentTarget.value)} />
                </label>
                <div class="mobile-control-row flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setEditPl(null)}>{t('cancel')}</Button>
                  <Button type="submit" variant="primary" disabled={plBusy() || !editPlName().trim()}>{t('uiSaveChanges')}</Button>
                </div>
              </form>
            </ModalDialog>
          </Show>
          <ConfirmDeleteDialog
            open={!!deletePl()}
            title={t('uiDeletePlaylist2')}
            description={`${t('deletePlaylistLead')} "${deletePl()?.name ?? ''}" ${t('deletePlaylistTail')}`}
            confirmLabel={t('uiDeletePlaylist')}
            busy={plBusy()}
            onConfirm={handleConfirmDeletePl}
            onClose={() => setDeletePl(null)}
          />
        </div>
      )}
    </Show>
  );
}
