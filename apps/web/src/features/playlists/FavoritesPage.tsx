import { For, Show, createSignal, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { PlayIcon, ShuffleIcon } from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { useMusicData } from '../library/musicDataContext';
import { TrackRow } from '../library/TrackRow';
import { AddToPlaylistDialog } from './AddToPlaylistDialog';

export function FavoritesPage() {
  const player = usePlayer();
  const musicData = useMusicData();
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);

  onMount(() => {
    document.title = 'Favorites | Vibe Music';
    void musicData.refreshFavorites();
  });

  const playableTracks = (): PlayableTrack[] =>
    musicData.favorites().map((f) => ({
      id: f.track_id,
      title: f.title || f.track_id,
      artist: f.artist,
      album: f.album,
      album_id: f.album_id,
      cover_art_id: f.cover_art_id,
      duration_sec: f.duration_sec,
    }));

  const handlePlayAll = () => {
    const list = playableTracks();
    const first = list[0];
    if (first) player.playTrack(first, list);
  };

  const handleShuffle = () => {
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

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
          >
            Favorites
          </h1>
          <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
            {musicData.favorites().length} saved {musicData.favorites().length === 1 ? 'track' : 'tracks'}
          </p>
        </div>

        <Show when={playableTracks().length > 0}>
          <div class="flex items-center gap-2">
            <Button variant="primary" onClick={handlePlayAll}>
              <PlayIcon class="h-4 w-4" />
              <span>Play all</span>
            </Button>
            <Button variant="secondary" onClick={handleShuffle}>
              <ShuffleIcon class="h-4 w-4" />
              <span>Shuffle</span>
            </Button>
          </div>
        </Show>
      </div>

      <Show
        when={playableTracks().length > 0}
        fallback={
          <StateView
            kind="empty"
            title="No favorites yet"
            description="Tap the heart icon on any track to save it here."
          />
        }
      >
        <ul class="flex flex-col divide-y divide-[var(--color-border)]/50">
          <For each={playableTracks()}>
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
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </div>
  );
}
