import { metadataText } from '../library/libraryApi';
import { For, Show, createResource, createSignal } from 'solid-js';
import { createExitPresence } from '../../lib/motion';
import { ModalDialog } from '../../components/ModalDialog';
import { Button } from '../../components/Button';
import { ListMusicIcon, PlusIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { useMusicData } from '../library/musicDataContext';
import type { PlayableTrack } from '../player/playerTypes';
import { addTrackToPlaylist, editSharedPlaylist, fetchSharedPlaylist, fetchSharedPlaylists } from './playlistsApi';
import { t } from '../../lib/i18n';

export interface AddToPlaylistDialogProps {
  track: PlayableTrack | null;
  onClose: () => void;
}

export function AddToPlaylistDialog(props: AddToPlaylistDialogProps) {
  const auth = useAuth();
  const musicData = useMusicData();
  const presence = createExitPresence(() => props.track);
  const [newName, setNewName] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [feedback, setFeedback] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [shared] = createResource(() => props.track ? auth.user()?.id : undefined, fetchSharedPlaylists);
  const editable = () => shared.error ? [] : (shared() ?? []).filter((item) => item.can_edit);

  const handleSelect = async (playlistId: string, playlistName: string, isShared = false) => {
    const tr = props.track;
    const csrf = auth.csrfToken();
    if (!tr || !csrf) return;
    setBusy(true);
    setError(null);
    try {
      const snapshot = {
        track_id: tr.id,
        title: tr.title,
        artist: tr.artist,
        album: tr.album,
        album_id: tr.album_id,
        cover_art_id: tr.cover_art_id,
        duration_sec: tr.duration_sec,
      };
      if (isShared) {
        const current = await fetchSharedPlaylist(playlistId);
        await editSharedPlaylist(playlistId, current.updated_at, [], [{ ...snapshot, position: -1 }], csrf);
      } else {
        await addTrackToPlaylist(playlistId, snapshot, csrf);
        await musicData.refreshPlaylists();
      }
      setFeedback(`Added to "${playlistName}"`);
      setTimeout(() => {
        setFeedback(null);
        props.onClose();
      }, 450);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('uiFailedToAddTrack'));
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
      setError(err instanceof Error ? err.message : t('uiFailedToCreatePlaylist'));
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={props.track !== null}
      title={t('uiAddToPlaylist3')}
      onClose={() => {
        setError(null);
        setFeedback(null);
        props.onClose();
      }}
    >
      <Show when={presence.value()}>
        {(tr) => (
          <div class="flex flex-col gap-4">
            <p class="truncate text-sm text-[var(--color-text-muted)]">
              {[tr().title, metadataText(tr().artist)].filter(Boolean).join(' · ')}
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
                  {t('uiNoPlaylistsYetCreateOneBelow')}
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

            <Show when={editable().length}>
              <div class="grid gap-2">
                <p class="text-xs font-medium text-[var(--color-text-muted)]">{t('sharedPlaylists')}</p>
                <ul class="grid max-h-40 gap-1 overflow-y-auto">
                  <For each={editable()}>{(item) => (
                    <li>
                      <Button class="w-full" disabled={busy()} onClick={() => void handleSelect(item.id, item.name, true)}>
                        <span class="min-w-0 truncate">{item.name}</span>
                      </Button>
                    </li>
                  )}</For>
                </ul>
              </div>
            </Show>

            <form
              onSubmit={(e) => void handleCreateAndAdd(e)}
              class="flex flex-col gap-2 border-t border-[var(--color-glass-border)] pt-4"
            >
              <label
                for="new-playlist-inline"
                class="text-xs font-medium text-[var(--color-text-muted)]"
              >
                {t('uiNewPlaylist')}
              </label>
              <div class="flex gap-2">
                <input
                  id="new-playlist-inline"
                  type="text"
                  required
                  maxlength={120}
                  value={newName()}
                  onInput={(e) => setNewName(e.currentTarget.value)}
                  placeholder={t('uiPlaylistName')}
                  class="form-input min-h-11 flex-1 rounded-full px-4"
                />
                <Button type="submit" variant="primary" disabled={busy() || !newName().trim()}>
                  <PlusIcon class="h-4 w-4" />
                  <span>{t('uiCreate')}</span>
                </Button>
              </div>
            </form>
          </div>
        )}
      </Show>
    </ModalDialog>
  );
}
