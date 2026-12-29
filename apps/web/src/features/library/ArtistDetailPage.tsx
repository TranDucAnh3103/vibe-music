import { t, t as translate } from '../../lib/i18n';
import { SaveCollectionButton } from './SavedCollections';
import { VirtualCollection } from '../../components/VirtualCollection';
import { Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { CoverArt } from '../../components/CoverArt';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { PlayIcon, ShuffleIcon } from '../../components/Icons';
import { warmTrackCount } from '../player/audioWarmup';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { coverArtUrl, fetchAlbumDetail, fetchArtistDetail, type AlbumDetail, type ArtistDetail } from './libraryApi';
import { MediaCard } from './MediaCard';

export function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const player = usePlayer();
  const [artist, setArtist] = createSignal<ArtistDetail | null>(null);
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
    const allTracks: PlayableTrack[] = details.flatMap((d) =>
      d.tracks.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist || d.artist,
        album: t.album || d.name,
        album_id: t.album_id || d.id,
        cover_art_id: t.cover_art_id || d.cover_art_id,
        duration_sec: t.duration_sec,
      })),
    );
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
        <StateView kind="loading" title={translate('uiLoadingArtist')} description={translate('uiFetchingDiscography')} />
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
                <p class="tabular-nums mt-1 text-sm text-[var(--color-text-muted)]">
                  {ar().albums.length} {ar().albums.length === 1 ? translate('uiAlbum2') : translate('uiAlbums2')}
                </p>
              </div>
            </section>

            <div>
              <SaveCollectionButton item={{ kind: 'artist', id: ar().id, name: ar().name,
                subtitle: '', cover_art_id: ar().cover_art_id ?? '' }} />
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

            <section class="flex flex-col gap-3">
              <h2 class="text-xl font-semibold tracking-tight text-[var(--color-text)]">
                {t('uiDiscography')}
              </h2>
              <Show
                when={ar().albums.length > 0}
                fallback={
                  <StateView
                    kind="empty"
                    title={translate('uiNoAlbums')}
                    description={translate('uiNoAlbumsFoundForThisArtist')}
                  />
                }
              >
                <VirtualCollection grid items={ar().albums} class="grid gap-4">
                  {(al) => (
                    <MediaCard
                      href={`/albums/${encodeURIComponent(al.id)}`}
                      title={al.name}
                      subtitle={al.year ? `${al.year}` : t('uiTracks3', [al.song_count])}
                      coverArtId={al.cover_art_id}
                      variant="album"
                      isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                      onPlay={() => void playAlbumDirect(al.id)}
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
