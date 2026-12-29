import { For, Show, createResource, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { useToast } from '../../components/ToastContext';
import { apiJson } from '../../lib/http';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { MediaCard } from './MediaCard';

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
  const [collections, { refetch }] = createResource(() => auth.user()?.id, loadCollections);
  return (
    <section class="motion-stage-in grid gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('savedCollections')}</h1>
      <Show when={collections.loading}><StateView kind="loading" title={t('working')} description="" /></Show>
      <Show when={collections.error}><StateView kind="error" title={t('loadFailed')} description="" onRetry={() => void refetch()} /></Show>
      <Show when={!collections.loading && !collections.error}>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]">
          <For each={collections()} fallback={<p class="col-span-full text-sm text-[var(--color-text-muted)]">{t('savedEmpty')}</p>}>
            {(item) => <MediaCard href={`/${item.kind}s/${encodeURIComponent(item.id)}`} title={item.name}
              subtitle={item.subtitle} coverArtId={item.cover_art_id} variant={item.kind} />}
          </For>
        </div>
      </Show>
    </section>
  );
}
