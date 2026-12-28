import { ErrorBoundary } from 'solid-js';
import { Route, Router } from '@solidjs/router';
import { AuthProvider } from '../features/auth/authContext';
import { ToastProvider } from '../components/ToastContext';
import { LoginPage } from '../features/auth/LoginPage';
import { MusicDataProvider } from '../features/library/musicDataContext';
import { LibraryPage } from '../features/library/LibraryPage';
import { AlbumDetailPage } from '../features/library/AlbumDetailPage';
import { ArtistDetailPage } from '../features/library/ArtistDetailPage';
import { SearchPage } from '../features/library/SearchPage';
import { FavoritesPage } from '../features/playlists/FavoritesPage';
import { PlaylistsPage } from '../features/playlists/PlaylistsPage';
import { PlaylistDetailPage } from '../features/playlists/PlaylistDetailPage';
import { PlayerProvider } from '../features/player/playerContext';
import { QueuePage } from '../features/player/QueuePage';
import { ImportPage } from '../features/import/ImportPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { Layout } from './Layout';
import { HomePage } from './HomePage';
import { HealthPage } from './HealthPage';
import { NotFoundPage } from './NotFoundPage';
import { StateView } from '../components/StateView';

export function App() {
  return (
    <ErrorBoundary
      fallback={(err, reset) => (
        <main class="mx-auto flex min-h-screen max-w-2xl items-center px-4 py-12">
          <StateView
            kind="error"
            title="Application crashed"
            description={
              err instanceof Error
                ? err.message
                : 'An unexpected rendering error occurred. Try reloading the view.'
            }
            onRetry={reset}
          />
        </main>
      )}
    >
      <AuthProvider>
        <ToastProvider>
          <MusicDataProvider>
            <PlayerProvider>
              <Router root={Layout}>
                <Route path="/" component={HomePage} />
                <Route path="/login" component={LoginPage} />
                <Route path="/library" component={LibraryPage} />
                <Route path="/albums/:id" component={AlbumDetailPage} />
                <Route path="/artists/:id" component={ArtistDetailPage} />
                <Route path="/search" component={SearchPage} />
                <Route path="/favorites" component={FavoritesPage} />
                <Route path="/playlists" component={PlaylistsPage} />
                <Route path="/playlists/:id" component={PlaylistDetailPage} />
                <Route path="/queue" component={QueuePage} />
                <Route path="/import" component={ImportPage} />
                <Route path="/settings" component={SettingsPage} />
                <Route path="/health" component={HealthPage} />
                <Route path="*paramName" component={NotFoundPage} />
              </Router>
            </PlayerProvider>
          </MusicDataProvider>
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
