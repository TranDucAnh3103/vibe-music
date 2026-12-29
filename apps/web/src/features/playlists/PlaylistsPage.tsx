import { t, t as translate } from '../../lib/i18n';
import { VirtualCollection } from '../../components/VirtualCollection';
import { createEffect, Show, createSignal, onMount } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { Button } from '../../components/Button';
import { ModalDialog } from '../../components/ModalDialog';
import { StateView } from '../../components/StateView';
import { useToast } from '../../components/ToastContext';
import { EditIcon, ListMusicIcon, PlayIcon, PlusIcon, TrashIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { ConfirmDeleteDialog } from '../library/LibraryCrudDialogs';
import { MediaCard } from '../library/MediaCard';
import { useMusicData } from '../library/musicDataContext';
import type { CustomMenuAction } from '../library/TrackContextMenu';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { deletePlaylist, fetchPlaylistDetail, updatePlaylist, type Playlist } from './playlistsApi';

export function PlaylistsPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const musicData = useMusicData();
  const player = usePlayer();
  const [createOpen, setCreateOpen] = createSignal(false);
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [editTarget, setEditTarget] = createSignal<Playlist | null>(null);
  const [editName, setEditName] = createSignal('');
  const [editDesc, setEditDesc] = createSignal('');
  const [deleteTarget, setDeleteTarget] = createSignal<Playlist | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  createEffect(() => { document.title = `${t('uiPlaylists')} | Vibe Music`; });

  onMount(() => {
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
      setError(err instanceof Error ? err.message : translate('uiFailedToCreatePlaylist'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (e: SubmitEvent) => {
    e.preventDefault();
    const target = editTarget();
    const csrf = auth.csrfToken();
    if (!target || !csrf || !editName().trim() || busy()) return;
    setBusy(true);
    try {
      await updatePlaylist(target.id, editName().trim(), editDesc().trim(), csrf);
      await musicData.refreshPlaylists();
      setEditTarget(null);
      toast.showToast(t('uiPlaylistUpdated'));
    } catch (err) {
      toast.showToast({ tone: 'error', message: err instanceof Error ? err.message : t('uiFailedToUpdatePlaylist') });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    const target = deleteTarget();
    const csrf = auth.csrfToken();
    if (!target || !csrf || busy()) return;
    setBusy(true);
    try {
      await deletePlaylist(target.id, csrf);
      await musicData.refreshPlaylists();
      setDeleteTarget(null);
      toast.showToast(t('uiPlaylistDeleted'));
    } catch (err) {
      toast.showToast({ tone: 'error', message: err instanceof Error ? err.message : t('uiFailedToDeletePlaylist') });
    } finally {
      setBusy(false);
    }
  };

  const playlistMenuActions = (pl: Playlist): CustomMenuAction[] => {
    const actions: CustomMenuAction[] = [
      {
        id: 'open',
        label: t('crudOpen'),
        icon: <ListMusicIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(`/playlists/${encodeURIComponent(pl.id)}`),
      },
    ];
    if (pl.track_count > 0) {
      actions.push({
        id: 'play',
        label: t('uiPlayNow'),
        icon: <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
        onSelect: () => void playPlaylistDirect(pl.id),
      });
    }
    actions.push(
      {
        id: 'edit-playlist',
        label: t('uiEditPlaylist'),
        dividerBefore: true,
        icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => {
          setEditName(pl.name);
          setEditDesc(pl.description);
          setEditTarget(pl);
        },
      },
      {
        id: 'delete-playlist',
        label: t('uiDeletePlaylist'),
        danger: true,
        icon: <TrashIcon class="h-4 w-4 shrink-0" />,
        onSelect: () => {
          setDeleteTarget(pl);
        },
      },
    );
    return actions;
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
            {t('uiPlaylists')}
          </h1>
          <p class="tabular-nums mt-0.5 text-sm text-[var(--color-text-muted)]">
            {musicData.playlists().length} {translate('uiPersonal2')}{' '}
            {musicData.playlists().length === 1 ? translate('uiPlaylist') : translate('uiPlaylists2')}
          </p>
        </div>

        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <PlusIcon class="h-4 w-4" />
          <span>{translate('uiNewPlaylist')}</span>
        </Button>
      </div>

      <Show
        when={musicData.playlists().length > 0}
        fallback={
          <StateView
            kind="empty"
            title={translate('uiNoPlaylistsYet')}
            description={translate('uiCreateAPlaylistToOrganizeYourFavorite')}
          />
        }
      >
        <VirtualCollection grid items={musicData.playlists()} class="grid gap-4">
          {(pl) => (
            <MediaCard
              href={`/playlists/${encodeURIComponent(pl.id)}`}
              title={pl.name}
              subtitle={`${pl.track_count} ${pl.track_count === 1 ? 'track' : 'tracks'}`}
              coverArtId={pl.cover_art_id}
              variant="playlist"
              onPlay={pl.track_count > 0 ? () => void playPlaylistDirect(pl.id) : undefined}
              menuActions={() => playlistMenuActions(pl)}
            />
          )}
        </VirtualCollection>
      </Show>

      <ModalDialog
        open={createOpen()}
        title={t('uiCreatePlaylist')}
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
              {t('uiName')}
            </label>
            <input
              id="pl-name"
              type="text"
              required
              autofocus
              maxlength={120}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder={translate('uiLateNightDrive')}
              class="form-input"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="pl-desc" class="text-sm font-medium text-[var(--color-text)]">
              {translate('uiDescriptionOptional')}
            </label>
            <textarea
              id="pl-desc"
              rows={2}
              maxlength={500}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              placeholder={translate('uiNotesAboutThisMix')}
              class="form-input min-h-20"
            />
          </div>

          <div class="mobile-control-row flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy() || !name().trim()}>
              {t('uiCreatePlaylist')}
            </Button>
          </div>
        </form>
      </ModalDialog>

      <Show when={editTarget()}>
        <ModalDialog open title={t('uiEditPlaylist')} onClose={() => setEditTarget(null)}>
          <form onSubmit={(e) => void handleSaveEdit(e)} class="flex flex-col gap-4">
            <div class="flex flex-col gap-1.5">
              <label for="pl-edit-name" class="text-sm font-medium text-[var(--color-text)]">
                {t('uiName')}
              </label>
              <input
                id="pl-edit-name"
                type="text"
                required
                autofocus
                maxlength={120}
                value={editName()}
                onInput={(e) => setEditName(e.currentTarget.value)}
                class="form-input"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <label for="pl-edit-desc" class="text-sm font-medium text-[var(--color-text)]">
                {t('uiDescription')}
              </label>
              <textarea
                id="pl-edit-desc"
                rows={2}
                maxlength={500}
                value={editDesc()}
                onInput={(e) => setEditDesc(e.currentTarget.value)}
                class="form-input min-h-20"
              />
            </div>
            <div class="mobile-control-row flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" variant="primary" disabled={busy() || !editName().trim()}>
                {t('uiSaveChanges')}
              </Button>
            </div>
          </form>
        </ModalDialog>
      </Show>

      <ConfirmDeleteDialog
        open={!!deleteTarget()}
        title={t('uiDeletePlaylist2')}
        description={`${t('deletePlaylistLead')} "${deleteTarget()?.name ?? ''}" ${t('deletePlaylistTail')}`}
        confirmLabel={t('uiDeletePlaylist')}
        busy={busy()}
        onConfirm={handleConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
