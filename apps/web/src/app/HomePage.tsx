import { For, Show, createEffect, createSignal, onMount } from 'solid-js';
import { A, useNavigate } from '@solidjs/router';
import { CoverArt } from '../components/CoverArt';
import { HorizontalShelf } from '../components/HorizontalShelf';
import { StateView } from '../components/StateView';
import {
  ClockIcon,
  HeartFilledIcon,
  PauseIcon,
  PlayIcon,
  RadioIcon,
  UploadIcon,
} from '../components/Icons';
import { useAuth } from '../features/auth/authContext';
import {
  coverArtUrl,
  fetchAlbumDetail,
  fetchAlbums,
  fetchArtists,
  type Album,
  type Artist,
} from '../features/library/libraryApi';
import { MediaCard } from '../features/library/MediaCard';
import { useMusicData } from '../features/library/musicDataContext';
import { TrackRow } from '../features/library/TrackRow';
import { usePlayer } from '../features/player/playerContext';
import type { PlayableTrack } from '../features/player/playerTypes';
import { AddToPlaylistDialog } from '../features/playlists/AddToPlaylistDialog';
import {
  fetchHistory,
  fetchPlaylistDetail,
  type HistoryEntry,
} from '../features/playlists/playlistsApi';

type HomeFilter = 'all' | 'albums' | 'artists' | 'playlists' | 'recent';

