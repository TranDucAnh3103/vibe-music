import { t } from '../../lib/i18n';
import { createExitPresence } from '../../lib/motion';
import {
  For,
  Show,
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  useContext,
  type JSX,
} from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { CoverArt } from '../../components/CoverArt';
import { useToast } from '../../components/ToastContext';
import {
  CopyIcon,
  DiscIcon,
  EditIcon,
  HeartFilledIcon,
  HeartIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
  RadioIcon,
  TrashIcon,
  UserIcon,
  XIcon,
} from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { metadataText, albumLinkId, coverArtUrl, deleteAlbum, deleteArtist, deleteTrack, type Album, type Artist } from './libraryApi';
import { ConfirmDeleteDialog, EditAlbumDialog, EditArtistDialog, EditTrackDialog } from './LibraryCrudDialogs';
import { relatedTracks } from './relatedTracks';
import { useMusicData } from './musicDataContext';

export interface CustomMenuAction {
  id: string;
  label: string;
  icon?: JSX.Element;
  danger?: boolean | undefined;
  dividerBefore?: boolean | undefined;
  onSelect: () => void | Promise<void>;
}

interface MenuState {
  title: string;
  subtitle?: string | undefined;
  coverArtId?: string | undefined;
  roundCover?: boolean | undefined;
  actions: CustomMenuAction[];
  x: number;
  y: number;
}

export interface TrackMenuContextValue {
  openTrackMenu: (
    track: PlayableTrack,
    position: { x: number; y: number },
    queueContext?: PlayableTrack[],
    extraActions?: CustomMenuAction[],
  ) => void;
  openActionMenu: (
    meta: { title: string; subtitle?: string | undefined; coverArtId?: string | undefined; roundCover?: boolean | undefined },
    actions: CustomMenuAction[],
    position: { x: number; y: number },
  ) => void;
  openAddToPlaylist: (track: PlayableTrack) => void;
  openEditTrack: (track: PlayableTrack, onDone?: () => void) => void;
  openDeleteTrack: (track: PlayableTrack, onDone?: () => void) => void;
  openEditAlbum: (album: Album, onDone?: () => void) => void;
  openDeleteAlbum: (album: Album, onDone?: () => void) => void;
  openEditArtist: (artist: Artist, onDone?: () => void) => void;
  openDeleteArtist: (artist: Artist, onDone?: () => void) => void;
}

const TrackMenuContext = createContext<TrackMenuContextValue>();

/**
 * Global Liquid Glass action menu opened via desktop right-click, mobile long-press,
 * or "..." overflow button. Renders a viewport-clamped floating menu on desktop and
 * a thumb-friendly bottom sheet on mobile (< 640px).
 */
