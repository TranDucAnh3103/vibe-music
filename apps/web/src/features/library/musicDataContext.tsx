import { t } from '../../lib/i18n';
import {
  createContext,
  createEffect,
  createSignal,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { useAuth } from '../auth/authContext';
import { useToast } from '../../components/ToastContext';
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
  isFavorite: (trackId: string) => boolean;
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
  const bumpLibraryVersion = () => setLibraryVersion((v) => v + 1);

  const syncFavorites = (items: FavoriteTrack[]) => {
    setFavorites(items);
    setFavSet(new Set(items.map((f) => f.track_id)));
  };

  const refreshFavorites = async () => {
    if (auth.status() !== 'authenticated') return;
    try {
      const items = await fetchFavorites();
      syncFavorites(items);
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
      syncFavorites([]);
      setPlaylists([]);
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
        isFavorite,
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

export function useMusicData(): MusicDataContextValue {
  const ctx = useContext(MusicDataContext);
  if (!ctx) {
    throw new Error('useMusicData must be used inside <MusicDataProvider>.');
  }
  return ctx;
}
