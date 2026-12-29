import { For, Show, createResource } from 'solid-js';
import { Button } from '../../components/Button';
import { language, t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { usePlayer } from '../player/playerContext';
import { listOffline, removeOffline } from './offlineDownloads';

export function OfflineDownloadsPage() {
  const auth = useAuth();
  const player = usePlayer();
  const [downloads, { refetch }] = createResource(() => auth.user()?.id, listOffline);
  return (
    <section class="motion-stage-in grid gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('downloads')}</h1>
      <Show when={downloads.error}><p role="alert">{t('offlineUnavailable')}</p></Show>
      <Show when={!downloads.error}>
        <For each={downloads()} fallback={<p>{downloads.loading ? t('working') : t('noDownloads')}</p>}>
          {(playlist) => (
            <article class="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
              <div class="min-w-0">
                <h2 class="break-all font-semibold">{playlist.name}</h2>
                <p class="text-sm text-[var(--color-text-muted)]">{playlist.tracks.length} · {new Intl.NumberFormat(language(), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(playlist.bytes / 1_000_000)}</p>
              </div>
              <div class="flex gap-2">
                <Button variant="primary" onClick={() => {
                  const list = playlist.tracks.map((entry) => ({ ...entry, id: entry.track_id }));
                  if (list[0]) player.playTrack(list[0], list);
                }}>{t('playAll')}</Button>
                <Button onClick={() => {
                  const user = auth.user()?.id;
                  if (user) void removeOffline(user, playlist.id).then(() => refetch());
                }}>{t('deleteDownload')}</Button>
              </div>
            </article>
          )}
        </For>
      </Show>
    </section>
  );
}