export function TrackMenuProvider(props: { children: JSX.Element }) {
  const auth = useAuth();
  const player = usePlayer();
  const musicData = useMusicData();
  const toast = useToast();
  const navigate = useNavigate();

  const [menu, setMenu] = createSignal<MenuState | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  const [editTrackState, setEditTrackState] = createSignal<{ item: PlayableTrack; onDone?: (() => void) | undefined } | null>(null);
  const [deleteTrackState, setDeleteTrackState] = createSignal<{ item: PlayableTrack; onDone?: (() => void) | undefined } | null>(null);
  const [editAlbumState, setEditAlbumState] = createSignal<{ item: Album; onDone?: (() => void) | undefined } | null>(null);
  const [deleteAlbumState, setDeleteAlbumState] = createSignal<{ item: Album; onDone?: (() => void) | undefined } | null>(null);
  const [editArtistState, setEditArtistState] = createSignal<{ item: Artist; onDone?: (() => void) | undefined } | null>(null);
  const [deleteArtistState, setDeleteArtistState] = createSignal<{ item: Artist; onDone?: (() => void) | undefined } | null>(null);
  const [deleteBusy, setDeleteBusy] = createSignal(false);

  const presence = createExitPresence(menu);
  let menuRef: HTMLDivElement | undefined;
  let opener: HTMLElement | null = null;

  const isAdmin = () => auth.user()?.role === 'admin';

  const close = () => {
    if (menuRef?.contains(document.activeElement)) opener?.focus({ preventScroll: true });
    setMenu(null);
  };

  const openActionMenu: TrackMenuContextValue['openActionMenu'] = (meta, actions, position) => {
    if (actions.length === 0) return;
    const menuW = 248;
    const estH = Math.min(440, 28 + actions.length * 40);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const x = Math.max(8, Math.min(position.x, vw - menuW - 8));
    const y = Math.max(8, Math.min(position.y, vh - estH - 8));
    if (!menuRef?.contains(document.activeElement)) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setMenu({
      title: meta.title,
      subtitle: meta.subtitle,
      coverArtId: meta.coverArtId,
      roundCover: meta.roundCover,
      actions,
      x,
      y,
    });
  };

  const handleCopy = async (track: PlayableTrack) => {
    const text = `${track.title} — ${track.artist || 'Unknown artist'}${
      track.album ? ` (${track.album})` : ''
    }`;
    try {
      await navigator.clipboard.writeText(text);
      toast.showToast(t('uiCopiedTrackInfo'));
    } catch {
      toast.showToast({ message: 'Clipboard unavailable', tone: 'warn' });
    }
  };

  const handleTrackRadio = async (track: PlayableTrack) => {
    try {
      const radio = [track, ...await relatedTracks(track)];
      player.playTrack(track, radio);
      toast.showToast(t('uiStartedRadioFromTracks', [track.title, radio.length]));
    } catch {
      player.playTrack(track);
      toast.showToast({ message: 'Could not expand radio queue right now.', tone: 'warn' });
    }
  };

  const openTrackMenu: TrackMenuContextValue['openTrackMenu'] = (
    track,
    position,
    queueContext,
    extraActions = [],
  ) => {
    const liked = musicData.isFavorite(track.id);
    const actions: CustomMenuAction[] = [
      {
        id: 'play',
        label: t('uiPlayNow'),
        icon: <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
        onSelect: () => player.playTrack(track, queueContext),
      },
      {
        id: 'play-next',
        label: t('uiPlayNext'),
        icon: <QueueIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => {
          player.playNext(track);
          toast.showToast(t('uiPlayingNext', [track.title]));
        },
      },
      {
        id: 'add-queue',
        label: t('uiAddToQueue'),
        icon: <PlusIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => {
          player.addToQueue(track);
          toast.showToast(t('uiAddedToQueue', [track.title]));
        },
      },
      {
        id: 'radio',
        label: t('uiStartTrackRadio'),
        icon: <RadioIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
        onSelect: () => void handleTrackRadio(track),
      },
      {
        id: 'favorite',
        label: liked ? t('uiRemoveFromFavorites') : t('uiSaveToFavorites'),
        dividerBefore: true,
        icon: liked
          ? <HeartFilledIcon class="h-4 w-4 shrink-0 text-[var(--color-accent-warm)]" />
          : <HeartIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () =>
          void musicData.toggleFavorite({
            track_id: track.id,
            title: track.title,
            artist: track.artist,
            album: track.album,
            album_id: track.album_id,
            cover_art_id: track.cover_art_id,
            duration_sec: track.duration_sec,
          }),
      },
      {
        id: 'add-playlist',
        label: t('uiAddToPlaylist'),
        icon: <PlusIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => setPlaylistTarget(track),
      },
    ];

    if (extraActions.length > 0) {
      actions.push(...extraActions.map((a, idx) => (idx === 0 ? { ...a, dividerBefore: true } : a)));
    }

    const linkedAlbum = albumLinkId(track);
    if (linkedAlbum) {
      actions.push({
        id: 'go-album',
        label: t('uiGoToAlbum'),
        dividerBefore: true,
        icon: <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(`/albums/${encodeURIComponent(linkedAlbum)}`),
      });
    }
    const credits = track.artists?.length
      ? track.artists
      : track.artist_id && track.artist.trim().toLowerCase() !== 'various artists'
        ? [{ id: track.artist_id, name: track.artist }]
        : [];
    credits.forEach((credit, index) => {
      actions.push({
        id: `go-artist-${credit.id}`,
        label: credits.length === 1 ? t('crudGoToArtist') : t('artistGoToCredit', [credit.name]),
        dividerBefore: !linkedAlbum && index === 0,
        icon: <UserIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(`/artists/${encodeURIComponent(credit.id)}`),
      });
    });
    actions.push({
      id: 'copy',
      label: t('uiCopyTrackInfo'),
      dividerBefore: !linkedAlbum && credits.length === 0,
      icon: <CopyIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
      onSelect: () => void handleCopy(track),
    });

    if (isAdmin()) {
      actions.push(
        {
          id: 'edit-track',
          label: t('crudEditTrack'),
          dividerBefore: true,
          icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
          onSelect: () => {
            setEditTrackState({ item: track });
          },
        },
        {
          id: 'delete-track',
          label: t('crudDeleteTrack'),
          danger: true,
          icon: <TrashIcon class="h-4 w-4 shrink-0" />,
          onSelect: () => {
            setDeleteTrackState({ item: track });
          },
        },
      );
    }

    openActionMenu(
      {
        title: track.title,
        subtitle: metadataText(track.artist),
        coverArtId: track.cover_art_id,
      },
      actions,
      position,
    );
  };

  createEffect(() => {
    if (!menu()) return;
    const focusTimer = window.setTimeout(() => {
      menuRef?.querySelector<HTMLButtonElement>('button[role="menuitem"]')?.focus({ preventScroll: true });
    }, 0);

    const onDown = (e: MouseEvent) => {
      if (menuRef && !menuRef.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (!menuRef) return;
      const items = Array.from(menuRef.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'));
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    const openedAt = performance.now();
    const onScroll = () => {
      if (window.innerWidth < 640) return;
      if (performance.now() - openedAt < 180) return;
      close();
    };

    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    onCleanup(() => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    });
  });

  const confirmDeleteTrack = async () => {
    const target = deleteTrackState();
    const csrf = auth.csrfToken();
    if (!target || !csrf || deleteBusy()) return;
    setDeleteBusy(true);
    try {
      await deleteTrack(target.item.id, csrf);
      player.purgeTracks([target.item.id]);
      musicData.markTrackDeleted(target.item.id);
      toast.showToast(t('crudTrackDeleted', [target.item.title]));
      await Promise.allSettled([musicData.refreshFavorites(), musicData.refreshPlaylists()]);
      target.onDone?.();
      setDeleteTrackState(null);
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('authError') });
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmDeleteAlbum = async () => {
    const target = deleteAlbumState();
    const csrf = auth.csrfToken();
    if (!target || !csrf || deleteBusy()) return;
    setDeleteBusy(true);
    try {
      await deleteAlbum(target.item.id, csrf);
      player.purgeTracks([], [target.item.id]);
      musicData.markAlbumDeleted(target.item.id);
      toast.showToast(t('crudAlbumDeleted', [target.item.name]));
      await Promise.allSettled([musicData.refreshFavorites(), musicData.refreshPlaylists()]);
      target.onDone?.();
      setDeleteAlbumState(null);
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('authError') });
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmDeleteArtist = async () => {
    const target = deleteArtistState();
    const csrf = auth.csrfToken();
    if (!target || !csrf || deleteBusy()) return;
    setDeleteBusy(true);
    try {
      await deleteArtist(target.item.id, csrf);
      player.purgeTracks([], [], [target.item.id]);
      musicData.markArtistDeleted(target.item.id);
      toast.showToast(t('crudArtistDeleted', [target.item.name]));
      await Promise.allSettled([musicData.refreshFavorites(), musicData.refreshPlaylists()]);
      target.onDone?.();
      setDeleteArtistState(null);
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('authError') });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <TrackMenuContext.Provider
      value={{
        openTrackMenu,
        openActionMenu,
        openAddToPlaylist: (tr) => setPlaylistTarget(tr),
        openEditTrack: (item, onDone) => setEditTrackState({ item, onDone }),
        openDeleteTrack: (item, onDone) => setDeleteTrackState({ item, onDone }),
        openEditAlbum: (item, onDone) => setEditAlbumState({ item, onDone }),
        openDeleteAlbum: (item, onDone) => setDeleteAlbumState({ item, onDone }),
        openEditArtist: (item, onDone) => setEditArtistState({ item, onDone }),
        openDeleteArtist: (item, onDone) => setDeleteArtistState({ item, onDone }),
      }}
    >
      {props.children}

      <Show when={presence.value()}>
        {(m) => (
          <>
            {/* Mobile backdrop for bottom-sheet action drawer */}
            <div
              aria-hidden="true"
              onClick={close}
              class="action-sheet-backdrop fixed inset-0 z-50 sm:hidden"
            />
            <div
              ref={menuRef}
              role="menu"
              inert={presence.leaving()}
              aria-hidden={presence.leaving() ? 'true' : undefined}
              data-leaving={presence.leaving() ? 'true' : undefined}
              aria-label={t('uiActionsFor', [m().title])}
              class="context-menu action-sheet glass-floating fixed flex flex-col gap-0.5 text-sm text-[var(--color-text)]"
              style={{ '--menu-x': `${m().x}px`, '--menu-y': `${m().y}px` }}
            >
              {/* Mobile sheet header */}
              <div class="mb-1 flex items-center gap-3 border-b border-[var(--color-glass-border)]/70 px-2 pb-2.5 sm:hidden">
                <CoverArt
                  src={coverArtUrl(m().coverArtId, 96)}
                  alt={m().title}
                  size={44}
                  class={`h-11 w-11 shrink-0 ${m().roundCover ? 'rounded-full' : 'rounded-xl'}`}
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold text-[var(--color-text)]">{m().title}</p>
                  <Show when={m().subtitle}>
                    <p class="truncate text-xs text-[var(--color-text-muted)]">{m().subtitle}</p>
                  </Show>
                </div>
                <button
                  type="button"
                  aria-label={t('cancel')}
                  onClick={close}
                  class="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)]"
                >
                  <XIcon class="h-4 w-4" />
                </button>
              </div>

              <For each={m().actions}>
                {(action) => (
                  <>
                    <Show when={action.dividerBefore}>
                      <hr aria-hidden="true" class="my-1 border-[var(--color-glass-border)]/70" />
                    </Show>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        close();
                        void action.onSelect();
                      }}
                      class={`flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors sm:min-h-0 ${
                        action.danger
                          ? 'text-[var(--color-status-error-fg)] hover:bg-[var(--color-status-error-bg)] focus-visible:bg-[var(--color-status-error-bg)]'
                          : 'hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]'
                      }`}
                    >
                      {action.icon}
                      <span class="truncate">{action.label}</span>
                    </button>
                  </>
                )}
              </For>
            </div>
          </>
        )}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
      <EditTrackDialog
        track={editTrackState()?.item ?? null}
        onSaved={editTrackState()?.onDone}
        onClose={() => setEditTrackState(null)}
      />
      <ConfirmDeleteDialog
        open={!!deleteTrackState()}
        title={t('crudDeleteTrack')}
        description={t('crudDeleteTrackConfirm', [deleteTrackState()?.item.title ?? ''])}
        confirmLabel={t('crudDeleteTrack')}
        busy={deleteBusy()}
        onConfirm={confirmDeleteTrack}
        onClose={() => setDeleteTrackState(null)}
      />
      <EditAlbumDialog
        album={editAlbumState()?.item ?? null}
        onSaved={editAlbumState()?.onDone}
        onClose={() => setEditAlbumState(null)}
      />
      <ConfirmDeleteDialog
        open={!!deleteAlbumState()}
        title={t('crudDeleteAlbum')}
        description={t('crudDeleteAlbumConfirm', [deleteAlbumState()?.item.name ?? ''])}
        confirmLabel={t('crudDeleteAlbum')}
        busy={deleteBusy()}
        onConfirm={confirmDeleteAlbum}
        onClose={() => setDeleteAlbumState(null)}
      />
      <EditArtistDialog
        artist={editArtistState()?.item ?? null}
        onSaved={editArtistState()?.onDone}
        onClose={() => setEditArtistState(null)}
      />
      <ConfirmDeleteDialog
        open={!!deleteArtistState()}
        title={t('crudDeleteArtist')}
        description={t('crudDeleteArtistConfirm', [deleteArtistState()?.item.name ?? ''])}
        confirmLabel={t('crudDeleteArtist')}
        busy={deleteBusy()}
        onConfirm={confirmDeleteArtist}
        onClose={() => setDeleteArtistState(null)}
      />
    </TrackMenuContext.Provider>
  );
}

export function useTrackMenu(): TrackMenuContextValue {
  const ctx = useContext(TrackMenuContext);
  if (!ctx) {
    throw new Error('useTrackMenu must be used inside <TrackMenuProvider>.');
  }
  return ctx;
}

export function useOptionalTrackMenu(): TrackMenuContextValue | undefined {
  return useContext(TrackMenuContext);
}
