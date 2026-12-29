import { Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { Button } from '../../components/Button';
import { ModalDialog } from '../../components/ModalDialog';
import { DiscIcon, UploadIcon, XIcon } from '../../components/Icons';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { useToast } from '../../components/ToastContext';
import {
  coverArtUrl,
  updateAlbum,
  updateArtist,
  updateTrack,
  type Album,
  type Artist,
} from './libraryApi';
import type { PlayableTrack } from '../player/playerTypes';
import { useMusicData } from './musicDataContext';

const MAX_COVER_BYTES = 4 * 1024 * 1024;
const COVER_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function CoverField(props: {
  currentCoverArtId?: string | undefined;
  file: File | null;
  onSelect: (file: File | null) => void;
}) {
  const [preview, setPreview] = createSignal<string | undefined>();
  const [err, setErr] = createSignal('');
  let inputRef: HTMLInputElement | undefined;

  createEffect(() => {
    const f = props.file;
    if (!f) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(f);
    setPreview(url);
    onCleanup(() => URL.revokeObjectURL(url));
  });

  const handlePick = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    if (f.size > MAX_COVER_BYTES) {
      setErr(t('uiCoverTooLarge'));
      return;
    }
    if (f.type && !COVER_TYPES.has(f.type.toLowerCase())) {
      setErr(t('uiCoverInvalidType'));
      return;
    }
    setErr('');
    props.onSelect(f);
  };

  const imgSrc = () => preview() ?? coverArtUrl(props.currentCoverArtId, 200);

  return (
    <div class="glass-panel flex flex-wrap items-center gap-3 rounded-2xl p-3">
      <div class="glass-pill flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl">
        <Show when={imgSrc()} fallback={<DiscIcon class="h-7 w-7 text-[var(--color-text-muted)]" />}>
          {(src) => <img src={src()} alt={t('uiCoverArtPreview')} class="h-full w-full object-cover" />}
        </Show>
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <p class="text-xs font-semibold text-[var(--color-text)]">{t('uiCoverArt')}</p>
        <Show when={err()}>
          <p role="alert" class="text-[11px] text-[var(--color-status-error-fg)]">{err()}</p>
        </Show>
        <div class="flex flex-wrap items-center gap-2">
          <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" class="hidden" onChange={handlePick} />
          <Button size="sm" variant="secondary" onClick={() => inputRef?.click()}>
            <UploadIcon class="h-3.5 w-3.5" />
            <span>{t('uiChooseCover')}</span>
          </Button>
          <Show when={props.file}>
            <Button size="sm" variant="ghost" onClick={() => props.onSelect(null)}>
              <XIcon class="h-3.5 w-3.5" />
              <span>{t('uiRemoveCover')}</span>
            </Button>
          </Show>
        </div>
      </div>
    </div>
  );
}

export function ConfirmDeleteDialog(props: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string | undefined;
  busy?: boolean | undefined;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  return (
    <Show when={props.open}>
      <ModalDialog open title={props.title} onClose={props.onClose}>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-[var(--color-text-muted)]">{props.description}</p>
          <div class="mobile-control-row flex justify-end gap-2">
            <Button variant="secondary" autofocus onClick={props.onClose}>
              {t('cancel')}
            </Button>
            <Button variant="danger" disabled={props.busy} onClick={() => void props.onConfirm()}>
              {props.confirmLabel ?? t('uiDelete')}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </Show>
  );
}

