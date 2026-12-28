import { For, Show, createSignal } from 'solid-js';
import { ModalDialog } from '../../components/ModalDialog';
import { Button } from '../../components/Button';
import { ListMusicIcon, PlusIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { useMusicData } from '../library/musicDataContext';
import type { PlayableTrack } from '../player/playerTypes';
import { addTrackToPlaylist } from './playlistsApi';

export interface AddToPlaylistDialogProps {
  track: PlayableTrack | null;
  onClose: () => void;
}

export function AddToPlaylistDialog(props: AddToPlaylistDialogProps) {
  const auth = useAuth();
  const musicData = useMusicData();
  const [newName, setNewName] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [feedback, setFeedback] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const handleSelect = async (playlistId: string, playlistName: string) => {
    const tr = props.track;
    const csrf = auth.csrfToken();
    if (!tr || !csrf) return;
    setBusy(true);
    setError(null);
    try {
      await addTrackToPlaylist(
        playlistId,
        {
          track_id: tr.id,
          title: tr.title,
          artist: tr.artist,
          album: tr.album,
          album_id: tr.album_id,
          cover_art_id: tr.cover_art_id,
          duration_sec: tr.duration_sec,
        },
        csrf,
      );
      await musicData.refreshPlaylists();
      setFeedback(`Added to "${playlistName}"`);
      setTimeout(() => {
        setFeedback(null);
        props.onClose();
      }, 450);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add track.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndAdd = async (e: SubmitEvent) => {
    e.preventDefault();
    const tr = props.track;
    const name = newName().trim();
    if (!tr || !name) return;
    setBusy(true);
    setError(null);
    try {
      const created = await musicData.quickCreatePlaylist(name);
      setNewName('');
      await handleSelect(created.id, created.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create playlist.');
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={props.track !== null}
      title="Add to playlist"
      onClose={() => {
        setError(null);
        setFeedback(null);
        props.onClose();
      }}
    >
      <Show when={props.track}>
        {(tr) => (
          <div class="flex flex-col gap-4">
            <p class="truncate text-sm text-[var(--color-text-muted)]">
              {tr().title} &middot; {tr().artist || 'Unknown artist'}
            </p>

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

            <Show when={feedback()}>
              {(msg) => (
                <p
                  role="status"
                  class="rounded-xl bg-[var(--color-status-ok-bg)] px-3.5 py-2 text-xs font-medium text-[var(--color-status-ok-fg)]"
                >
                  {msg()}
                </p>
              )}
            </Show>

            <Show
              when={musicData.playlists().length > 0}
              fallback={
                <p class="text-sm text-[var(--color-text-muted)]">
                  No playlists yet. Create one below.
                </p>
              }
            >
              <ul class="flex max-h-56 flex-col gap-1 overflow-y-auto">
                <For each={musicData.playlists()}>
                  {(pl) => (
                    <li>
                      <button
                        type="button"
                        disabled={busy()}
                        onClick={() => void handleSelect(pl.id, pl.name)}
                        class="touch-target flex w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition-colors hover:bg-[var(--color-glass-subtle)] disabled:opacity-60"
                      >
                        <ListMusicIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                        <span class="min-w-0 flex-1 truncate font-medium text-[var(--color-text)]">
                          {pl.name}
                        </span>
                        <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                          {pl.track_count}
                        </span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>

            <form
              onSubmit={(e) => void handleCreateAndAdd(e)}
              class="flex flex-col gap-2 border-t border-[var(--color-glass-border)] pt-4"
            >
              <label
                for="new-playlist-inline"
                class="text-xs font-medium text-[var(--color-text-muted)]"
              >
                New playlist
              </label>
              <div class="flex gap-2">
                <input
                  id="new-playlist-inline"
                  type="text"
                  required
                  maxlength={120}
                  value={newName()}
                  onInput={(e) => setNewName(e.currentTarget.value)}
                  placeholder="Playlist name"
                  class="form-input min-h-11 flex-1 rounded-full px-4"
                />
                <Button type="submit" variant="primary" disabled={busy() || !newName().trim()}>
                  <PlusIcon class="h-4 w-4" />
                  <span>Create</span>
                </Button>
              </div>
            </form>
          </div>
        )}
      </Show>
    </ModalDialog>
  );
}
