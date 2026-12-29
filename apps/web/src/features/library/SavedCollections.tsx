import { For, Show, createResource, createSignal } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { Button } from '../../components/Button';
import { DiscIcon, EditIcon, TrashIcon, UserIcon } from '../../components/Icons';
import { SkeletonMediaGrid } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { useToast } from '../../components/ToastContext';
import { apiJson } from '../../lib/http';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { MediaCard } from './MediaCard';
import { useMusicData } from './musicDataContext';
import { useTrackMenu, type CustomMenuAction } from './TrackContextMenu';

interface Collection {
  id: string;
  name: string;
  kind: 'album' | 'artist';
  subtitle: string;
  cover_art_id: string;
}

async function loadCollections() {
  const result = await apiJson<{ collections: Collection[] }>('/api/v1/collections');
  return result.collections ?? [];
}

export function SaveCollectionButton(props: { item: Collection }) {
  const auth = useAuth();
  const toast = useToast();
  const [collections, { mutate }] = createResource(() => auth.user()?.id, loadCollections);
  const [busy, setBusy] = createSignal(false);
  const current = () => collections.error ? [] : collections() ?? [];
  const saved = () => current().some((item) => item.kind === props.item.kind && item.id === props.item.id);
  const label = () => props.item.kind === 'artist'
    ? t(saved() ? 'unfollowArtist' : 'followArtist')
    : t(saved() ? 'removeAlbum' : 'saveAlbum');

  async function toggle() {
    const csrfToken = auth.csrfToken();
    const userId = auth.user()?.id;
    if (!csrfToken || busy()) return;
    const item = props.item;
    const remove = saved();
    setBusy(true);
    try {
      await apiJson(`/api/v1/collections/${item.kind}/${encodeURIComponent(item.id)}`, {
        method: remove ? 'DELETE' : 'PUT', csrfToken, ...(remove ? {} : { body: item }),
      });
      if (auth.user()?.id !== userId) return;
      mutate(remove ? current().filter((entry) => entry.id !== item.id || entry.kind !== item.kind) : [item, ...current()]);
    } catch {
      toast.showToast(t('authError'));
    } finally {
      setBusy(false);
    }
  }

  return <Button size="sm" aria-pressed={saved()} disabled={busy() || collections.loading}
    onClick={() => void toggle()}>{label()}</Button>;
}

export function SavedCollectionsPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const musicData = useMusicData();
  const trackMenu = useTrackMenu();
  const toast = useToast();
  const isAdmin = () => auth.user()?.role === 'admin';
  const [collections, { refetch, mutate }] = createResource(
    () => [auth.user()?.id, musicData.libraryVersion()] as const,
    ([uid]) => (uid ? loadCollections() : Promise.resolve([])),
  );

  const removeSaved = async (item: Collection) => {
    const csrfToken = auth.csrfToken();
    if (!csrfToken) return;
    try {
      await apiJson(`/api/v1/collections/${item.kind}/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        csrfToken,
      });
      mutate((prev) => (prev ?? []).filter((entry) => entry.id !== item.id || entry.kind !== item.kind));
      toast.showToast(t('uiRemoved', [item.name]));
    } catch {
      toast.showToast({ tone: 'error', message: t('authError') });
    }
  };

  const itemMenuActions = (item: Collection): CustomMenuAction[] => {
    const href = `/${item.kind}s/${encodeURIComponent(item.id)}`;
    const actions: CustomMenuAction[] = [
      {
        id: 'open',
        label: t('crudOpen'),
        icon: item.kind === 'artist'
          ? <UserIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
          : <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => navigate(href),
      },
      {
        id: 'remove-saved',
        label: t('crudRemoveSaved'),
        danger: !isAdmin(),
        icon: <TrashIcon class="h-4 w-4 shrink-0" />,
        onSelect: () => void removeSaved(item),
      },
    ];
    if (isAdmin()) {
      if (item.kind === 'album') {
        const album = { id: item.id, name: item.name, artist: item.subtitle, cover_art_id: item.cover_art_id, song_count: 0, duration_sec: 0 };
        actions.push(
          {
            id: 'edit-album',
            label: t('crudEditAlbum'),
            dividerBefore: true,
            icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
            onSelect: () => trackMenu.openEditAlbum(album),
          },
          {
            id: 'delete-album',
            label: t('crudDeleteAlbum'),
            danger: true,
            icon: <TrashIcon class="h-4 w-4 shrink-0" />,
            onSelect: () => trackMenu.openDeleteAlbum(album),
          },
        );
      } else {
        const artist = { id: item.id, name: item.name, cover_art_id: item.cover_art_id, album_count: 0 };
        actions.push(
          {
            id: 'edit-artist',
            label: t('crudEditArtist'),
            dividerBefore: true,
            icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
            onSelect: () => trackMenu.openEditArtist(artist),
          },
          {
            id: 'delete-artist',
            label: t('crudDeleteArtist'),
            danger: true,
            icon: <TrashIcon class="h-4 w-4 shrink-0" />,
            onSelect: () => trackMenu.openDeleteArtist(artist),
          },
        );
      }
    }
    return actions;
  };

  const visibleCollections = () =>
    (collections() ?? []).filter((item) =>
      item.kind === 'album' ? !musicData.isAlbumDeleted(item.id) : !musicData.isArtistDeleted(item.id),
    );

  return (
    <section class="motion-stage-in grid gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('savedCollections')}</h1>
      <Show when={collections.loading}><SkeletonMediaGrid label={t('working')} count={8} /></Show>
      <Show when={collections.error}><StateView kind="error" title={t('loadFailed')} description="" onRetry={() => void refetch()} /></Show>
      <Show when={!collections.loading && !collections.error}>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]">
          <For each={visibleCollections()} fallback={<p class="col-span-full text-sm text-[var(--color-text-muted)]">{t('savedEmpty')}</p>}>
            {(item) => <MediaCard href={`/${item.kind}s/${encodeURIComponent(item.id)}`} title={item.name}
              subtitle={item.subtitle} coverArtId={item.cover_art_id} variant={item.kind}
              menuActions={() => itemMenuActions(item)} />}
          </For>
        </div>
      </Show>
    </section>
  );
}
