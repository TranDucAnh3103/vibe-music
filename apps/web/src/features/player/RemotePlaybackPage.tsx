import { For, Show, createEffect, createResource, createSignal, onCleanup } from 'solid-js';
import { Button } from '../../components/Button';
import { apiJson } from '../../lib/http';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { usePlayer } from './playerContext';
import type { RemoteAction, RemoteDevice } from './remotePlayback';

export function RemotePlaybackPage() {
  const player = usePlayer();
  const auth = useAuth();
  const [error, setError] = createSignal(false);
  const [handoffSent, setHandoffSent] = createSignal(false);
  const [devices, { refetch }] = createResource(() => auth.csrfToken(), () =>
    apiJson<{ devices: RemoteDevice[] }>('/api/v1/remote').then((result) => result.devices));
  createEffect(() => {
    if (!auth.csrfToken()) return;
    const timer = window.setInterval(() => void refetch(), 4000);
    onCleanup(() => window.clearInterval(timer));
  });

  const send = async (device: string, action: RemoteAction) => {
    const csrfToken = auth.csrfToken();
    if (!csrfToken) return;
    setError(false);
    setHandoffSent(false);
    try {
      await apiJson(`/api/v1/remote/${encodeURIComponent(device)}`, { method: 'POST', csrfToken, body: action });
      if (action.command === 'handoff') setHandoffSent(true);
    } catch {
      setError(true);
    }
  };

  const handoff = (device: string) => {
    const track = player.currentTrack();
    if (track) void send(device, { command: 'handoff', track_id: track.id, position_sec: player.currentTime() });
  };

  return (
    <section class="motion-stage-in grid max-w-3xl gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('remotePlayback')}</h1>
      <div class="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
        <label class="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={player.remoteEnabled()} disabled={!auth.csrfToken()}
            onChange={(event) => player.setRemoteEnabled(event.currentTarget.checked)} />
          {t('enableRemote')}
        </label>
        <Button disabled={!player.currentTrack()} onClick={() => {
          setError(false);
          void player.cast().catch(() => setError(true));
        }}>{t('cast')}</Button>
      </div>
      <Show when={error() || player.remoteError() || devices.error}><p role="alert">{t('remoteError')}</p></Show>
      <Show when={handoffSent()}><p role="status">{t('remoteHandoffSent')}</p></Show>
      <Show when={!devices.error}>
        <For each={(devices() ?? []).filter((device) => device.id !== player.remoteId())}
          fallback={<p class="text-sm text-[var(--color-text-muted)]">{t('noRemote')}</p>}>
          {(device) => (
            <div class="glass-panel grid gap-2 rounded-xl p-4">
              <h2 class="font-semibold">{device.name}</h2>
              <p class="text-sm">{device.track}</p>
              <div class="mobile-control-row flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void send(device.id, { command: 'previous' })}>{t('previousTrack')}</Button>
                <Button size="sm" onClick={() => void send(device.id, { command: device.playing ? 'pause' : 'play' })}>{t(device.playing ? 'pauseTrack' : 'playTrack')}</Button>
                <Button size="sm" onClick={() => void send(device.id, { command: 'next' })}>{t('nextTrack')}</Button>
                <Button size="sm" variant="primary" disabled={!player.currentTrack()} onClick={() => handoff(device.id)}>{t('remoteHandoff')}</Button>
              </div>
            </div>
          )}
        </For>
      </Show>
    </section>
  );
}
