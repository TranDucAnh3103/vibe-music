import { A, useParams } from '@solidjs/router';
import { For, Show, createResource, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { ModalDialog } from '../../components/ModalDialog';
import { SkeletonDetailPage, SkeletonMediaGrid } from '../../components/Skeleton';
import { apiJson } from '../../lib/http';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { MediaCard } from '../library/MediaCard';
import { TrackRow } from '../library/TrackRow';
import { usePlayer } from '../player/playerContext';
import { editSharedPlaylist, fetchSharedPlaylist, fetchSharedPlaylists } from './playlistsApi';

interface Share {
  id: string;
  username: string;
  can_edit: boolean;
}

export function SharePlaylist(props: { id: string }) {
  const auth = useAuth();
  const [open, setOpen] = createSignal(false);
  const base = () => `/api/v1/playlists/${encodeURIComponent(props.id)}/shares`;
  const [shares, { refetch }] = createResource(() => open() ? base() : undefined, (url) =>
    apiJson<{ shares: Share[] }>(url).then((data) => data.shares));
  const [username, setUsername] = createSignal('');
  const [canEdit, setCanEdit] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal(false);

  const update = async (user?: Share, permission?: boolean) => {
    const token = auth.csrfToken();
    if (!token || busy()) return;
    setBusy(true);
    setError(false);
    try {
      if (user && permission === undefined) {
        await apiJson(`${base()}/${encodeURIComponent(user.id)}`, { method: 'DELETE', csrfToken: token });
      } else {
        await apiJson(base(), {
          method: 'POST', csrfToken: token,
          body: { username: user?.username ?? username().trim(), can_edit: permission ?? canEdit() },
        });
        if (!user) {
          setUsername('');
          setCanEdit(false);
        }
      }
      await refetch();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>{t('sharePlaylist')}</Button>
      <Show when={open()}>
        <ModalDialog open title={t('sharePlaylist')} onClose={() => setOpen(false)}>
          <form class="grid gap-3" onSubmit={(event) => { event.preventDefault(); void update(); }}>
            <label class="grid gap-1.5 text-sm">
              {t('username')}
              <input type="text" required maxlength={32} class="form-input" value={username()}
                onInput={(event) => setUsername(event.currentTarget.value)} />
            </label>
            <label class="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={canEdit()} onChange={(event) => setCanEdit(event.currentTarget.checked)} />
              {t('shareCanEdit')}
            </label>
            <Button variant="primary" type="submit" disabled={busy()}>{t('sharePlaylist')}</Button>
          </form>
          <Show when={error() || shares.error}><p role="alert" class="mt-2">{t('shareFailed')}</p></Show>
          <Show when={!shares.error}>
            <ul class="mt-3 grid gap-1">
              <For each={shares()}>{(user) => (
                <li class="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span class="break-all">{user.username}</span>
                  <div class="mobile-control-row flex items-center gap-2">
                    <label class="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={user.can_edit} disabled={busy()} onChange={(event) => {
                        const requested = event.currentTarget.checked;
                        event.currentTarget.checked = user.can_edit;
                        void update(user, requested);
                      }} />
                      {t('shareCanEdit')}
                    </label>
                    <Button size="sm" disabled={busy()} onClick={() => void update(user)}>{t('revokeShare')}</Button>
                  </div>
                </li>
              )}</For>
            </ul>
          </Show>
        </ModalDialog>
      </Show>
    </>
  );
}

export function SharedPlaylistsPage() {
  const auth = useAuth();
  const [items] = createResource(() => auth.user()?.id, fetchSharedPlaylists);
  return (
    <section class="motion-stage-in grid gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{t('sharedPlaylists')}</h1>
      <Show when={items.error}><p role="alert">{t('loadFailed')}</p></Show>
      <Show when={!items.error}>
        <Show
          when={!items.loading}
          fallback={<SkeletonMediaGrid label={t('working')} count={6} />}
        >
          <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <For each={items()} fallback={<p class="col-span-full">{t('noSharedPlaylists')}</p>}>
              {(item) => (
                <MediaCard
                  href={`/shared-playlists/${encodeURIComponent(item.id)}`}
                  title={item.name}
                  subtitle={`${item.owner} · ${t(item.can_edit ? 'shareCanEdit' : 'shareViewOnly')}`}
                  coverArtId={item.cover_art_id}
                  variant="playlist"
                />
              )}
            </For>
          </div>
        </Show>
      </Show>
    </section>
  );
}

export function SharedPlaylistDetailPage() {
  const params = useParams();
  const player = usePlayer();
  const auth = useAuth();
  const [detail, { refetch }] = createResource(() => params.id, fetchSharedPlaylist);
  const [editing, setEditing] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal(false);
  const tracks = () => detail.error ? [] : (detail()?.tracks ?? []).map((track) => ({ ...track, id: track.track_id }));
  const remove = async (entry: string) => {
    const current = detail();
    const token = auth.csrfToken();
    if (!current?.can_edit || !token || busy()) return;
    setBusy(true);
    setError(false);
    try {
      await editSharedPlaylist(current.id, current.updated_at, [entry], [], token);
    } catch {
      setError(true);
    } finally {
      await refetch();
      setBusy(false);
    }
  };
  return (
    <section class="motion-stage-in grid gap-4">
      <A href="/shared-playlists" class="text-[var(--color-accent)]">{t('sharedPlaylists')}</A>
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold">{detail.error ? t('sharedPlaylists') : detail()?.name}</h1>
      <Show when={detail.loading}><SkeletonDetailPage kind="playlist" label={t('working')} /></Show>
      <Show when={detail.error || error()}><p role="alert">{t('shareFailed')}</p></Show>
      <Show when={tracks().length}>
        <div class="mobile-control-row flex gap-2">
          <Button variant="primary" onClick={() => {
            const list = tracks();
            if (list[0]) player.playTrack(list[0], list);
          }}>{t('playAll')}</Button>
          <Show when={detail()?.can_edit}>
            <Button aria-pressed={editing()} onClick={() => setEditing(!editing())}>{t('editSharedTracks')}</Button>
          </Show>
        </div>
        <ol class="glass-panel grid gap-1 rounded-xl p-3">
          <For each={tracks()}>{(track, index) =>
            <TrackRow track={track} index={index()} queueContext={tracks()} showCover
              extraActions={detail()?.can_edit && editing() ? (
                <Button size="sm" disabled={busy()} aria-label={`${t('removeSharedTrack')}: ${track.title}`}
                  onClick={(event) => { event.stopPropagation(); void remove(track.entry_id); }}>{t('removeSharedTrack')}</Button>
              ) : undefined}
            />
          }</For>
        </ol>
      </Show>
    </section>
  );
}