export function HomePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const player = usePlayer();
  const musicData = useMusicData();

  const [filter, setFilter] = createSignal<HomeFilter>('all');
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [artists, setArtists] = createSignal<Artist[]>([]);
  const [history, setHistory] = createSignal<HistoryEntry[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [mediaUnavailable, setMediaUnavailable] = createSignal(false);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);

  onMount(() => {
    document.title = 'Home | Vibe Music';
  });

  createEffect(() => {
    if (auth.status() === 'unauthenticated') {
      navigate('/login', { replace: true });
    } else if (auth.status() === 'authenticated') {
      void loadDashboard();
    }
  });

  const loadDashboard = async () => {
    setLoading(true);
    setMediaUnavailable(false);
    try {
      const [alRes, arRes, hiRes] = await Promise.allSettled([
        fetchAlbums('newest', 12, 0),
        fetchArtists(),
        fetchHistory(8),
      ]);
      if (alRes.status === 'fulfilled') {
        setAlbums(alRes.value);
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
      setLoading(false);
    }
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

  const favoriteTracks = (): PlayableTrack[] =>
    musicData.favorites().map((f) => ({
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

  const playDailyMix = () => {
    const pool = [...favoriteTracks(), ...recentTracks()];
    const seen = new Set<string>();
    const unique: PlayableTrack[] = [];
    for (const tr of pool) {
      if (seen.has(tr.id)) continue;
      seen.add(tr.id);
      unique.push(tr);
    }
    if (unique.length > 0) {
      for (let i = unique.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = unique[i]!;
        unique[i] = unique[j]!;
        unique[j] = tmp;
      }
      player.playTrack(unique[0]!, unique);
      return;
    }
    const firstAlbum = albums()[0];
    if (firstAlbum) void playAlbumDirect(firstAlbum.id);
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
        title: 'Favorites',
        subtitle: `${musicData.favorites().length} saved`,
        isFav: true,
        onPlay: favoriteTracks().length > 0 ? playFavoritesDirect : undefined,
      },
      {
        key: 'daily-mix',
        href: '/library',
        title: 'Daily Mix',
        subtitle: 'Favorites & recent',
        isMix: true,
        onPlay: favoriteTracks().length > 0 || recentTracks().length > 0 || albums().length > 0 ? playDailyMix : undefined,
      },
    ];
    for (const pl of musicData.playlists().slice(0, 1)) {
      if (pl.cover_art_id) usedCovers.add(pl.cover_art_id);
      tiles.push({
        key: `pl-${pl.id}`,
        href: `/playlists/${encodeURIComponent(pl.id)}`,
        title: pl.name,
        subtitle: `${pl.track_count} tracks`,
        coverArtId: pl.cover_art_id,
        onPlay: pl.track_count > 0 ? () => void playPlaylistDirect(pl.id) : undefined,
      });
    }
    const distinctAlbums = albums().filter((al) => !al.cover_art_id || !usedCovers.has(al.cover_art_id));
    for (const al of [...distinctAlbums, ...albums()]) {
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
            Checking session
          </h1>
          <StateView
            kind="loading"
            title="Verifying session"
            description="Checking your active Vibe Music session cookie with the backend."
          />
        </div>
      }
    >
      {(user) => (
        <div class="motion-stage-in flex flex-col gap-6">
          {/* Header + Spotify Filter Chips */}
          <div class="flex flex-col gap-4">
            <div class="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
                >
                  Listen Now
                </h1>
                <p class="mt-0.5 text-sm text-[var(--color-text-muted)]">
                  Signed in as{' '}
                  <span class="font-medium text-[var(--color-text)]">{user().username}</span>{' '}
                  &middot; {musicData.favorites().length}{' '}
                  {musicData.favorites().length === 1 ? 'favorite' : 'favorites'} &middot;{' '}
                  {musicData.playlists().length}{' '}
                  {musicData.playlists().length === 1 ? 'playlist' : 'playlists'}
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <Show when={recentTracks().length > 0}>
                  <button
                    type="button"
                    onClick={() => {
                      const list = recentTracks();
                      if (list[0]) player.playTrack(list[0], list);
                    }}
                    class="pressable inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-[var(--color-accent)] px-4 text-sm font-semibold text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.3),0_4px_14px_oklch(20%_0.06_200/0.22)] hover:opacity-92"
                  >
                    <PlayIcon class="h-4 w-4 translate-x-[1px]" />
                    <span>Resume listening</span>
                  </button>
                </Show>
                <A
                  href="/import"
                  class="glass-pill pressable inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                >
                  <UploadIcon class="h-3.5 w-3.5 text-[var(--color-accent)]" />
                  <span>Import</span>
                </A>
              </div>
            </div>

            <div class="no-scrollbar scroll-fade-x flex items-center gap-2 overflow-x-auto pr-4 pb-0.5 sm:pr-0">
              <For each={filterChips}>
                {(chip) => (
                  <button
                    type="button"
                    aria-pressed={filter() === chip.id}
                    onClick={() => setFilter(chip.id)}
                    class={`pressable h-9 shrink-0 cursor-pointer rounded-full px-4 text-xs font-semibold ${
                      filter() === chip.id
                        ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                        : 'glass-pill text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                )}
              </For>
            </div>
          </div>

          <Show when={loading()}>
            <StateView
              kind="loading"
              title="Loading your feed"
              description="Fetching recent albums and listening history."
            />
          </Show>

          <Show when={!loading()}>
            {/* Spotify 6-Tile Quick Picks Compact Grid */}
            <Show when={filter() === 'all'}>
              <section aria-label="Quick picks" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
                <For each={quickPicks()}>
                  {(tile) => (
                    <div class="glass-card pressable-card group relative flex h-16 items-center gap-2 overflow-clip rounded-xl pr-2.5 md:pr-0">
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
                            alt={`${tile.title} cover`}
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
                            aria-label={tile.isPlaying ? `Pause ${tile.title}` : `Play ${tile.title}`}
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
                when={albums().length > 0}
                fallback={
                  <StateView
                    kind="empty"
                    title={mediaUnavailable() ? 'Media server not connected' : 'No albums indexed yet'}
                    description={
                      mediaUnavailable()
                        ? 'Connect Gonic to the backend and scan your library from Settings.'
                        : 'Add audio files to your music directory and run a library scan in Settings.'
                    }
                  />
                }
              >
                <HorizontalShelf title="Recently Added" seeAllHref="/library" seeAllLabel="Show all">
                  <For each={albums()}>
                    {(al) => (
                      <MediaCard
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        title={al.name}
                        subtitle={al.artist || 'Unknown artist'}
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
            </Show>

            {/* Artists Horizontal Shelf */}
            <Show when={showArtists() && artists().length > 0}>
              <HorizontalShelf
                title="Your Artists"
                seeAllHref="/library?tab=artists"
                seeAllLabel="Show all"
              >
                <For each={artists()}>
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

            {/* Playlists Horizontal Shelf */}
            <Show when={showPlaylists()}>
              <HorizontalShelf title="Your Playlists" seeAllHref="/playlists" seeAllLabel="Show all">
                <For each={musicData.playlists()}>
                  {(pl) => (
                    <MediaCard
                      href={`/playlists/${encodeURIComponent(pl.id)}`}
                      title={pl.name}
                      subtitle={`${pl.track_count} ${pl.track_count === 1 ? 'track' : 'tracks'}`}
                      coverArtId={pl.cover_art_id}
                      variant="playlist"
                      onPlay={pl.track_count > 0 ? () => void playPlaylistDirect(pl.id) : undefined}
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
                  Recently Played
                </h2>

                <div class="rounded-2xl bg-[var(--color-glass-subtle)]/40 p-2 sm:p-3">
                  <div
                    aria-hidden="true"
                    class="hidden grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.2fr)_auto] items-center gap-3 border-b border-[var(--color-glass-border)]/60 px-2 pb-2 text-xs font-medium text-[var(--color-text-muted)] md:grid"
                  >
                    <span class="text-center">#</span>
                    <span>Title</span>
                    <span>Album</span>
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
        </div>
      )}
    </Show>
  );
}
