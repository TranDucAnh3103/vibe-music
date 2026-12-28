import { For, Show, createEffect, createSignal } from 'solid-js';
import { useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { CoverArt } from '../../components/CoverArt';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { PlayIcon, ShuffleIcon } from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { coverArtUrl, fetchAlbumDetail, fetchArtistDetail, type ArtistDetail } from './libraryApi';
import { MediaCard } from './MediaCard';

export function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const player = usePlayer();
  const [artist, setArtist] = createSignal<ArtistDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);

  const load = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const detail = await fetchArtistDetail(id);
      setArtist(detail);
      document.title = `${detail.name} | Vibe Music`;
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load artist.' });
      }
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    if (params.id) void load(params.id);
  });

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

  const playAllArtist = async (shuffle = false) => {
    const ar = artist();
    if (!ar || ar.albums.length === 0) return;
    const details = await Promise.all(ar.albums.map((al) => fetchAlbumDetail(al.id)));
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
        <StateView kind="loading" title="Loading artist" description="Fetching discography." />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title="Artist unavailable"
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
                <p class="text-xs font-medium text-[var(--color-text-muted)]">Artist</p>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-3xl font-bold tracking-tight text-[var(--color-text)] sm:text-5xl"
                >
                  {ar().name}
                </h1>
                <p class="tabular-nums mt-1 text-sm text-[var(--color-text-muted)]">
                  {ar().albums.length} {ar().albums.length === 1 ? 'album' : 'albums'}
                </p>
              </div>
            </section>

            <Show when={ar().albums.length > 0}>
              <div class="flex items-center gap-3">
                <button
                  type="button"
                  aria-label={`Play ${ar().name}`}
                  onClick={() => void playAllArtist(false)}
                  class="touch-target pressable inline-flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_8px_20px_oklch(20%_0.06_200/0.28)] hover:opacity-92"
                >
                  <PlayIcon class="h-6 w-6 translate-x-[1px]" />
                </button>
                <Button variant="secondary" onClick={() => void playAllArtist(true)}>
                  <ShuffleIcon class="h-4 w-4" />
                  <span>Shuffle</span>
                </Button>
              </div>
            </Show>

            <section class="flex flex-col gap-3">
              <h2 class="text-xl font-semibold tracking-tight text-[var(--color-text)]">
                Discography
              </h2>
              <Show
                when={ar().albums.length > 0}
                fallback={
                  <StateView
                    kind="empty"
                    title="No albums"
                    description="No albums found for this artist."
                  />
                }
              >
                <div class="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
                  <For each={ar().albums}>
                    {(al) => (
                      <MediaCard
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        title={al.name}
                        subtitle={al.year ? `${al.year}` : `${al.song_count} tracks`}
                        coverArtId={al.cover_art_id}
                        variant="album"
                        isPlaying={player.currentTrack()?.album_id === al.id && player.isPlaying()}
                        onPlay={() => void playAlbumDirect(al.id)}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </section>
          </>
        )}
      </Show>
    </div>
  );
}
