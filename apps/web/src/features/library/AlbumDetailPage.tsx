import { t, t as translate } from '../../lib/i18n';
import { SaveCollectionButton } from './SavedCollections';
import { VirtualCollection } from '../../components/VirtualCollection';
import { Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { A, useNavigate, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { formatDuration } from '../../lib/format';
import { CoverArt } from '../../components/CoverArt';
import { Button } from '../../components/Button';
import { SkeletonDetailPage } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { ClockIcon, EditIcon, PlayIcon, QueueIcon, ShuffleIcon, TrashIcon } from '../../components/Icons';
import { warmTrackCount } from '../player/audioWarmup';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { saveOffline } from '../playlists/offlineDownloads';
import { useAuth } from '../auth/authContext';
import { coverArtUrl, fetchAlbumDetail, isSyntheticSingleAlbum, type AlbumDetail } from './libraryApi';
import { useMusicData } from './musicDataContext';
import { useTrackMenu } from './TrackContextMenu';
import { TrackRow } from './TrackRow';

export function AlbumDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const player = usePlayer();
  const auth = useAuth();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const [album, setAlbum] = createSignal<AlbumDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  const [downloading, setDownloading] = createSignal(false);
  const [downloadStatus, setDownloadStatus] = createSignal('');

  let request: AbortController | undefined;
  let downloadRequest: AbortController | undefined;
  onCleanup(() => request?.abort());
  onCleanup(() => downloadRequest?.abort());

  const load = async (id: string) => {
    request?.abort();
    downloadRequest?.abort();
    setDownloadStatus('');
    const signal = (request = new AbortController()).signal;
    setLoading(true);
    setError(null);
    try {
      const detail = await fetchAlbumDetail(id, signal);
      if (signal.aborted) return;
      setAlbum(detail);
      const title = isSyntheticSingleAlbum(detail)
        ? detail.tracks.length === 1 ? detail.tracks[0]!.title : t('uiSinglesSection')
        : detail.name;
      document.title = `${title} | Vibe Music`;
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load album.' });
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  createEffect(() => {
    void musicData.libraryVersion();
    if (params.id) void load(params.id);
  });

  const playableTracks = createMemo<PlayableTrack[]>(() =>
    (album()?.tracks ?? [])
      .filter((t) => !musicData.isTrackDeleted(t.id, t.album_id || album()?.id))
      .map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        artist_id: t.artist_id,
        artists: t.artists,
        album: t.album || album()?.name || '',
        album_id: t.album_id || album()?.id,
        cover_art_id: t.cover_art_id,
        duration_sec: t.duration_sec,
      })),
  );

  const synthetic = () => !!album() && isSyntheticSingleAlbum(album()!);
  const single = () => synthetic() && playableTracks().length === 1 ? playableTracks()[0] : undefined;

  createEffect(() => {
    const id = params.id;
    if (id && musicData.isAlbumDeleted(id)) navigate('/library', { replace: true });
  });

  createEffect(() => {
    const current = album();
    if (loading() || error() || current?.id !== params.id || !current.tracks.length) return;
    const ids = current.tracks.slice(0, warmTrackCount(current.tracks.length)).map((track) => track.id);
    onCleanup(player.warmCollection(ids));
  });

  const handlePlayAll = () => {
    const list = playableTracks();
    const first = list[0];
    if (first) player.playTrack(first, list);
  };

  const handleShufflePlay = () => {
    const list = [...playableTracks()];
    if (list.length === 0) return;
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = list[i]!;
      list[i] = list[j]!;
      list[j] = tmp;
    }
    player.playTrack(list[0]!, list);
  };

  const handleQueueAll = () => {
    for (const tr of playableTracks()) {
      player.addToQueue(tr);
    }
  };

  const downloadAlbum = async () => {
    const current = album();
    const user = auth.user()?.id;
    if (!current || !user || downloading()) return;
    const controller = new AbortController();
    downloadRequest = controller;
    setDownloading(true);
    setDownloadStatus(t('working'));
    try {
      await saveOffline(user, {
        id: `album:${current.id}`,
        name: current.name,
        tracks: playableTracks().map(({ id, ...track }) => ({ ...track, track_id: id })),
      }, controller.signal, (done, total) => setDownloadStatus(`${done}/${total}`));
      if (!controller.signal.aborted) setDownloadStatus(t('downloadReady'));
    } catch {
      if (!controller.signal.aborted) setDownloadStatus(t('offlineUnavailable'));
    } finally {
      downloadRequest = undefined;
      setDownloading(false);
    }
  };

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <Show when={loading()}>
        <SkeletonDetailPage kind="album" label={t('uiLoadingAlbum')} />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title={translate('uiAlbumUnavailable')}
            description={e().message}
            requestId={e().reqId}
            onRetry={() => params.id && void load(params.id)}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && album()}>
        {(al) => (
          <>
            {/* Immersive Spotify Header Hero */}
            <section class="hero-wash glass-card flex flex-col gap-5 rounded-3xl p-6 sm:flex-row sm:items-end sm:p-7">
              <CoverArt
                src={coverArtUrl(synthetic() ? single()?.cover_art_id : al().cover_art_id, 512)}
                alt={translate('uiCover', [synthetic() ? single()?.title ?? t('uiSinglesSection') : al().name])}
                size={240}
                priority="high"
                class="h-48 w-48 rounded-2xl shadow-[var(--color-shadow-lg)] sm:h-56 sm:w-56"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <Show when={!synthetic() || single()}>
                  <p class="text-xs font-medium text-[var(--color-text-muted)]">{t(synthetic() ? 'uiSingleTrack' : 'uiAlbum')}</p>
                </Show>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-3xl font-bold tracking-tight text-[var(--color-text)] sm:text-5xl"
                >
                  {synthetic() ? single()?.title ?? t('uiSinglesSection') : al().name}
                </h1>
                <p class="mt-1 text-sm text-[var(--color-text-muted)]">
                  <Show
                    when={synthetic() ? single()?.artist_id : al().artist.trim().toLowerCase() !== 'various artists' && al().artist_id}
                    fallback={
                      <span class="font-semibold text-[var(--color-text)]">{synthetic() ? single()?.artist : al().artist}</span>
                    }
                  >
                    {(arId) => (
                      <A
                        href={`/artists/${encodeURIComponent(arId())}`}
                        class="font-semibold text-[var(--color-text)] hover:underline"
                      >
                        {synthetic() ? single()?.artist : al().artist}
                      </A>
                    )}
                  </Show>
                  <Show when={!synthetic() && al().year}>
                    <span> &middot; {al().year}</span>
                  </Show>
                  <Show when={!synthetic() && al().genre}>
                    <span> &middot; {al().genre}</span>
                  </Show>
                  <span class="tabular-nums">
                    {' '}
                    &middot; {playableTracks().length} {playableTracks().length === 1 ? translate('uiTrack') : translate('uiTracks2')}
                    , {formatDuration(playableTracks().reduce((total, track) => total + track.duration_sec, 0))}
                  </span>
                </p>
              </div>
            </section>

            {/* Spotify Action Toolbar */}
            <div class="mobile-control-row flex flex-wrap items-center gap-3">
              <button
                type="button"
                aria-label={t('playAll')}
                disabled={playableTracks().length === 0}
                onClick={handlePlayAll}
                class="touch-target pressable inline-flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_8px_20px_oklch(20%_0.06_200/0.28)] hover:opacity-92 disabled:opacity-45"
              >
                <PlayIcon class="h-6 w-6 translate-x-[1px]" />
              </button>
              <Button
                variant="secondary"
                onClick={handleShufflePlay}
                disabled={playableTracks().length === 0}
              >
                <ShuffleIcon class="h-4 w-4" />
                <span>{t('uiShuffle')}</span>
              </Button>
              <Button
                variant="ghost"
                onClick={handleQueueAll}
                disabled={playableTracks().length === 0}
              >
                <QueueIcon class="h-4 w-4" />
                <span>{t('uiAddToQueue')}</span>
              </Button>
              <Show when={!synthetic()}>
                <SaveCollectionButton item={{ kind: 'album', id: al().id, name: al().name,
                  subtitle: al().artist, cover_art_id: al().cover_art_id ?? '' }} />
                <Button disabled={downloading() || !playableTracks().length} onClick={() => void downloadAlbum()}>
                  {t('downloadAlbum')}
                </Button>
              </Show>
              <Show when={!synthetic() && auth.user()?.role === 'admin'}>
                <Button variant="ghost" onClick={() => trackMenu.openEditAlbum(al(), () => params.id && void load(params.id))}>
                  <EditIcon class="h-4 w-4" />
                  <span>{t('uiEdit')}</span>
                </Button>
                <Button variant="ghost" onClick={() => trackMenu.openDeleteAlbum(al(), () => navigate('/library', { replace: true }))}>
                  <TrashIcon class="h-4 w-4" />
                  <span>{t('uiDelete')}</span>
                </Button>
              </Show>
              <A href="/downloads" class="inline-flex min-h-9 items-center px-2 text-sm text-[var(--color-accent)]">{t('downloads')}</A>
            </div>
            <Show when={downloadStatus()}><p role="status" class="text-sm">{downloadStatus()}</p></Show>

            <Show
              when={playableTracks().length > 0}
              fallback={
                <StateView
                  kind="empty"
                  title={t('uiEmptyAlbum')}
                  description={t('uiNoPlayableTracksWereReportedForThisAlbum')}
                />
              }
            >
              <div class="rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2 sm:p-3">
                <div
                  aria-hidden="true"
                  class="hidden grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--color-glass-border)]/60 px-2 pb-2 text-xs font-medium text-[var(--color-text-muted)] sm:grid"
                >
                  <span class="w-8 text-center">#</span>
                  <span>{t('uiTitle')}</span>
                  <span class="flex w-36 items-center justify-end pr-8">
                    <ClockIcon class="h-3.5 w-3.5" />
                  </span>
                </div>

                <VirtualCollection as="ol" items={playableTracks()} class="mt-1 flex flex-col gap-0.5">
                  {(tr, idx) => (
                    <TrackRow
                      track={tr}
                      index={idx()}
                      showCover
                      hideAlbumSubtitle
                      queueContext={playableTracks()}
                      onAddToPlaylist={(t) => setPlaylistTarget(t)}
                    />
                  )}
                </VirtualCollection>
              </div>
            </Show>
          </>
        )}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
