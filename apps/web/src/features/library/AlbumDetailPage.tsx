import { For, Show, createEffect, createSignal } from 'solid-js';
import { A, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { formatDuration } from '../../lib/format';
import { CoverArt } from '../../components/CoverArt';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { PlayIcon, QueueIcon, ShuffleIcon } from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { coverArtUrl, fetchAlbumDetail, type AlbumDetail } from './libraryApi';
import { TrackRow } from './TrackRow';

export function AlbumDetailPage() {
  const params = useParams<{ id: string }>();
  const player = usePlayer();
  const [album, setAlbum] = createSignal<AlbumDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);

  const load = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const detail = await fetchAlbumDetail(id);
      setAlbum(detail);
      document.title = `${detail.name} | Vibe Music`;
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load album.' });
      }
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    if (params.id) void load(params.id);
  });

  const playableTracks = (): PlayableTrack[] =>
    (album()?.tracks ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist || album()?.artist || '',
      album: t.album || album()?.name || '',
      album_id: t.album_id || album()?.id,
      cover_art_id: t.cover_art_id || album()?.cover_art_id,
      duration_sec: t.duration_sec,
    }));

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

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <Show when={loading()}>
        <StateView kind="loading" title="Loading album" description="Fetching track listing." />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title="Album unavailable"
            description={e().message}
            requestId={e().reqId}
            onRetry={() => params.id && void load(params.id)}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && album()}>
        {(al) => (
          <>
            <div class="flex flex-col gap-5 sm:flex-row sm:items-end">
              <CoverArt
                src={coverArtUrl(al().cover_art_id, 512)}
                alt={`${al().name} cover`}
                size={220}
                priority="high"
                class="h-44 w-44 sm:h-52 sm:w-52"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
                >
                  {al().name}
                </h1>
                <p class="text-sm text-[var(--color-text-muted)]">
                  <Show
                    when={al().artist_id}
                    fallback={<span class="font-medium text-[var(--color-text)]">{al().artist}</span>}
                  >
                    {(arId) => (
                      <A
                        href={`/artists/${encodeURIComponent(arId())}`}
                        class="font-medium text-[var(--color-text)] hover:underline"
                      >
                        {al().artist}
                      </A>
                    )}
                  </Show>
                  <Show when={al().year}>
                    <span> &middot; {al().year}</span>
                  </Show>
                  <Show when={al().genre}>
                    <span> &middot; {al().genre}</span>
                  </Show>
                  <span class="tabular-nums">
                    {' '}
                    &middot; {al().tracks.length} {al().tracks.length === 1 ? 'track' : 'tracks'} &middot; {formatDuration(al().duration_sec)}
                  </span>
                </p>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <Button variant="primary" onClick={handlePlayAll} disabled={al().tracks.length === 0}>
                    <PlayIcon class="h-4 w-4" />
                    <span>Play all</span>
                  </Button>
                  <Button variant="secondary" onClick={handleShufflePlay} disabled={al().tracks.length === 0}>
                    <ShuffleIcon class="h-4 w-4" />
                    <span>Shuffle</span>
                  </Button>
                  <Button variant="ghost" onClick={handleQueueAll} disabled={al().tracks.length === 0}>
                    <QueueIcon class="h-4 w-4" />
                    <span>Add to queue</span>
                  </Button>
                </div>
              </div>
            </div>

            <Show
              when={playableTracks().length > 0}
              fallback={
                <StateView kind="empty" title="Empty album" description="No playable tracks were reported for this album." />
              }
            >
              <ol class="flex flex-col divide-y divide-[var(--color-border)]/50">
                <For each={playableTracks()}>
                  {(tr, idx) => (
                    <TrackRow
                      track={tr}
                      index={idx()}
                      queueContext={playableTracks()}
                      onAddToPlaylist={(t) => setPlaylistTarget(t)}
                    />
                  )}
                </For>
              </ol>
            </Show>
          </>
        )}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