export function EditTrackDialog(props: {
  track: PlayableTrack | null;
  onClose: () => void;
  onSaved?: (() => void) | undefined;
}) {
  const auth = useAuth();
  const musicData = useMusicData();
  const toast = useToast();

  const [title, setTitle] = createSignal('');
  const [artist, setArtist] = createSignal('');
  const [albumArtist, setAlbumArtist] = createSignal('');
  const [album, setAlbum] = createSignal('');
  const [genre, setGenre] = createSignal('');
  const [year, setYear] = createSignal('');
  const [trackNum, setTrackNum] = createSignal('');
  const [organize, setOrganize] = createSignal(false);
  const [cover, setCover] = createSignal<File | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal('');

  createEffect(() => {
    const tr = props.track;
    if (!tr) return;
    setTitle(tr.title ?? '');
    setArtist(tr.artist ?? '');
    setAlbumArtist('');
    setAlbum(tr.album ?? '');
    setGenre('');
    setYear('');
    setTrackNum('');
    setOrganize(false);
    setCover(null);
    setErr('');
  });

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const tr = props.track;
    const csrf = auth.csrfToken();
    if (!tr || !csrf || busy()) return;
    setBusy(true);
    setErr('');
    try {
      const parsedYear = year().trim() ? Number.parseInt(year().trim(), 10) : 0;
      const parsedTrack = trackNum().trim() ? Number.parseInt(trackNum().trim(), 10) : 0;
      await updateTrack(
        tr.id,
        {
          title: title().trim(),
          artist: artist().trim(),
          album_artist: albumArtist().trim(),
          album: album().trim(),
          genre: genre().trim(),
          year: Number.isFinite(parsedYear) ? parsedYear : 0,
          track_number: Number.isFinite(parsedTrack) ? parsedTrack : 0,
          organize: organize(),
          cover: cover(),
        },
        csrf,
      );
      toast.showToast(t('crudTrackUpdated'));
      await Promise.allSettled([musicData.refreshFavorites(), musicData.refreshPlaylists()]);
      musicData.bumpLibraryVersion();
      props.onSaved?.();
      props.onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('authError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={props.track}>
      {(tr) => (
        <ModalDialog open title={t('crudEditTrack')} onClose={props.onClose}>
          <form onSubmit={(e) => void submit(e)} class="flex flex-col gap-3">
            <Show when={err()}>
              <p role="alert" class="rounded-xl bg-[var(--color-status-error-bg)] px-3 py-2 text-xs text-[var(--color-status-error-fg)]">
                {err()}
              </p>
            </Show>
            <CoverField currentCoverArtId={tr().cover_art_id} file={cover()} onSelect={setCover} />
            <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label class="flex flex-col gap-1 text-xs font-medium sm:col-span-2">
                {t('uiTitle')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={title()} onInput={(e) => setTitle(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiArtist')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={artist()} onInput={(e) => setArtist(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiAlbumArtistOptional')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={albumArtist()} onInput={(e) => setAlbumArtist(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiAlbum')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={album()} onInput={(e) => setAlbum(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiGenre')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={genre()} onInput={(e) => setGenre(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiYear')}
                <input type="number" min={1900} max={2100} class="form-input min-h-10 py-1.5 text-sm tabular-nums" value={year()} onInput={(e) => setYear(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiTrackNumber')}
                <input type="number" min={1} max={999} class="form-input min-h-10 py-1.5 text-sm tabular-nums" value={trackNum()} onInput={(e) => setTrackNum(e.currentTarget.value)} />
              </label>
            </div>
            <label class="glass-pill flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs">
              <input type="checkbox" checked={organize()} onChange={(e) => setOrganize(e.currentTarget.checked)} class="h-4 w-4 accent-[var(--color-accent)]" />
              <span>{t('crudMoveToArtistAlbum')}</span>
            </label>
            <div class="mobile-control-row flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={props.onClose}>{t('cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy()}>{busy() ? t('working') : t('uiSaveChanges')}</Button>
            </div>
          </form>
        </ModalDialog>
      )}
    </Show>
  );
}

export function EditAlbumDialog(props: {
  album: Album | null;
  onClose: () => void;
  onSaved?: (() => void) | undefined;
}) {
  const auth = useAuth();
  const musicData = useMusicData();
  const toast = useToast();

  const [name, setName] = createSignal('');
  const [artist, setArtist] = createSignal('');
  const [albumArtist, setAlbumArtist] = createSignal('');
  const [genre, setGenre] = createSignal('');
  const [year, setYear] = createSignal('');
  const [organize, setOrganize] = createSignal(false);
  const [cover, setCover] = createSignal<File | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal('');

  createEffect(() => {
    const al = props.album;
    if (!al) return;
    setName(al.name ?? '');
    setArtist(al.artist ?? '');
    setAlbumArtist('');
    setGenre(al.genre ?? '');
    setYear(al.year ? String(al.year) : '');
    setOrganize(false);
    setCover(null);
    setErr('');
  });

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const al = props.album;
    const csrf = auth.csrfToken();
    if (!al || !csrf || busy()) return;
    setBusy(true);
    setErr('');
    try {
      const parsedYear = year().trim() ? Number.parseInt(year().trim(), 10) : 0;
      await updateAlbum(
        al.id,
        {
          name: name().trim(),
          artist: artist().trim(),
          album_artist: albumArtist().trim(),
          genre: genre().trim(),
          year: Number.isFinite(parsedYear) ? parsedYear : 0,
          organize: organize(),
          cover: cover(),
        },
        csrf,
      );
      toast.showToast(t('crudAlbumUpdated'));
      musicData.bumpLibraryVersion();
      props.onSaved?.();
      props.onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('authError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={props.album}>
      {(al) => (
        <ModalDialog open title={t('crudEditAlbum')} onClose={props.onClose}>
          <form onSubmit={(e) => void submit(e)} class="flex flex-col gap-3">
            <Show when={err()}>
              <p role="alert" class="rounded-xl bg-[var(--color-status-error-bg)] px-3 py-2 text-xs text-[var(--color-status-error-fg)]">
                {err()}
              </p>
            </Show>
            <CoverField currentCoverArtId={al().cover_art_id} file={cover()} onSelect={setCover} />
            <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label class="flex flex-col gap-1 text-xs font-medium sm:col-span-2">
                {t('uiAlbum')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={name()} onInput={(e) => setName(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiArtist')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={artist()} onInput={(e) => setArtist(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiAlbumArtistOptional')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={albumArtist()} onInput={(e) => setAlbumArtist(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiGenre')}
                <input class="form-input min-h-10 py-1.5 text-sm" value={genre()} onInput={(e) => setGenre(e.currentTarget.value)} />
              </label>
              <label class="flex flex-col gap-1 text-xs font-medium">
                {t('uiYear')}
                <input type="number" min={1900} max={2100} class="form-input min-h-10 py-1.5 text-sm tabular-nums" value={year()} onInput={(e) => setYear(e.currentTarget.value)} />
              </label>
            </div>
            <label class="glass-pill flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs">
              <input type="checkbox" checked={organize()} onChange={(e) => setOrganize(e.currentTarget.checked)} class="h-4 w-4 accent-[var(--color-accent)]" />
              <span>{t('crudMoveToArtistAlbum')}</span>
            </label>
            <div class="mobile-control-row flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={props.onClose}>{t('cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy()}>{busy() ? t('working') : t('uiSaveChanges')}</Button>
            </div>
          </form>
        </ModalDialog>
      )}
    </Show>
  );
}

export function EditArtistDialog(props: {
  artist: Artist | null;
  onClose: () => void;
  onSaved?: (() => void) | undefined;
}) {
  const auth = useAuth();
  const musicData = useMusicData();
  const toast = useToast();

  const [name, setName] = createSignal('');
  const [organize, setOrganize] = createSignal(false);
  const [cover, setCover] = createSignal<File | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal('');

  createEffect(() => {
    const ar = props.artist;
    if (!ar) return;
    setName(ar.name ?? '');
    setOrganize(false);
    setCover(null);
    setErr('');
  });

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const ar = props.artist;
    const csrf = auth.csrfToken();
    if (!ar || !csrf || busy()) return;
    if (!name().trim() && !cover()) return;
    setBusy(true);
    setErr('');
    try {
      await updateArtist(ar.id, { name: name().trim(), organize: organize(), cover: cover() }, csrf);
      toast.showToast(t('crudArtistUpdated'));
      musicData.bumpLibraryVersion();
      props.onSaved?.();
      props.onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('authError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={props.artist}>
      {(ar) => (
        <ModalDialog open title={t('crudEditArtist')} onClose={props.onClose}>
          <form onSubmit={(e) => void submit(e)} class="flex flex-col gap-3">
            <Show when={err()}>
              <p role="alert" class="rounded-xl bg-[var(--color-status-error-bg)] px-3 py-2 text-xs text-[var(--color-status-error-fg)]">
                {err()}
              </p>
            </Show>
            <CoverField currentCoverArtId={ar().cover_art_id} file={cover()} onSelect={setCover} />
            <label class="flex flex-col gap-1 text-xs font-medium">
              {t('uiArtist')}
              <input class="form-input min-h-10 py-1.5 text-sm" required value={name()} onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <label class="glass-pill flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs">
              <input type="checkbox" checked={organize()} onChange={(e) => setOrganize(e.currentTarget.checked)} class="h-4 w-4 accent-[var(--color-accent)]" />
              <span>{t('crudMoveToArtistAlbum')}</span>
            </label>
            <div class="mobile-control-row flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={props.onClose}>{t('cancel')}</Button>
              <Button type="submit" variant="primary" disabled={busy() || (!name().trim() && !cover())}>
                {busy() ? t('working') : t('uiSaveChanges')}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}
    </Show>
  );
}
