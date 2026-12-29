import { t } from '../../lib/i18n';
import {
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { useAuth } from '../auth/authContext';
import { useToast } from '../../components/ToastContext';
import type { ImportJob } from '../import/importApi';
import { createImportCatalogSync } from './importCatalogSync';
import {
  addFavorite,
  createPlaylist,
  fetchFavorites,
  fetchPlaylists,
  removeFavorite,
  type FavoriteTrack,
  type Playlist,
  type TrackSnapshot,
} from '../playlists/playlistsApi';

export interface MusicDataContextValue {
  favorites: Accessor<FavoriteTrack[]>;
  playlists: Accessor<Playlist[]>;
  libraryVersion: Accessor<number>;
  bumpLibraryVersion: () => void;
  refreshAfterLibraryMutation: () => void;
  observeImportJobs: (jobs: readonly ImportJob[], submitted?: boolean) => void;
  markTracksDeleted: (trackIds: readonly string[]) => void;
  isFavorite: (trackId: string) => boolean;
  isTrackDeleted: (trackId: string, albumId?: string | undefined) => boolean;
  isAlbumDeleted: (albumId: string) => boolean;
  isArtistDeleted: (artistId: string) => boolean;
  markTrackDeleted: (trackId: string) => void;
  markAlbumDeleted: (albumId: string, trackIds?: readonly string[]) => void;
  markArtistDeleted: (artistId: string, albumIds?: readonly string[], trackIds?: readonly string[]) => void;
  toggleFavorite: (track: TrackSnapshot) => Promise<void>;
  refreshFavorites: () => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  quickCreatePlaylist: (name: string, description?: string) => Promise<Playlist>;
}

const MusicDataContext = createContext<MusicDataContextValue>();

export function MusicDataProvider(props: { children: JSX.Element }) {
  const auth = useAuth();
  const toast = useToast();
  const [favorites, setFavorites] = createSignal<FavoriteTrack[]>([]);
  const [playlists, setPlaylists] = createSignal<Playlist[]>([]);
  const [favSet, setFavSet] = createSignal<Set<string>>(new Set());
  const [libraryVersion, setLibraryVersion] = createSignal(0);
  const [deletedTrackIds, setDeletedTrackIds] = createSignal<Set<string>>(new Set());
  const [deletedAlbumIds, setDeletedAlbumIds] = createSignal<Set<string>>(new Set());
  const [deletedArtistIds, setDeletedArtistIds] = createSignal<Set<string>>(new Set());

  let resyncTimer: number | undefined;
  onCleanup(() => {
    if (resyncTimer !== undefined) window.clearTimeout(resyncTimer);
  });

  const bumpLibraryVersion = () => setLibraryVersion((v) => v + 1);
  const importSync = createImportCatalogSync(bumpLibraryVersion);
  onCleanup(importSync.reset);

  const clearDailyMixCache = () => {
    const uid = auth.user()?.id;
    if (!uid || typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(`vibe-daily-mix:${uid}`);
    } catch {
      // Ignore storage restrictions.
    }
  };

  // Re-sync after Gonic's 5s scan watcher finishes removing deleted files from its index.
  const scheduleSettledResync = () => {
    if (resyncTimer !== undefined) window.clearTimeout(resyncTimer);
    resyncTimer = window.setTimeout(() => {
      resyncTimer = undefined;
      bumpLibraryVersion();
    }, 5500);
  };

  const refreshAfterLibraryMutation = () => {
    bumpLibraryVersion();
    scheduleSettledResync();
  };

  const syncFavorites = (items: FavoriteTrack[]) => {
    setFavorites(items);
    setFavSet(new Set(items.map((f) => f.track_id)));
  };

  const isTrackDeleted = (trackId: string, albumId?: string | undefined) =>
    deletedTrackIds().has(trackId) || (!!albumId && deletedAlbumIds().has(albumId));

  const isAlbumDeleted = (albumId: string) => deletedAlbumIds().has(albumId);
  const isArtistDeleted = (artistId: string) => deletedArtistIds().has(artistId);

  const markTracksDeleted = (trackIds: readonly string[]) => {
    if (trackIds.length === 0) return;
    const removed = new Set(trackIds);
    setDeletedTrackIds((prev) => {
      const next = new Set(prev);
      for (const id of removed) next.add(id);
      return next;
    });
    syncFavorites(favorites().filter((f) => !removed.has(f.track_id)));
    clearDailyMixCache();
    bumpLibraryVersion();
    scheduleSettledResync();
  };
  const markTrackDeleted = (trackId: string) => markTracksDeleted([trackId]);

  const markAlbumDeleted = (albumId: string, trackIds: readonly string[] = []) => {
    setDeletedAlbumIds((prev) => {
      const next = new Set(prev);
      next.add(albumId);
      return next;
    });
    if (trackIds.length > 0) {
      setDeletedTrackIds((prev) => {
        const next = new Set(prev);
        for (const id of trackIds) next.add(id);
        return next;
      });
    }
    const idSet = new Set(trackIds);
    syncFavorites(favorites().filter((f) => f.album_id !== albumId && !idSet.has(f.track_id)));
    clearDailyMixCache();
    bumpLibraryVersion();
    scheduleSettledResync();
  };

  const markArtistDeleted = (
    artistId: string,
    albumIds: readonly string[] = [],
    trackIds: readonly string[] = [],
  ) => {
    setDeletedArtistIds((prev) => {
      const next = new Set(prev);
      next.add(artistId);
      return next;
    });
    if (albumIds.length > 0) {
      setDeletedAlbumIds((prev) => {
        const next = new Set(prev);
        for (const id of albumIds) next.add(id);
        return next;
      });
    }
    if (trackIds.length > 0) {
      setDeletedTrackIds((prev) => {
        const next = new Set(prev);
        for (const id of trackIds) next.add(id);
        return next;
      });
    }
    const alSet = new Set(albumIds);
    const trSet = new Set(trackIds);
    syncFavorites(favorites().filter((f) => !(f.album_id && alSet.has(f.album_id)) && !trSet.has(f.track_id)));
    clearDailyMixCache();
    bumpLibraryVersion();
    scheduleSettledResync();
  };

  const refreshFavorites = async () => {
    if (auth.status() !== 'authenticated') return;
    try {
      const items = await fetchFavorites();
      syncFavorites(items.filter((f) => !isTrackDeleted(f.track_id, f.album_id)));
    } catch {
      // Surface errors on dedicated pages; keep shell stable.
    }
  };

  const refreshPlaylists = async () => {
    if (auth.status() !== 'authenticated') return;
    try {
      const items = await fetchPlaylists();
      setPlaylists(items);
    } catch {
      // Keep shell stable.
    }
  };

  createEffect(() => {
    const st = auth.status();
    if (st === 'authenticated') {
      void refreshFavorites();
      void refreshPlaylists();
    } else if (st === 'unauthenticated') {
      importSync.reset();
      syncFavorites([]);
      setPlaylists([]);
      setDeletedTrackIds(new Set<string>());
      setDeletedAlbumIds(new Set<string>());
      setDeletedArtistIds(new Set<string>());
      if (resyncTimer !== undefined) {
        window.clearTimeout(resyncTimer);
        resyncTimer = undefined;
      }
    }
  });

  const isFavorite = (trackId: string) => favSet().has(trackId);

  const toggleFavorite = async (track: TrackSnapshot) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    if (isFavorite(track.track_id)) {
      const next = favorites().filter((f) => f.track_id !== track.track_id);
      syncFavorites(next);
      toast.showToast(t('uiRemovedFromFavorites', [track.title]));
      try {
        await removeFavorite(track.track_id, csrf);
      } catch {
        await refreshFavorites();
        toast.showToast({ message: 'Failed to update Favorites.', tone: 'error' });
      }
    } else {
      const optimistic: FavoriteTrack = { ...track, created_at: new Date().toISOString() };
      syncFavorites([optimistic, ...favorites()]);
      toast.showToast(t('uiSavedToFavorites', [track.title]));
      try {
        await addFavorite(track, csrf);
      } catch {
        await refreshFavorites();
        toast.showToast({ message: 'Failed to save to Favorites.', tone: 'error' });
      }
    }
  };

  const quickCreatePlaylist = async (name: string, description = ''): Promise<Playlist> => {
    const csrf = auth.csrfToken();
    if (!csrf) {
      throw new Error('Authentication required.');
    }
    const created = await createPlaylist(name, description, csrf);
    setPlaylists((prev) => [created, ...prev]);
    return created;
  };

  return (
    <MusicDataContext.Provider
      value={{
        favorites,
        playlists,
        libraryVersion,
        bumpLibraryVersion,
        refreshAfterLibraryMutation,
        observeImportJobs: importSync.observe,
        markTracksDeleted,
        isFavorite,
        isTrackDeleted,
        isAlbumDeleted,
        isArtistDeleted,
        markTrackDeleted,
        markAlbumDeleted,
        markArtistDeleted,
        toggleFavorite,
        refreshFavorites,
        refreshPlaylists,
        quickCreatePlaylist,
      }}
    >
      {props.children}
    </MusicDataContext.Provider>
  );
}

export function useOptionalMusicData(): MusicDataContextValue | undefined {
  return useContext(MusicDataContext);
}

export function useMusicData(): MusicDataContextValue {
  const ctx = useContext(MusicDataContext);
  if (!ctx) {
    throw new Error('useMusicData must be used inside <MusicDataProvider>.');
  }
  return ctx;
}
