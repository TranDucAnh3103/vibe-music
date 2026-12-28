import { For, Show, createEffect, createSignal } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { ModalDialog } from '../../components/ModalDialog';
import { StateView } from '../../components/StateView';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  EditIcon,
  PlayIcon,
  ShuffleIcon,
  TrashIcon,
  XIcon,
} from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { coverArtUrl } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';
import { TrackRow } from '../library/TrackRow';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import {
  deletePlaylist,
  fetchPlaylistDetail,
  removeTrackFromPlaylist,
  reorderPlaylistTracks,
  updatePlaylist,
  type PlaylistDetail,
} from './playlistsApi';

export function PlaylistDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const auth = useAuth();
  const player = usePlayer();
  const musicData = useMusicData();

  const [detail, setDetail] = createSignal<PlaylistDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [editOpen, setEditOpen] = createSignal(false);
  const [deleteOpen, setDeleteOpen] = createSignal(false);
  const [editName, setEditName] = createSignal('');
  const [editDesc, setEditDesc] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  const load = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPlaylistDetail(id);
      setDetail(data);
      setEditName(data.name);
      setEditDesc(data.description);
      document.title = `${data.name} | Vibe Music`;
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load playlist.' });
      }
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    if (params.id) void load(params.id);
  });

  const playableTracks = (): PlayableTrack[] =>
    (detail()?.tracks ?? []).map((t) => ({
      id: t.track_id,
      title: t.title || t.track_id,
      artist: t.artist,
      album: t.album,
      album_id: t.album_id,
      cover_art_id: t.cover_art_id,
      duration_sec: t.duration_sec,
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

  const handleSaveEdit = async (e: SubmitEvent) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    const id = params.id;
    if (!csrf || !id || !editName().trim()) return;
    setBusy(true);
    try {
      await updatePlaylist(id, editName().trim(), editDesc().trim(), csrf);
      await load(id);
      await musicData.refreshPlaylists();
      setEditOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    const csrf = auth.csrfToken();
    const id = params.id;
    if (!csrf || !id) return;
    setBusy(true);
    try {
      await deletePlaylist(id, csrf);
      await musicData.refreshPlaylists();
      setDeleteOpen(false);
      navigate('/playlists', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEntry = async (entryId: string) => {
    const csrf = auth.csrfToken();
    const id = params.id;
    if (!csrf || !id) return;
    await removeTrackFromPlaylist(id, entryId, csrf);
    await load(id);
    await musicData.refreshPlaylists();
  };

  const handleMove = async (index: number, delta: number) => {
    const d = detail();
    const csrf = auth.csrfToken();
    const id = params.id;
    if (!d || !csrf || !id) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= d.tracks.length) return;
    const ids = d.tracks.map((t) => t.entry_id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(targetIdx, 0, moved);
    await reorderPlaylistTracks(id, ids, csrf);
    await load(id);
  };

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <Show when={loading()}>
        <StateView kind="loading" title="Loading playlist" description="Fetching playlist tracks." />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title="Playlist unavailable"
            description={e().message}
            requestId={e().reqId}
            onRetry={() => params.id && void load(params.id)}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && detail()}>
        {(pl) => (
          <>
            <div class="flex flex-col gap-5 sm:flex-row sm:items-end">
              <CoverArt
                src={coverArtUrl(pl().cover_art_id, 512)}
                alt={`${pl().name} cover`}
                size={220}
                priority="high"
                class="h-40 w-40 sm:h-48 sm:w-48"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
                >
                  {pl().name}
                </h1>
                <Show when={pl().description}>
                  <p class="max-w-prose text-sm text-[var(--color-text-muted)]">{pl().description}</p>
                </Show>
                <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
                  {pl().tracks.length} {pl().tracks.length === 1 ? 'track' : 'tracks'}
                </p>

                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <Button variant="primary" onClick={handlePlayAll} disabled={pl().tracks.length === 0}>
                    <PlayIcon class="h-4 w-4" />
                    <span>Play all</span>
                  </Button>
                  <Button variant="secondary" onClick={handleShuffle} disabled={pl().tracks.length === 0}>
                    <ShuffleIcon class="h-4 w-4" />
                    <span>Shuffle</span>
                  </Button>
                  <Button variant="ghost" onClick={() => setEditOpen(true)}>
                    <EditIcon class="h-4 w-4" />
                    <span>Edit</span>
                  </Button>
                  <Button variant="ghost" onClick={() => setDeleteOpen(true)}>
                    <TrashIcon class="h-4 w-4" />
                    <span>Delete</span>
                  </Button>
                </div>
              </div>
            </div>

            <Show
              when={pl().tracks.length > 0}
              fallback={
                <StateView
                  kind="empty"
                  title="This playlist is empty"
                  description="Use the + button next to any track in Library or Search to add songs."
                />
              }
            >
              <ol class="flex flex-col divide-y divide-[var(--color-border)]/50">
                <For each={pl().tracks}>
                  {(entry, idx) => (
                    <TrackRow
                      track={{
                        id: entry.track_id,
                        title: entry.title || entry.track_id,
                        artist: entry.artist,
                        album: entry.album,
                        album_id: entry.album_id,
                        cover_art_id: entry.cover_art_id,
                        duration_sec: entry.duration_sec,
                      }}
                      index={idx()}
                      showCover
                      queueContext={playableTracks()}
                      extraActions={
                        <div class="flex items-center">
                          <button
                            type="button"
                            disabled={idx() === 0}
                            aria-label={`Move ${entry.title} up`}
                            onClick={() => void handleMove(idx(), -1)}
                            class="touch-target inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)] disabled:opacity-30"
                          >
                            <ChevronUpIcon class="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx() === pl().tracks.length - 1}
                            aria-label={`Move ${entry.title} down`}
                            onClick={() => void handleMove(idx(), 1)}
                            class="touch-target inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)] disabled:opacity-30"
                          >
                            <ChevronDownIcon class="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${entry.title} from playlist`}
                            onClick={() => void handleRemoveEntry(entry.entry_id)}
                            class="touch-target inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                          >
                            <XIcon class="h-4 w-4" />
                          </button>
                        </div>
                      }
                    />
                  )}
                </For>
              </ol>
            </Show>
          </>
        )}
      </Show>

      <ModalDialog open={editOpen()} title="Edit playlist" onClose={() => setEditOpen(false)}>
        <form onSubmit={(e) => void handleSaveEdit(e)} class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <label for="edit-pl-name" class="text-sm font-medium text-[var(--color-text)]">
              Name
            </label>
            <input
              id="edit-pl-name"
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
            <label for="edit-pl-desc" class="text-sm font-medium text-[var(--color-text)]">
              Description
            </label>
            <textarea
              id="edit-pl-desc"
              rows={2}
              maxlength={500}
              value={editDesc()}
              onInput={(e) => setEditDesc(e.currentTarget.value)}
              class="form-input min-h-20"
            />
          </div>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy() || !editName().trim()}>
              Save changes
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={deleteOpen()} title="Delete playlist?" onClose={() => setDeleteOpen(false)}>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-[var(--color-text-muted)]">
            This permanently deletes <strong class="text-[var(--color-text)]">{detail()?.name}</strong> and its track order. Your music files are not affected.
          </p>
          <div class="flex justify-end gap-2">
            <Button variant="secondary" autofocus onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={busy()} onClick={() => void handleDelete()}>
              Delete playlist
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
