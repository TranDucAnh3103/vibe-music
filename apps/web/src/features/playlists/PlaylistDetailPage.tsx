import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverCollage } from '../../components/CoverCollage';
import { ModalDialog } from '../../components/ModalDialog';
import { StateView } from '../../components/StateView';
import { useToast } from '../../components/ToastContext';
import {
  ArrowUpDownIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  EditIcon,
  GripVerticalIcon,
  PlayIcon,
  SearchIcon,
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

type PlaylistSort = 'custom' | 'title' | 'artist' | 'duration';

export function PlaylistDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const auth = useAuth();
  const player = usePlayer();
  const musicData = useMusicData();
  const toast = useToast();

  const [detail, setDetail] = createSignal<PlaylistDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);
  const [editOpen, setEditOpen] = createSignal(false);
  const [deleteOpen, setDeleteOpen] = createSignal(false);
  const [editName, setEditName] = createSignal('');
  const [editDesc, setEditDesc] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [filterText, setFilterText] = createSignal('');
  const [sortBy, setSortBy] = createSignal<PlaylistSort>('custom');
  const [reorderMode, setReorderMode] = createSignal(false);
  const [dragFromIdx, setDragFromIdx] = createSignal<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = createSignal<number | null>(null);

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

  const canReorder = () => sortBy() === 'custom' && !filterText().trim();

  const filteredEntries = createMemo(() => {
    const q = filterText().trim().toLowerCase();
    const list = (detail()?.tracks ?? []).filter(
      (t) =>
        !q ||
        (t.title || '').toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q),
    );
    switch (sortBy()) {
      case 'title':
        return [...list].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      case 'artist':
        return [...list].sort((a, b) => a.artist.localeCompare(b.artist));
      case 'duration':
        return [...list].sort((a, b) => a.duration_sec - b.duration_sec);
      default:
        return list;
    }
  });

  const playableTracks = (): PlayableTrack[] =>
    filteredEntries().map((t) => ({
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
      toast.showToast('Playlist updated');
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
      toast.showToast('Playlist deleted');
      navigate('/playlists', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEntry = async (entryId: string, title: string) => {
    const csrf = auth.csrfToken();
    const id = params.id;
    if (!csrf || !id) return;
    await removeTrackFromPlaylist(id, entryId, csrf);
    toast.showToast(`Removed "${title}"`);
    await load(id);
    await musicData.refreshPlaylists();
  };

  const commitReorder = async (fromIdx: number, toIdx: number) => {
    const d = detail();
    const csrf = auth.csrfToken();
    const id = params.id;
    if (!d || !csrf || !id || fromIdx === toIdx) return;
    if (toIdx < 0 || toIdx >= d.tracks.length) return;
    const ids = d.tracks.map((t) => t.entry_id);
    const [moved] = ids.splice(fromIdx, 1);
    if (!moved) return;
    ids.splice(toIdx, 0, moved);
    await reorderPlaylistTracks(id, ids, csrf);
    await load(id);
  };

  const collageUrls = createMemo(() => {
    const d = detail();
    if (!d) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tr of d.tracks) {
      if (!tr.cover_art_id) continue;
      // Dedupe by album_id when present so tracks from the same album don't repeat in the 2x2 collage.
      const dedupeKey = tr.album_id || tr.cover_art_id;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const u = coverArtUrl(tr.cover_art_id, 300);
      if (u) out.push(u);
      if (out.length === 4) break;
    }
    if (out.length === 0 && d.cover_art_id) {
      const u = coverArtUrl(d.cover_art_id, 512);
      if (u) out.push(u);
    }
    return out;
  });

  return (
    <div class="motion-stage-in flex flex-col gap-6">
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
            <section class="hero-wash glass-card flex flex-col gap-5 rounded-3xl p-6 sm:flex-row sm:items-end sm:p-7">
              <CoverCollage
                urls={collageUrls()}
                alt={`${pl().name} cover`}
                size={240}
                priority="high"
                class="h-40 w-40 rounded-2xl shadow-[var(--color-shadow-lg)] sm:h-48 sm:w-48"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <p class="text-xs font-medium text-[var(--color-text-muted)]">Playlist</p>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-3xl font-bold tracking-tight text-[var(--color-text)] sm:text-5xl"
                >
                  {pl().name}
                </h1>
                <Show when={pl().description}>
                  <p class="mt-1 max-w-prose text-sm text-[var(--color-text-muted)]">
                    {pl().description}
                  </p>
                </Show>
                <p class="tabular-nums mt-1 text-sm text-[var(--color-text-muted)]">
                  {pl().tracks.length} {pl().tracks.length === 1 ? 'track' : 'tracks'}
                </p>
              </div>
            </section>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  aria-label="Play all"
                  disabled={filteredEntries().length === 0}
                  onClick={handlePlayAll}
                  class="touch-target pressable inline-flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_8px_20px_oklch(20%_0.06_200/0.28)] hover:opacity-92 disabled:opacity-45"
                >
                  <PlayIcon class="h-6 w-6 translate-x-[1px]" />
                </button>
                <Button
                  variant="secondary"
                  onClick={handleShuffle}
                  disabled={filteredEntries().length === 0}
                >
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

              <Show when={pl().tracks.length > 1}>
                <div class="flex flex-wrap items-center gap-2">
                  <div class="relative">
                    <SearchIcon class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-muted)]" />
                    <input
                      type="search"
                      aria-label="Filter playlist tracks"
                      value={filterText()}
                      onInput={(e) => setFilterText(e.currentTarget.value)}
                      placeholder="Filter tracks…"
                      class="glass-pill h-9 w-44 rounded-full pr-3 pl-8 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] sm:w-48"
                    />
                  </div>
                  <select
                    aria-label="Sort playlist tracks"
                    value={sortBy()}
                    onChange={(e) => setSortBy(e.currentTarget.value as PlaylistSort)}
                    class="glass-pill h-9 cursor-pointer rounded-full px-3 text-xs font-medium text-[var(--color-text)]"
                  >
                    <option value="custom">Custom order</option>
                    <option value="title">Title (A–Z)</option>
                    <option value="artist">Artist (A–Z)</option>
                    <option value="duration">Duration</option>
                  </select>
                  <Show when={canReorder()}>
                    <button
                      type="button"
                      aria-pressed={reorderMode()}
                      onClick={() => setReorderMode((prev) => !prev)}
                      class={`pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold sm:hidden ${
                        reorderMode()
                          ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                          : 'glass-pill text-[var(--color-text)]'
                      }`}
                    >
                      <ArrowUpDownIcon class="h-3.5 w-3.5" />
                      <span>{reorderMode() ? 'Done' : 'Edit order'}</span>
                    </button>
                  </Show>
                </div>
              </Show>
            </div>

            <Show
              when={pl().tracks.length > 0}
              fallback={
                <StateView
                  kind="empty"
                  title="This playlist is empty"
                  description="Use the + button or … menu on any track in Library or Search to add songs."
                />
              }
            >
              <Show
                when={filteredEntries().length > 0}
                fallback={
                  <StateView
                    kind="empty"
                    title="No matching tracks"
                    description={`Nothing in this playlist matched "${filterText().trim()}".`}
                  />
                }
              >
                <div class="rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2 sm:p-3">
                  <div
                    aria-hidden="true"
                    class="hidden grid-cols-[auto_minmax(0,2fr)_minmax(0,1.2fr)_auto] items-center gap-3 border-b border-[var(--color-glass-border)]/60 px-2 pb-2 text-xs font-medium text-[var(--color-text-muted)] md:grid"
                  >
                    <span class="w-12 text-center">#</span>
                    <span>Title</span>
                    <span>Album</span>
                    <span class="flex w-56 items-center justify-end pr-28">
                      <ClockIcon class="h-3.5 w-3.5" />
                    </span>
                  </div>

                  <ol class="mt-1 flex flex-col gap-0.5">
                    <For each={filteredEntries()}>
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
                          showAlbumCol
                          queueContext={playableTracks()}
                          draggable={canReorder()}
                          dragOver={dragOverIdx() === idx() && dragFromIdx() !== idx()}
                          leadingHandle={
                            <Show when={canReorder()}>
                              <span
                                aria-hidden="true"
                                title="Drag to reorder"
                                class="hidden cursor-grab text-[var(--color-text-muted)]/60 hover:text-[var(--color-text)] sm:inline-flex"
                              >
                                <GripVerticalIcon class="h-3.5 w-3.5" />
                              </span>
                            </Show>
                          }
                          onDragStart={(e) => {
                            if (!canReorder()) return;
                            setDragFromIdx(idx());
                            if (e.dataTransfer) {
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', String(idx()));
                            }
                          }}
                          onDragOver={(e) => {
                            if (!canReorder() || dragFromIdx() === null) return;
                            e.preventDefault();
                            setDragOverIdx(idx());
                          }}
                          onDragLeave={() => {
                            if (dragOverIdx() === idx()) setDragOverIdx(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const from = dragFromIdx();
                            setDragFromIdx(null);
                            setDragOverIdx(null);
                            if (from !== null) void commitReorder(from, idx());
                          }}
                          extraActions={
                            <div class={`items-center ${reorderMode() ? 'flex' : 'hidden sm:flex'}`}>
                              <Show when={canReorder()}>
                                <button
                                  type="button"
                                  disabled={idx() === 0}
                                  aria-label={`Move ${entry.title} up`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void commitReorder(idx(), idx() - 1);
                                  }}
                                  class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)] disabled:opacity-30"
                                >
                                  <ChevronUpIcon class="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx() === pl().tracks.length - 1}
                                  aria-label={`Move ${entry.title} down`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void commitReorder(idx(), idx() + 1);
                                  }}
                                  class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)] disabled:opacity-30"
                                >
                                  <ChevronDownIcon class="h-4 w-4" />
                                </button>
                              </Show>
                              <button
                                type="button"
                                aria-label={`Remove ${entry.title} from playlist`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRemoveEntry(entry.entry_id, entry.title);
                                }}
                                class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                              >
                                <XIcon class="h-4 w-4" />
                              </button>
                            </div>
                          }
                        />
                      )}
                    </For>
                  </ol>
                </div>
              </Show>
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
            This permanently deletes{' '}
            <strong class="text-[var(--color-text)]">{detail()?.name}</strong> and its track order.
            Your music files are not affected.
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
