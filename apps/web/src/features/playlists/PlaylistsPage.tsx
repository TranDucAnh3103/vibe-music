import { For, Show, createSignal, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import { ModalDialog } from '../../components/ModalDialog';
import { StateView } from '../../components/StateView';
import { PlusIcon } from '../../components/Icons';
import { MediaCard } from '../library/MediaCard';
import { useMusicData } from '../library/musicDataContext';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { fetchPlaylistDetail } from './playlistsApi';

export function PlaylistsPage() {
  const musicData = useMusicData();
  const player = usePlayer();
  const [createOpen, setCreateOpen] = createSignal(false);
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  onMount(() => {
    document.title = 'Playlists | Vibe Music';
    void musicData.refreshPlaylists();
  });

  const handleCreate = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = name().trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      await musicData.quickCreatePlaylist(trimmed, description().trim());
      setName('');
      setDescription('');
      setCreateOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create playlist.');
    } finally {
      setBusy(false);
    }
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

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            Playlists
          </h1>
          <p class="tabular-nums mt-0.5 text-sm text-[var(--color-text-muted)]">
            {musicData.playlists().length} personal{' '}
            {musicData.playlists().length === 1 ? 'playlist' : 'playlists'}
          </p>
        </div>

        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <PlusIcon class="h-4 w-4" />
          <span>New playlist</span>
        </Button>
      </div>

      <Show
        when={musicData.playlists().length > 0}
        fallback={
          <StateView
            kind="empty"
            title="No playlists yet"
            description="Create a playlist to organize your favorite tracks and mixes."
          />
        }
      >
        <div class="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
          <For each={musicData.playlists()}>
            {(pl) => (
              <MediaCard
                href={`/playlists/${encodeURIComponent(pl.id)}`}
                title={pl.name}
                subtitle={`${pl.track_count} ${pl.track_count === 1 ? 'track' : 'tracks'}`}
                coverArtId={pl.cover_art_id}
                variant="playlist"
                onPlay={pl.track_count > 0 ? () => void playPlaylistDirect(pl.id) : undefined}
              />
            )}
          </For>
        </div>
      </Show>

      <ModalDialog
        open={createOpen()}
        title="Create playlist"
        onClose={() => {
          setError(null);
          setCreateOpen(false);
        }}
      >
        <form onSubmit={(e) => void handleCreate(e)} class="flex flex-col gap-4">
          <Show when={error()}>
            {(msg) => (
              <p
                role="alert"
                class="rounded-xl bg-[var(--color-status-error-bg)] px-3.5 py-2 text-xs font-medium text-[var(--color-status-error-fg)]"
              >
                {msg()}
              </p>
            )}
          </Show>

          <div class="flex flex-col gap-1.5">
            <label for="pl-name" class="text-sm font-medium text-[var(--color-text)]">
              Name
            </label>
            <input
              id="pl-name"
              type="text"
              required
              autofocus
              maxlength={120}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="Late night drive"
              class="form-input"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="pl-desc" class="text-sm font-medium text-[var(--color-text)]">
              Description (optional)
            </label>
            <textarea
              id="pl-desc"
              rows={2}
              maxlength={500}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              placeholder="Notes about this mix"
              class="form-input min-h-20"
            />
          </div>

          <div class="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy() || !name().trim()}>
              Create playlist
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
