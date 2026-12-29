import { For, Show, createResource, createSignal, onCleanup } from 'solid-js';
import { Button } from '../../components/Button';
import { CoverCollage } from '../../components/CoverCollage';
import { SkeletonCardRows } from '../../components/Skeleton';
import { MoreHorizontalIcon, PlayIcon, TrashIcon } from '../../components/Icons';
import { useToast } from '../../components/ToastContext';
import { language, t } from '../../lib/i18n';
import { createLongPress } from '../../lib/longPress';
import { useAuth } from '../auth/authContext';
import { coverArtUrl } from '../library/libraryApi';
import { ConfirmDeleteDialog } from '../library/LibraryCrudDialogs';
import { useTrackMenu, type CustomMenuAction } from '../library/TrackContextMenu';
import { usePlayer } from '../player/playerContext';
import { listOffline, removeOffline } from './offlineDownloads';

type OfflinePlaylist = Awaited<ReturnType<typeof listOffline>>[number];

export function OfflineDownloadsPage() {
  const auth = useAuth();
  const player = usePlayer();
  const toast = useToast();
  const trackMenu = useTrackMenu();
  const [downloads, { refetch }] = createResource(() => auth.user()?.id, listOffline);
  const [deleteTarget, setDeleteTarget] = createSignal<OfflinePlaylist | null>(null);
  const [deleteBusy, setDeleteBusy] = createSignal(false);

  const playOffline = (playlist: OfflinePlaylist) => {
    const list = playlist.tracks.map((entry) => ({ ...entry, id: entry.track_id }));
    if (list[0]) player.playTrack(list[0], list);
  };

  const confirmDelete = async () => {
    const target = deleteTarget();
    const user = auth.user()?.id;
    if (!target || !user || deleteBusy()) return;
    setDeleteBusy(true);
    try {
      await removeOffline(user, target.id);
      setDeleteTarget(null);
      toast.showToast(t('uiRemoved', [target.name]));
      await refetch();
    } catch {
      toast.showToast({ tone: 'error', message: t('offlineUnavailable') });
    } finally {
      setDeleteBusy(false);
    }
  };

  const menuActions = (playlist: OfflinePlaylist): CustomMenuAction[] => [
    {
      id: 'play',
      label: t('playAll'),
      icon: <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
      onSelect: () => playOffline(playlist),
    },
    {
      id: 'delete-offline',
      label: t('deleteDownload'),
      danger: true,
      dividerBefore: true,
      icon: <TrashIcon class="h-4 w-4 shrink-0" />,
      onSelect: () => {
        setDeleteTarget(playlist);
      },
    },
  ];

  return (
    <section class="motion-stage-in grid gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('downloads')}</h1>
      <Show when={downloads.error}><p role="alert">{t('offlineUnavailable')}</p></Show>
      <Show when={!downloads.error}>
        <Show
          when={!downloads.loading}
          fallback={<SkeletonCardRows label={t('working')} rows={3} />}
        >
          <For each={downloads()} fallback={<p>{t('noDownloads')}</p>}>
          {(playlist) => {
            const lp = createLongPress({
              onOpen: (pos) =>
                trackMenu.openActionMenu(
                  {
                    title: playlist.name,
                    subtitle: `${playlist.tracks.length} · ${new Intl.NumberFormat(language(), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(playlist.bytes / 1_000_000)}`,
                  },
                  menuActions(playlist),
                  pos,
                ),
            });
            onCleanup(() => lp.dispose());
            return (
              <article
                class="glass-panel long-press-target flex flex-wrap items-center justify-between gap-3 rounded-xl p-4"
                onContextMenu={lp.onContextMenu}
                onPointerDown={lp.onPointerDown}
                onPointerMove={lp.onPointerMove}
                onPointerUp={lp.onPointerUp}
                onPointerCancel={lp.onPointerCancel}
              >
                <div class="flex min-w-0 items-center gap-3.5">
                  <CoverCollage
                    urls={playlist.tracks
                      .map((tr) => coverArtUrl(tr.cover_art_id, 160))
                      .filter((u): u is string => Boolean(u))}
                    alt={playlist.name}
                    size={56}
                    class="h-14 w-14 rounded-xl"
                  />
                  <div class="min-w-0">
                    <h2 class="truncate font-semibold">{playlist.name}</h2>
                    <p class="tabular-nums text-sm text-[var(--color-text-muted)]">{playlist.tracks.length} · {new Intl.NumberFormat(language(), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(playlist.bytes / 1_000_000)}</p>
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  <Button variant="primary" onClick={() => playOffline(playlist)}>{t('playAll')}</Button>
                  <Button onClick={() => setDeleteTarget(playlist)}>{t('deleteDownload')}</Button>
                  <button
                    type="button"
                    aria-label={t('uiMoreOptionsFor', [playlist.name])}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      trackMenu.openActionMenu(
                        { title: playlist.name },
                        menuActions(playlist),
                        { x: rect.left - 180, y: rect.bottom + 6 },
                      );
                    }}
                    class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                  >
                    <MoreHorizontalIcon class="h-4 w-4" />
                  </button>
                </div>
              </article>
            );
          }}
          </For>
        </Show>
      </Show>
      <ConfirmDeleteDialog
        open={!!deleteTarget()}
        title={t('deleteDownload')}
        description={t('crudConfirmDeleteOffline', [deleteTarget()?.name ?? ''])}
        confirmLabel={t('deleteDownload')}
        busy={deleteBusy()}
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </section>
  );
}
