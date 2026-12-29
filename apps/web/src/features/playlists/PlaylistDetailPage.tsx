import { SpokenControls } from './SpokenLibrary';
import { SharePlaylist } from './SharedPlaylists';
import { saveOffline } from './offlineDownloads';
import { t, t as translate } from '../../lib/i18n';
import { downloadM3u, matchM3u } from './m3u';
import { VirtualCollection } from '../../components/VirtualCollection';
import { Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { A, useNavigate, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverCollage } from '../../components/CoverCollage';
import { ModalDialog } from '../../components/ModalDialog';
import { SkeletonDetailPage } from '../../components/Skeleton';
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
import { warmTrackCount } from '../player/audioWarmup';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import {
  applyPlaylistBatch,
  deletePlaylist,
  fetchPlaylistDetail,
  removeTrackFromPlaylist,
  reorderPlaylistTracks,
  updatePlaylist,
  type PlaylistDetail,
  type PlaylistTrack,
} from './playlistsApi';

type PlaylistSort = 'custom' | 'title' | 'artist' | 'duration';

export function PlaylistDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const auth = useAuth();
  const player = usePlayer();
  const musicData = useMusicData();
  const toast = useToast();

  const [selecting, setSelecting] = createSignal(false);
  const [selected, setSelected] = createSignal<Set<string>>(new Set());
  const [undo, setUndo] = createSignal<{ id: string; version: string; tracks: PlaylistTrack[] }>();
  const [importPreview, setImportPreview] = createSignal<Awaited<ReturnType<typeof matchM3u>>>();
  const [downloadStatus, setDownloadStatus] = createSignal('');
  let downloadController: AbortController | undefined;
  onCleanup(() => downloadController?.abort());
  let m3uInput: HTMLInputElement | undefined;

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

  let request: AbortController | undefined;
  onCleanup(() => request?.abort());

  const load = async (id: string) => {
    request?.abort();
    const signal = (request = new AbortController()).signal;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPlaylistDetail(id, signal);
      if (signal.aborted) return;
      setDetail(data);
      setEditName(data.name);
      setEditDesc(data.description);
      document.title = `${data.name} | Vibe Music`;
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load playlist.' });
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  createEffect(() => {
    void musicData.libraryVersion();
    if (params.id) {
      setSelecting(false);
      setSelected(new Set<string>());
      setUndo(undefined);
      setImportPreview(undefined);
      void load(params.id);
    }
  });

  const canReorder = () => sortBy() === 'custom' && !filterText().trim();

  const filteredEntries = createMemo(() => {
    const q = filterText().trim().toLowerCase();
    const list = (detail()?.tracks ?? []).filter(
      (t) =>
        !musicData.isTrackDeleted(t.track_id, t.album_id) &&
        (!q ||
          (t.title || '').toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)),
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

  const playableTracks = createMemo<PlayableTrack[]>(() =>
    filteredEntries().map((t) => ({
      id: t.track_id,
      spoken_playlist_id: detail()?.kind && detail()?.kind !== 'music' ? detail()?.id : undefined,
      title: t.title || t.track_id,
      artist: t.artist,
      album: t.album,
      album_id: t.album_id,
      cover_art_id: t.cover_art_id,
      duration_sec: t.duration_sec,
    })),
  );

  createEffect(() => {
    const current = detail();
    if (loading() || error() || current?.id !== params.id || !current.tracks.length) return;
    const ids = current.tracks.slice(0, warmTrackCount(current.tracks.length)).map((track) => track.track_id);
    onCleanup(player.warmCollection(ids));
  });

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
      toast.showToast(translate('uiPlaylistUpdated'));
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
      toast.showToast(translate('uiPlaylistDeleted'));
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
    toast.showToast(translate('uiRemoved', [title]));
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

  const toggleSelection = (id: string) => {
    const next = new Set(selected());
    if (next.has(id)) next.delete(id);
    else if (next.size < 100) next.add(id);
    setSelected(next);
  };

  const applyBatch = async (remove: string[], insert: PlaylistTrack[], version?: string) => {
    const current = detail();
    const csrf = auth.csrfToken();
    if (!current || !csrf || busy()) return;
    setBusy(true);
    try {
      await applyPlaylistBatch(current.id, version ?? current.updated_at, remove, insert, csrf);
      const next = await fetchPlaylistDetail(current.id);
      if (params.id !== current.id) return;
      setDetail(next);
      const removed = current.tracks.filter((entry) => remove.includes(entry.entry_id));
      setUndo(removed.length ? { id: current.id, version: next.updated_at, tracks: removed } : undefined);
      setSelected(new Set<string>());
      setImportPreview(undefined);
      void musicData.refreshPlaylists();
    } catch (error) {
      toast.showToast(t('authError'));
      if (error instanceof ApiError && error.status === 409 && params.id === current.id) {
        setUndo(undefined);
        await load(current.id);
      }
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    const playlist = detail();
    const user = auth.user()?.id;
    if (!playlist || !user || busy()) return;
    const controller = new AbortController();
    downloadController = controller;
    setBusy(true);
    setDownloadStatus(t('working'));
    try {
      await saveOffline(user, playlist, controller.signal, (done, total) => setDownloadStatus(`${done}/${total}`));
      setDownloadStatus(t('downloadReady'));
    } catch {
      setDownloadStatus(controller.signal.aborted ? '' : t('offlineUnavailable'));
    } finally {
      downloadController = undefined;
      setBusy(false);
    }
  };

  const previewImport = async (event: Event & { currentTarget: HTMLInputElement }) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    const current = detail();
    if (!file || !current || busy()) return;
    setBusy(true);
    try {
      const preview = await matchM3u(file, current.tracks);
      if (params.id === current.id) setImportPreview(preview);
    } catch {
      toast.showToast(t('m3uError'));
    } finally {
      setBusy(false);
    }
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
        <SkeletonDetailPage kind="playlist" showAlbumCol label={translate('uiLoadingPlaylist')} />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title={translate('uiPlaylistUnavailable')}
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
                alt={translate('uiCover', [pl().name])}
                size={240}
                priority="high"
                class="h-40 w-40 rounded-2xl shadow-[var(--color-shadow-lg)] sm:h-48 sm:w-48"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <p class="text-xs font-medium text-[var(--color-text-muted)]">{translate('uiPlaylist2')}</p>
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
                  {pl().tracks.length} {pl().tracks.length === 1 ? translate('uiTrack') : translate('uiTracks2')}
                </p>
              </div>
            </section>

            <div class="flex min-w-0 flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
              <div class="mobile-control-row flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  aria-label={t('playAll')}
                  disabled={filteredEntries().length === 0}
                  onClick={handlePlayAll}
                  class="touch-target pressable inline-flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.32),0_8px_20px_oklch(20%_0.06_200/0.28)] hover:opacity-92 disabled:opacity-45"
                >
                  <PlayIcon class="h-6 w-6 translate-x-[1px]" />
                </button>
                <Button
                  variant="secondary"
                  class="max-md:w-32 max-md:px-2.5"
                  onClick={handleShuffle}
                  disabled={filteredEntries().length === 0}
                >
                  <ShuffleIcon class="h-4 w-4" />
                  <span>{t('uiShuffle')}</span>
                </Button>
                <Button class="max-md:w-20 max-md:px-2" variant="ghost" onClick={() => setEditOpen(true)}>
                  <EditIcon class="h-4 w-4" />
                  <span>{translate('uiEdit')}</span>
                </Button>
                <Button class="max-md:w-20 max-md:px-2" variant="ghost" onClick={() => setDeleteOpen(true)}>
                  <TrashIcon class="h-4 w-4" />
                  <span>{translate('uiDelete')}</span>
                </Button>
              </div>

              <Show when={pl().tracks.length > 1}>
                <div class="mobile-control-row flex flex-wrap items-center gap-2">
                  <div class="relative">
                    <SearchIcon class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-muted)]" />
                    <input
                      type="search"
                      aria-label={translate('uiFilterPlaylistTracks')}
                      value={filterText()}
                      onInput={(e) => setFilterText(e.currentTarget.value)}
                      placeholder={translate('uiFilterTracks')}
                      class="glass-pill h-9 w-32 rounded-full min-[390px]:w-44 pr-3 pl-8 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] sm:w-48"
                    />
                  </div>
                  <select
                    aria-label={t('uiSortPlaylistTracks')}
                    value={sortBy()}
                    onChange={(e) => setSortBy(e.currentTarget.value as PlaylistSort)}
                    class="glass-pill h-9 cursor-pointer rounded-full px-3 text-xs font-medium text-[var(--color-text)] max-md:w-32 max-md:px-2.5"
                  >
                    <option value="custom">{t('uiCustomOrder')}</option>
                    <option value="title">{t('uiTitleAZ')}</option>
                    <option value="artist">{translate('uiArtistAZ')}</option>
                    <option value="duration">{t('uiDuration')}</option>
                  </select>
                  <Show when={canReorder()}>
                    <button
                      type="button"
                      aria-pressed={reorderMode()}
                      onClick={() => setReorderMode((prev) => !prev)}
                      class={`pressable inline-flex h-9 w-28 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold sm:hidden ${
                        reorderMode()
                          ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                          : 'glass-pill text-[var(--color-text)]'
                      }`}
                    >
                      <ArrowUpDownIcon class="h-3.5 w-3.5" />
                      <span>{reorderMode() ? translate('uiDone') : translate('uiEditOrder')}</span>
                    </button>
                  </Show>
                </div>
              </Show>
            </div>

            <SpokenControls playlist={pl()} refresh={async () => {
              await load(pl().id);
              await musicData.refreshPlaylists();
            }} />
            <div class="mobile-control-row flex flex-wrap gap-2 max-md:[&>button]:w-28 max-md:[&>button]:px-2">
              <Button size="sm" aria-pressed={selecting()} onClick={() => {
                setSelecting(!selecting());
                setSelected(new Set<string>());
              }}>{t('selectTracks')}</Button>
              <Button size="sm" disabled={busy()} onClick={() => m3uInput?.click()}>{t('importM3u')}</Button>
              <Button size="sm" disabled={!pl().tracks.length} onClick={() => downloadM3u(pl())}>{t('exportM3u')}</Button>
              <Button size="sm" disabled={busy() || !pl().tracks.length} onClick={() => void download()}>{t('downloadPlaylist')}</Button>
              <Show when={downloadStatus()}><span role="status" class="flex items-center text-sm">{downloadStatus()}</span></Show>
              <A href="/downloads" class="inline-flex min-h-9 items-center px-2 text-sm text-[var(--color-accent)]">{t('downloads')}</A>
              <SharePlaylist id={pl().id} />
              <input ref={m3uInput} type="file" accept=".m3u,.m3u8" class="hidden" onChange={(event) => void previewImport(event)} />
              <Show when={selecting() && selected().size > 0}>
                <Button size="sm" disabled={busy()} onClick={() => void applyBatch([...selected()], [])}>
                  {t('removeSelected')} ({selected().size})
                </Button>
                <Button size="sm" onClick={() => {
                  for (const track of pl().tracks) {
                    if (selected().has(track.entry_id)) player.addToQueue({ ...track, id: track.track_id });
                  }
                  setSelected(new Set<string>());
                }}>{t('queueSelected')}</Button>
              </Show>
              <Show when={undo()?.id === pl().id && undo()}>{(operation) => (
                <Button size="sm" disabled={busy()} onClick={() => void applyBatch([], operation().tracks, operation().version)}>{t('undo')}</Button>
              )}</Show>
            </div>
            <Show when={importPreview()}>{(preview) => (
              <ModalDialog open title={t('importM3u')} onClose={() => setImportPreview(undefined)}>
                <div class="grid gap-3">
                  <p>{t('m3uMatched')} {preview().tracks.length} · {t('m3uDuplicates')} {preview().duplicates}</p>
                  <p>{t('m3uUnmatched')} {preview().unmatched.length}</p>
                  <ul class="max-h-40 overflow-auto break-all text-sm">
                    {preview().unmatched.map((name) => <li>{name}</li>)}
                  </ul>
                  <Button variant="primary" disabled={busy() || !preview().tracks.length}
                    onClick={() => void applyBatch([], preview().tracks)}>{t('save')}</Button>
                </div>
              </ModalDialog>
            )}</Show>

            <Show
              when={pl().tracks.length > 0}
              fallback={
                <StateView
                  kind="empty"
                  title={t('uiThisPlaylistIsEmpty')}
                  description={translate('uiUseTheButtonOrMenuOnAny')}
                />
              }
            >
              <Show
                when={filteredEntries().length > 0}
                fallback={
                  <StateView
                    kind="empty"
                    title={t('uiNoMatchingTracks')}
                    description={translate('uiNothingInThisPlaylistMatched', [filterText().trim()])}
                  />
                }
              >
                <div class="rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2 sm:p-3">
                  <div
                    aria-hidden="true"
                    class="hidden grid-cols-[auto_minmax(0,2fr)_minmax(0,1.2fr)_auto] items-center gap-3 border-b border-[var(--color-glass-border)]/60 px-2 pb-2 text-xs font-medium text-[var(--color-text-muted)] md:grid"
                  >
                    <span class="w-12 text-center">#</span>
                    <span>{t('uiTitle')}</span>
                    <span>{t('uiAlbum')}</span>
                    <span class="flex w-56 items-center justify-end pr-28">
                      <ClockIcon class="h-3.5 w-3.5" />
                    </span>
                  </div>

                  <VirtualCollection as="ol" items={filteredEntries()} class="mt-1 flex flex-col gap-0.5">
                    {(entry, idx) => (
                      <TrackRow
                        track={{
                          id: entry.track_id,
                          spoken_playlist_id: pl().kind && pl().kind !== 'music' ? pl().id : undefined,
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
                        extraMenuActions={[
                          ...(canReorder() && idx() > 0
                            ? [{
                                id: 'move-up',
                                label: t('uiMoveUp', [entry.title || entry.track_id]),
                                icon: <ChevronUpIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
                                onSelect: () => void commitReorder(idx(), idx() - 1),
                              }]
                            : []),
                          ...(canReorder() && idx() < pl().tracks.length - 1
                            ? [{
                                id: 'move-down',
                                label: t('uiMoveDown', [entry.title || entry.track_id]),
                                icon: <ChevronDownIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
                                onSelect: () => void commitReorder(idx(), idx() + 1),
                              }]
                            : []),
                          {
                            id: 'remove-from-playlist',
                            label: t('crudRemoveFromPlaylist'),
                            danger: true,
                            icon: <TrashIcon class="h-4 w-4 shrink-0" />,
                            onSelect: () => void handleRemoveEntry(entry.entry_id, entry.title || entry.track_id),
                          },
                        ]}
                        draggable={canReorder() && !selecting()}
                        dragOver={dragOverIdx() === idx() && dragFromIdx() !== idx()}
                        leadingHandle={
                          <Show when={canReorder() && !selecting()} fallback={
                            <Show when={selecting()}>
                              <input type="checkbox" aria-label={`${t('selectTracks')} ${entry.title || entry.track_id}`}
                                checked={selected().has(entry.entry_id)} onClick={(event) => event.stopPropagation()}
                                onChange={() => toggleSelection(entry.entry_id)} />
                            </Show>
                          }>
                            <span
                              aria-hidden="true"
                              title={translate('uiDragToReorder')}
                              class="hidden cursor-grab text-[var(--color-text-muted)]/60 hover:text-[var(--color-text)] sm:inline-flex"
                            >
                              <GripVerticalIcon class="h-3.5 w-3.5" />
                            </span>
                          </Show>
                        }
                        onDragStart={(e) => {
                          if (!canReorder() || selecting()) return;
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
                                aria-label={translate('uiMoveUp', [entry.title])}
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
                                aria-label={translate('uiMoveDown', [entry.title])}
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
                              aria-label={translate('uiRemoveFromPlaylist', [entry.title])}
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
                  </VirtualCollection>
                </div>
              </Show>
            </Show>
          </>
        )}
      </Show>

      <ModalDialog open={editOpen()} title={t('uiEditPlaylist')} onClose={() => setEditOpen(false)}>
        <form onSubmit={(e) => void handleSaveEdit(e)} class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <label for="edit-pl-name" class="text-sm font-medium text-[var(--color-text)]">
              {t('uiName')}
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
              {t('uiDescription')}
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
          <div class="mobile-control-row flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy() || !editName().trim()}>
              {translate('uiSaveChanges')}
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={deleteOpen()} title={translate('uiDeletePlaylist2')} onClose={() => setDeleteOpen(false)}>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-[var(--color-text-muted)]">
            {translate('deletePlaylistLead')}{' '}
            <strong class="text-[var(--color-text)]">{detail()?.name}</strong> {translate('deletePlaylistTail')}
          </p>
          <div class="mobile-control-row flex justify-end gap-2">
            <Button variant="secondary" autofocus onClick={() => setDeleteOpen(false)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" disabled={busy()} onClick={() => void handleDelete()}>
              {t('uiDeletePlaylist')}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
