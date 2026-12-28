import { For, Show, createEffect, createSignal, onMount } from 'solid-js';
import { A, useNavigate } from '@solidjs/router';
import { CoverArt } from '../components/CoverArt';
import { StateView } from '../components/StateView';
import { PlayIcon } from '../components/Icons';
import { useAuth } from '../features/auth/authContext';
import { coverArtUrl, fetchAlbums, type Album } from '../features/library/libraryApi';
import { useMusicData } from '../features/library/musicDataContext';
import { TrackRow } from '../features/library/TrackRow';
import { usePlayer } from '../features/player/playerContext';
import type { PlayableTrack } from '../features/player/playerTypes';
import { AddToPlaylistDialog } from '../features/playlists/AddToPlaylistDialog';
import { fetchHistory, type HistoryEntry } from '../features/playlists/playlistsApi';

export function HomePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const player = usePlayer();
  const musicData = useMusicData();

  const [albums, setAlbums] = createSignal<Album[]>([]);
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
      const [alRes, hiRes] = await Promise.allSettled([
        fetchAlbums('newest', 10, 0),
        fetchHistory(8),
      ]);
      if (alRes.status === 'fulfilled') {
        setAlbums(alRes.value);
      } else {
        setMediaUnavailable(true);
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

  return (
    <Show
      when={auth.status() === 'authenticated' && auth.user()}
      fallback={
        <div class="motion-fade-in">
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
        <div class="motion-fade-in flex flex-col gap-8">
          <div class="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--color-border)] pb-5">
            <div>
              <h1
                id="main-heading"
                tabindex="-1"
                class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
              >
                Listen Now
              </h1>
              <p class="mt-1 text-sm text-[var(--color-text-muted)]">
                Signed in as {user().username} &middot; {musicData.favorites().length}{' '}
                {musicData.favorites().length === 1 ? 'favorite' : 'favorites'} &middot;{' '}
                {musicData.playlists().length}{' '}
                {musicData.playlists().length === 1 ? 'playlist' : 'playlists'}
              </p>
            </div>
            <Show when={recentTracks().length > 0}>
              <button
                type="button"
                onClick={() => {
                  const list = recentTracks();
                  if (list[0]) player.playTrack(list[0], list);
                }}
                class="touch-target inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-accent-contrast)] transition-opacity hover:opacity-90"
              >
                <PlayIcon class="h-4 w-4" />
                <span>Resume listening</span>
              </button>
            </Show>
          </div>

          <Show when={loading()}>
            <StateView kind="loading" title="Loading your feed" description="Fetching recent albums and listening history." />
          </Show>

          <Show when={!loading()}>
            {/* Recently Added Albums */}
            <section class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-lg font-semibold text-[var(--color-text)]">Recently Added</h2>
                <A href="/library" class="text-sm font-medium text-[var(--color-accent)] hover:underline">
                  Browse library
                </A>
              </div>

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
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                  <For each={albums()}>
                    {(al) => (
                      <A
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        class="flex flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-[var(--color-surface-subtle)]"
                      >
                        <CoverArt
                          src={coverArtUrl(al.cover_art_id, 300)}
                          alt={`${al.name} cover`}
                          size={300}
                          class="w-full"
                        />
                        <div class="min-w-0">
                          <p class="truncate text-sm font-medium text-[var(--color-text)]">{al.name}</p>
                          <p class="truncate text-xs text-[var(--color-text-muted)]">{al.artist}</p>
                        </div>
                      </A>
                    )}
                  </For>
                </div>
              </Show>
            </section>

            {/* Recently Played */}
            <Show when={recentTracks().length > 0}>
              <section class="flex flex-col gap-2">
                <h2 class="text-lg font-semibold text-[var(--color-text)]">Recently Played</h2>
                <ul class="flex flex-col divide-y divide-[var(--color-border)]/50">
                  <For each={recentTracks()}>
                    {(tr) => (
                      <TrackRow
                        track={tr}
                        showCover
                        queueContext={recentTracks()}
                        onAddToPlaylist={(t) => setPlaylistTarget(t)}
                      />
                    )}
                  </For>
                </ul>
              </section>
            </Show>

            {/* Quick Summary */}
            <section class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <A
                href="/favorites"
                class="flex items-center justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 transition-colors hover:bg-[var(--color-surface-subtle)]"
              >
                <div>
                  <h2 class="text-base font-semibold text-[var(--color-text)]">Favorites</h2>
                  <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
                    {musicData.favorites().length} saved {musicData.favorites().length === 1 ? 'track' : 'tracks'}
                  </p>
                </div>
              </A>
              <A
                href="/playlists"
                class="flex items-center justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 transition-colors hover:bg-[var(--color-surface-subtle)]"
              >
                <div>
                  <h2 class="text-base font-semibold text-[var(--color-text)]">Playlists</h2>
                  <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
                    {musicData.playlists().length} personal {musicData.playlists().length === 1 ? 'playlist' : 'playlists'}
                  </p>
                </div>
              </A>
            </section>
          </Show>

          <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
        </div>
      )}
    </Show>
  );
}
