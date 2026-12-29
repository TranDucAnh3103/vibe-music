import { For, Show, createResource, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { apiJson } from '../../lib/http';
import { formatDuration } from '../../lib/format';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { MediaCard } from '../library/MediaCard';
import { useMusicData } from '../library/musicDataContext';
import { usePlayer } from '../player/playerContext';
import type { PlaylistDetail } from './playlistsApi';

type Kind = NonNullable<PlaylistDetail['kind']>;

export function SpokenControls(props: { playlist: PlaylistDetail; refresh: () => Promise<void> }) {
  const auth = useAuth();
  const player = usePlayer();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal(false);
  const endpoint = () => `/api/v1/playlists/${encodeURIComponent(props.playlist.id)}/spoken`;
  const [progress] = createResource(() => props.playlist.kind && props.playlist.kind !== 'music' ? endpoint() : undefined, (url) =>
    apiJson<{ resume: { track: { track_id: string }; position_sec: number } | null }>(url).then((data) => data.resume));

  async function setKind(kind: Kind) {
    const csrfToken = auth.csrfToken();
    if (!csrfToken || busy()) return;
    setBusy(true);
    setError(false);
    try {
      await apiJson(endpoint(), { method: 'PUT', csrfToken, body: { kind } });
      await props.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const resume = () => {
    if (progress.error) return;
    const saved = progress();
    const list = props.playlist.tracks.map((track) => ({ ...track, id: track.track_id, spoken_playlist_id: props.playlist.id }));
    const track = list.find((entry) => entry.id === saved?.track.track_id) ?? list[0];
    if (track) player.playTrack(track, list, saved?.position_sec);
  };

  return (
    <div class="grid min-w-0 gap-2">
      <div class="mobile-control-row flex flex-wrap items-center gap-3">
        <label class="flex items-center gap-2 text-sm">
          {t('playlistKind')}
          <select aria-label={t('playlistTypeLabel')} class="form-input" value={props.playlist.kind ?? 'music'} disabled={busy()}
            onChange={(event) => void setKind(event.currentTarget.value as Kind)}>
            <option value="music">{t('musicPlaylist')}</option>
            <option value="audiobook">{t('audiobook')}</option>
            <option value="podcast">{t('podcast')}</option>
          </select>
        </label>
        <Show when={!progress.error && progress()}>
          {(entry) => <Button size="sm" variant="primary" onClick={resume}>
            {t('continueListening')} · {formatDuration(entry().position_sec)}
          </Button>}
        </Show>
      </div>
      <Show when={error()}><p role="alert">{t('authError')}</p></Show>
    </div>
  );
}

export function SpokenLibraryPage() {
  const music = useMusicData();
  const shows = () => music.playlists().filter((playlist) => playlist.kind === 'audiobook' || playlist.kind === 'podcast');
  return (
    <section class="motion-stage-in grid gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('spokenLibrary')}</h1>
      <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <For each={shows()} fallback={<p class="col-span-full text-sm text-[var(--color-text-muted)]">{t('emptySpoken')}</p>}>
          {(show) => (
            <MediaCard
              href={`/playlists/${encodeURIComponent(show.id)}`}
              title={show.name}
              subtitle={`${t(show.kind === 'audiobook' ? 'audiobook' : 'podcast')} · ${show.track_count}`}
              coverArtId={show.cover_art_id}
              variant="playlist"
            />
          )}
        </For>
      </div>
    </section>
  );
}
