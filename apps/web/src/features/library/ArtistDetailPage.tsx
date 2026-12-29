import { t, t as translate } from '../../lib/i18n';
import { SaveCollectionButton } from './SavedCollections';
import { VirtualCollection } from '../../components/VirtualCollection';
import { Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { CoverArt } from '../../components/CoverArt';
import { Button } from '../../components/Button';
import { SkeletonDetailPage } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { DiscIcon, EditIcon, PlayIcon, ShuffleIcon, TrashIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { warmTrackCount } from '../player/audioWarmup';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { coverArtUrl, fetchAlbumDetail, fetchArtistDetail, isSyntheticSingleAlbum, type AlbumDetail, type ArtistDetail } from './libraryApi';
import { MediaCard } from './MediaCard';
import { useMusicData } from './musicDataContext';
import { useTrackMenu } from './TrackContextMenu';
import { TrackRow } from './TrackRow';

function tracksForArtist(detail: AlbumDetail, artist: ArtistDetail): PlayableTrack[] {
  const singles = isSyntheticSingleAlbum(detail);
  return detail.tracks.filter((track) => {
    if (!singles) return true;
    if (track.artist_id) return track.artist_id === artist.id;
    const artistName = artist.name.trim().toLowerCase();
    if (track.artist?.trim()) return track.artist.trim().toLowerCase() === artistName;
    return detail.artist_id ? detail.artist_id === artist.id : detail.artist.trim().toLowerCase() === artistName;
  }).map((track) => ({
    ...track,
    artist: track.artist || detail.artist,
    album: track.album || detail.name,
    album_id: track.album_id || detail.id,
    cover_art_id: track.cover_art_id || detail.cover_art_id,
  }));
}

export function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const auth = useAuth();
  const player = usePlayer();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const [artist, setArtist] = createSignal<ArtistDetail | null>(null);
  const [singles, setSingles] = createSignal<PlayableTrack[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);

  let request: AbortController | undefined;
  onCleanup(() => request?.abort());

  const load = async (id: string) => {
    request?.abort();
    const signal = (request = new AbortController()).signal;
    setLoading(true);
    setError(null);
    try {
      const detail = await fetchArtistDetail(id, signal);
      if (signal.aborted) return;
      setArtist(detail);
      document.title = `${detail.name} | Vibe Music`;
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load artist.' });
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  createEffect(() => {
    void musicData.libraryVersion();
    if (params.id) void load(params.id);
  });

  const preparedAlbums = new Map<string, AlbumDetail>();
  createEffect(() => {
    const current = artist();
    if (loading() || error() || current?.id !== params.id) return;
    const controller = new AbortController();
    let release: (() => void) | undefined;
    onCleanup(() => {
      controller.abort();
      release?.();
      preparedAlbums.clear();
    });
    const warmDiscography = async () => {
      const count = warmTrackCount(current.albums.reduce((total, album) => total + album.song_count, 0));
      const ids: string[] = [];
      for (const album of current.albums.slice(0, count)) {
        if (ids.length >= count) break;
        try {
          const detail = await fetchAlbumDetail(album.id, controller.signal);
          if (controller.signal.aborted) return;
          preparedAlbums.set(album.id, detail);
          ids.push(...detail.tracks.slice(0, count - ids.length).map((track) => track.id));
        } catch {
          if (controller.signal.aborted) return;
        }
      }
      if (ids.length) release = player.warmCollection(ids);
    };
    void warmDiscography();
  });

  createEffect(() => {
    const id = params.id;
    if (id && musicData.isArtistDeleted(id)) navigate('/library?tab=artists', { replace: true });
  });

  const visibleAlbums = () =>
    (artist()?.albums ?? []).filter((al) => !isSyntheticSingleAlbum(al) && !musicData.isAlbumDeleted(al.id));
  const visibleSingles = () => singles().filter((track) => !musicData.isTrackDeleted(track.id, track.album_id));

  createEffect(() => {
    const current = artist();
    setSingles([]);
    if (!current) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const albums = current.albums.filter(isSyntheticSingleAlbum);
    if (!albums.length) return;
    void Promise.allSettled(albums.map(({ id }) => fetchAlbumDetail(id, controller.signal))).then((results) => {
      if (controller.signal.aborted) return;
      const tracks = results.flatMap((result) => result.status === 'fulfilled' ? tracksForArtist(result.value, current) : []);
      setSingles([...new Map(tracks.map((track) => [track.id, track])).values()]);
    });
  });

  const playAlbumDirect = async (albumId: string) => {
    if (player.currentTrack()?.album_id === albumId) {
      player.togglePlayPause();
      return;
    }
    const detail = preparedAlbums.get(albumId) ?? await fetchAlbumDetail(albumId);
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

  const playAllArtist = async (shuffle = false) => {
    const ar = artist();
    if (!ar || ar.albums.length === 0) return;
    const details = await Promise.all(ar.albums.map((al) => preparedAlbums.get(al.id) ?? fetchAlbumDetail(al.id)));
    const allTracks = details.flatMap((detail) => tracksForArtist(detail, ar))
      .filter((track) => !musicData.isTrackDeleted(track.id, track.album_id));
    if (allTracks.length === 0) return;
    if (shuffle) {
      for (let i = allTracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = allTracks[i]!;
        allTracks[i] = allTracks[j]!;
        allTracks[j] = tmp;
      }
    }
    player.playTrack(allTracks[0]!, allTracks);
  };

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <Show when={loading()}>
        <SkeletonDetailPage kind="artist" label={translate('uiLoadingArtist')} />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title={translate('uiArtistUnavailable')}
            description={e().message}
            requestId={e().reqId}
            onRetry={() => params.id && void load(params.id)}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && artist()}>
        {(ar) => (
          <>
            <section class="hero-wash glass-card flex flex-col gap-5 rounded-3xl p-6 sm:flex-row sm:items-end sm:p-7">
              <CoverArt
                src={coverArtUrl(ar().cover_art_id, 300)}
                alt={ar().name}
                size={160}
                priority="high"
                class="h-32 w-32 rounded-full shadow-[var(--color-shadow-lg)] sm:h-40 sm:w-40"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <p class="text-xs font-medium text-[var(--color-text-muted)]">{t('uiArtist')}</p>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-3xl font-bold tracking-tight text-[var(--color-text)] sm:text-5xl"
                >
                  {ar().name}
                </h1>
                <Show when={visibleAlbums().length}>
                  <p class="tabular-nums mt-1 text-sm text-[var(--color-text-muted)]">
                    {visibleAlbums().length} {visibleAlbums().length === 1 ? translate('uiAlbum2') : translate('uiAlbums2')}
                  </p>
                </Show>
              </div>
            </section>

            <div class="mobile-control-row flex flex-wrap items-center gap-2">
              <SaveCollectionButton item={{ kind: 'artist', id: ar().id, name: ar().name,
                subtitle: '', cover_art_id: ar().cover_art_id ?? '' }} />
              <Show when={auth.user()?.role === 'admin'}>
                <Button size="sm" variant="ghost" onClick={() => trackMenu.openEditArtist(ar(), () => params.id && void load(params.id))}>
                  <EditIcon class="h-4 w-4" />
                  <span>{t('uiEdit')}</span>
                </Button>
                <Button size="sm" variant="ghost" onClick={() => trackMenu.openDeleteArtist(ar(), () => navigate('/library?tab=artists', { replace: true }))}>
                  <TrashIcon class="h-4 w-4" />
                  <span>{t('uiDelete')}</span>
                </Button>
              </Show>
            </div>
            <Show when={ar().albums.length > 0}>
              <div class="mobile-control-row flex items-center gap-3">
                <button
                  type="button"
                  aria-label={translate('uiPlay', [ar().name])}
                  onClick={() => void playAllArtist(false)}
                  class="touch-target pressable inline-flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_8px_20px_oklch(20%_0.06_200/0.28)] hover:opacity-92"
                >
                  <PlayIcon class="h-6 w-6 translate-x-[1px]" />
                </button>
                <Button variant="secondary" onClick={() => void playAllArtist(true)}>
                  <ShuffleIcon class="h-4 w-4" />
                  <span>{t('uiShuffle')}</span>
                </Button>
              </div>
            </Show>

            <Show when={visibleSingles().length}>
              <section class="flex flex-col gap-3">
                <h2 class="text-xl font-semibold">{t('uiSinglesSection')}</h2>
                <VirtualCollection as="ol" items={visibleSingles()} class="flex flex-col gap-0.5">
                  {(track) => <TrackRow track={track} showCover hideAlbumSubtitle queueContext={visibleSingles()} />}
                </VirtualCollection>
              </section>
            </Show>

            <section class="flex flex-col gap-3" hidden={!visibleAlbums().length && ar().albums.some(isSyntheticSingleAlbum)}>
              <h2 class="text-xl font-semibold tracking-tight text-[var(--color-text)]">
                {t('uiDiscography')}
              </h2>
              <Show
                when={visibleAlbums().length > 0}
                fallback={
                  <StateView
                    kind="empty"
                    title={translate('uiNoAlbums')}
                    description={translate('uiNoAlbumsFoundForThisArtist')}
                  />
                }
              >
                <VirtualCollection grid items={visibleAlbums()} class="grid gap-4">
                  {(al) => (
                    <MediaCard
                      href={`/albums/${encodeURIComponent(al.id)}`}
                      title={al.name}
                      subtitle={al.year ? `${al.year}` : t('uiTracks3', [al.song_count])}
                      coverArtId={al.cover_art_id}
                      variant="album"
                      isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                      onPlay={() => void playAlbumDirect(al.id)}
                      menuActions={() => [
                        { id: 'open', label: t('crudOpen'), icon: <DiscIcon class="h-4 w-4 shrink-0" />, onSelect: () => navigate(`/albums/${encodeURIComponent(al.id)}`) },
                        { id: 'play', label: t('playAll'), icon: <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />, onSelect: () => void playAlbumDirect(al.id) },
                        ...(auth.user()?.role === 'admin' ? [
                          { id: 'edit', label: t('crudEditAlbum'), dividerBefore: true, icon: <EditIcon class="h-4 w-4 shrink-0" />, onSelect: () => trackMenu.openEditAlbum(al) },
                          { id: 'delete', label: t('crudDeleteAlbum'), danger: true, icon: <TrashIcon class="h-4 w-4 shrink-0" />, onSelect: () => trackMenu.openDeleteAlbum(al) },
                        ] : []),
                      ]}
                    />
                  )}
                </VirtualCollection>
              </Show>
            </section>
          </>
        )}
      </Show>
    </div>
  );
}
