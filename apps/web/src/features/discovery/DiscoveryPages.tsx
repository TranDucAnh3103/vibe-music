import { A } from '@solidjs/router';
import { For, Show, createMemo, createResource, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { useAuth } from '../auth/authContext';
import { TrackRow } from '../library/TrackRow';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { fetchHistory } from '../playlists/playlistsApi';
import { loadDailyMix, playable } from './dailyMix';
import { language, t } from '../../lib/i18n';

export function DailyMixPage() {
  const auth = useAuth();
  const player = usePlayer();
  const [tracks, { refetch }] = createResource(() => auth.user()?.id, loadDailyMix);
  const queue = () => tracks.error ? [] : tracks() ?? [];
  return (
    <section class="motion-stage-in mx-auto grid w-full max-w-4xl gap-4">
      <div class="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('dailyMix')}</h1>
        <Button variant="primary" disabled={!queue().length} onClick={() => {
          const first = queue()[0];
          if (first) player.playTrack(first, queue());
        }}>{t('playAll')}</Button>
      </div>
      <Show when={tracks.loading}><StateView kind="loading" title={t('working')} description="" /></Show>
      <Show when={tracks.error}><StateView kind="error" title={t('loadFailed')} description="" onRetry={() => void refetch()} /></Show>
      <Show when={!tracks.loading && !tracks.error}><TrackList tracks={queue()} /></Show>
    </section>
  );
}

function TrackList(props: { tracks: PlayableTrack[] }) {
  return (
    <ol class="glass-panel grid gap-1 rounded-2xl p-3">
      <For each={props.tracks} fallback={<li class="p-3 text-sm text-[var(--color-text-muted)]">{t('noTracks')}</li>}>
        {(track, index) => <TrackRow track={track} index={index()} queueContext={props.tracks} showCover showAlbumCol />}
      </For>
    </ol>
  );
}

async function allHistory() {
  const entries = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const batch = await fetchHistory(100, offset);
    entries.push(...batch);
    if (batch.length < 100) break;
  }
  return [...new Map(entries.map((entry) => [entry.id, entry])).values()];
}

export function ListeningHistoryPage() {
  const auth = useAuth();
  const [history, { refetch }] = createResource(() => auth.user()?.id, allHistory);
  const [date, setDate] = createSignal('');
  const dayKey = (raw: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' }).format(new Date(raw));
  const dates = createMemo(() => [...new Set((history.error ? [] : history() ?? []).map((entry) => dayKey(entry.played_at)))]);
  const days = () => date() ? dates().filter((key) => key === date()) : dates();
  const byDay = createMemo(() => {
    const days = new Map<string, PlayableTrack[]>();
    for (const entry of (history.error ? [] : history() ?? [])) {
      const key = dayKey(entry.played_at);
      const tracks = days.get(key) ?? [];
      tracks.push(playable(entry));
      days.set(key, tracks);
    }
    return days;
  });
  const displayDate = (key: string) => new Intl.DateTimeFormat(language(), { dateStyle: 'long' }).format(new Date(`${key}T12:00:00`));
  return (
    <section class="motion-stage-in mx-auto grid w-full max-w-4xl gap-4">
      <div class="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('history')}</h1>
        <select aria-label={t('historyDate')} class="form-input" value={date()} onChange={(event) => setDate(event.currentTarget.value)}>
          <option value="">{t('allDates')}</option>
          <For each={dates()}>{(key) => <option value={key}>{displayDate(key)}</option>}</For>
        </select>
      </div>
      <Show when={history.loading}><StateView kind="loading" title={t('working')} description="" /></Show>
      <Show when={history.error}><StateView kind="error" title={t('loadFailed')} description="" onRetry={() => void refetch()} /></Show>
      <Show when={!history.loading && !history.error}>
        <For each={days()} fallback={
          <div class="flex flex-col items-start gap-3">
            <p>{t('emptyHistory')}</p>
            <A href="/library" class="text-[var(--color-accent)]">{t('library')}</A>
          </div>
        }>{(key) => (
          <section class="grid gap-2">
            <h2 class="px-1 font-semibold">{displayDate(key)}</h2>
            <TrackList tracks={byDay().get(key) ?? []} />
          </section>
        )}</For>
      </Show>
    </section>
  );
}
