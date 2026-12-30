import { A } from '@solidjs/router';
import { For, Show, createMemo, createResource, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { TrashIcon } from '../../components/Icons';
import { SkeletonTrackList } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { useToast } from '../../components/ToastContext';
import { useAuth } from '../auth/authContext';
import { ConfirmDeleteDialog } from '../library/LibraryCrudDialogs';
import { useMusicData } from '../library/musicDataContext';
import { TrackRow } from '../library/TrackRow';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { clearHistory, dedupeHistory, deleteHistoryEntry, fetchHistoryPage, type HistoryEntry } from '../playlists/playlistsApi';
import { loadDailyMix, playable } from './dailyMix';
import { language, t } from '../../lib/i18n';

export function DailyMixPage() {
  const auth = useAuth();
  const musicData = useMusicData();
  const player = usePlayer();
  const [tracks, { refetch }] = createResource(
    () => [auth.user()?.id, musicData.libraryVersion()] as const,
    ([uid]) => (uid ? loadDailyMix(uid) : Promise.resolve([])),
  );
  const queue = () =>
    (tracks.error ? [] : tracks() ?? []).filter(
      (tr) => !musicData.isTrackDeleted(tr.id, tr.album_id),
    );
  return (
    <section class="motion-stage-in mx-auto grid w-full max-w-4xl gap-4">
      <div class="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('dailyMix')}</h1>
        <Button variant="primary" disabled={!queue().length} onClick={() => {
          const first = queue()[0];
          if (first) player.playTrack(first, queue());
        }}>{t('playAll')}</Button>
      </div>
      <Show when={tracks.loading}><SkeletonTrackList label={t('working')} rows={7} showAlbumCol /></Show>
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
  for (let offset = 0; offset < 500;) {
    const page = await fetchHistoryPage(100, offset);
    entries.push(...page.history);
    if (page.nextOffset - offset < 100) break;
    offset = page.nextOffset;
  }
  return dedupeHistory(entries);
}

export function ListeningHistoryPage() {
  const auth = useAuth();
  const musicData = useMusicData();
  const toast = useToast();
  const [history, { refetch, mutate }] = createResource(
    () => [auth.user()?.id, musicData.libraryVersion()] as const,
    ([uid]) => (uid ? allHistory() : Promise.resolve([])),
  );
  const [date, setDate] = createSignal('');
  const [clearOpen, setClearOpen] = createSignal(false);
  const [clearBusy, setClearBusy] = createSignal(false);
  const dayKey = (raw: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' }).format(new Date(raw));
  const visibleHistory = createMemo(() =>
    (history.error ? [] : history() ?? []).filter(
      (entry) => !musicData.isTrackDeleted(entry.track_id, entry.album_id),
    ),
  );
  const dates = createMemo(() => [...new Set(visibleHistory().map((entry) => dayKey(entry.played_at)))]);
  const days = () => date() ? dates().filter((key) => key === date()) : dates();
  const byDay = createMemo(() => {
    const map = new Map<string, { entry: HistoryEntry; track: PlayableTrack }[]>();
    for (const entry of visibleHistory()) {
      const key = dayKey(entry.played_at);
      const list = map.get(key) ?? [];
      list.push({ entry, track: playable(entry) });
      map.set(key, list);
    }
    return map;
  });
  const displayDate = (key: string) => new Intl.DateTimeFormat(language(), { dateStyle: 'long' }).format(new Date(`${key}T12:00:00`));

  const handleRemoveEntry = async (entry: HistoryEntry) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    try {
      await deleteHistoryEntry(entry.id, csrf);
      mutate((prev) => (prev ?? []).filter((item) => item.id !== entry.id));
      toast.showToast(t('uiRemoved', [entry.title || entry.track_id]));
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('authError') });
    }
  };

  const handleClearAll = async () => {
    const csrf = auth.csrfToken();
    if (!csrf || clearBusy()) return;
    setClearBusy(true);
    try {
      await clearHistory(csrf);
      mutate([]);
      setDate('');
      setClearOpen(false);
      toast.showToast(t('uiRemoved', [t('history')]));
    } catch (error) {
      toast.showToast({ tone: 'error', message: error instanceof Error ? error.message : t('authError') });
    } finally {
      setClearBusy(false);
    }
  };

  return (
    <section class="motion-stage-in mx-auto grid w-full max-w-4xl gap-4">
      <div class="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('history')}</h1>
        <div class="flex flex-wrap items-center gap-2">
          <select aria-label={t('historyDate')} class="form-input" value={date()} onChange={(event) => setDate(event.currentTarget.value)}>
            <option value="">{t('allDates')}</option>
            <For each={dates()}>{(key) => <option value={key}>{displayDate(key)}</option>}</For>
          </select>
          <Show when={(history()?.length ?? 0) > 0}>
            <Button variant="ghost" size="sm" onClick={() => setClearOpen(true)}>
              <TrashIcon class="h-4 w-4" />
              <span>{t('crudClearHistory')}</span>
            </Button>
          </Show>
        </div>
      </div>
      <Show when={history.loading}><SkeletonTrackList label={t('working')} rows={7} showAlbumCol /></Show>
      <Show when={history.error}><StateView kind="error" title={t('loadFailed')} description="" onRetry={() => void refetch()} /></Show>
      <Show when={!history.loading && !history.error}>
        <For each={days()} fallback={
          <div class="flex flex-col items-start gap-3">
            <p>{t('emptyHistory')}</p>
            <A href="/library" class="text-[var(--color-accent)]">{t('library')}</A>
          </div>
        }>{(key) => {
          const dayItems = () => byDay().get(key) ?? [];
          const dayTracks = () => dayItems().map((x) => x.track);
          return (
            <section class="grid gap-2">
              <h2 class="px-1 font-semibold">{displayDate(key)}</h2>
              <ol class="glass-panel grid gap-1 rounded-2xl p-3">
                <For each={dayItems()}>
                  {({ entry, track }, index) => (
                    <TrackRow
                      track={track}
                      index={index()}
                      queueContext={dayTracks()}
                      showCover
                      showAlbumCol
                      extraMenuActions={[
                        {
                          id: 'remove-history',
                          label: t('crudRemoveFromHistory'),
                          danger: true,
                          icon: <TrashIcon class="h-4 w-4 shrink-0" />,
                          onSelect: () => void handleRemoveEntry(entry),
                        },
                      ]}
                    />
                  )}
                </For>
              </ol>
            </section>
          );
        }}</For>
      </Show>
      <ConfirmDeleteDialog
        open={clearOpen()}
        title={t('crudClearHistory')}
        description={t('crudClearHistoryConfirm')}
        confirmLabel={t('crudClearHistory')}
        busy={clearBusy()}
        onConfirm={handleClearAll}
        onClose={() => setClearOpen(false)}
      />
    </section>
  );
}
