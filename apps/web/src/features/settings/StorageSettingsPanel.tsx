import { t, type Message } from '../../lib/i18n';
import { ApiError } from '../../lib/http';
import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  LockIcon,
  MusicNoteIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from '../../components/Icons';
import { ModalDialog } from '../../components/ModalDialog';
import { SkeletonStoragePanel } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../auth/authContext';
import { useOptionalMusicData } from '../library/musicDataContext';
import { useOptionalPlayer } from '../player/playerContext';
import { SettingsFeedback, SettingsPanel, type SettingsNotice } from './SettingsPanel';
import {
  deleteAdminStorageFiles,
  fetchAdminStorage,
  fetchAdminStorageFiles,
  purgeAdminStorage,
  updateAdminStorage,
  type StorageBrowseKind,
  type StorageBrowsePage,
  type StorageBrowseQuery,
  type StorageSettings,
  type StorageStatus,
} from './settingsApi';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const quotaPresets = [10, 25, 50, 100, 250, 500, 1000];
const storagePageSize = 100;
const storageKinds: { value: StorageBrowseKind; label: Message }[] = [
  { value: '', label: 'storageKindAll' },
  { value: 'audio', label: 'storageFileAudioBadge' },
  { value: 'mp3', label: 'storageKindMp3' },
  { value: 'image', label: 'storageFilterImages' },
  { value: 'other', label: 'storageFileOtherBadge' },
];

function parentFolder(folder: string) {
  return folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
}

function formatStorageSize(bytes: number): string {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(bytes % GIB === 0 ? 0 : 2)} GB`;
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function storageDraft(settings: StorageSettings) {
  return {
    root: settings.vps_root_path,
    folder: settings.import_subpath,
    quota: String(settings.quota_bytes / GIB),
    maxUpload: String(settings.max_upload_bytes / MIB),
  };
}

export function StorageSettingsPanel() {
  const auth = useAuth();
  const musicData = useOptionalMusicData();
  const player = useOptionalPlayer();

  const [storage, setStorage] = createSignal<StorageStatus>();
  const [draft, setDraft] = createSignal({ root: '', folder: '', quota: '', maxUpload: '' });
  const [notice, setNotice] = createSignal<SettingsNotice>();
  const [loading, setLoading] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  // VPS storage file manager & force cleanup state
  const [fileList, setFileList] = createSignal<StorageBrowsePage>();
  const [browserQuery, setBrowserQuery] = createSignal<StorageBrowseQuery>({ folder: '', search: '', kind: '', offset: 0 });
  const [filesLoading, setFilesLoading] = createSignal(false);
  const [fileFilter, setFileFilter] = createSignal('');
  const [browseError, setBrowseError] = createSignal(false);
  const [selectedPaths, setSelectedPaths] = createSignal<Set<string>>(new Set());
  const [deleteDialogPaths, setDeleteDialogPaths] = createSignal<string[] | null>(null);
  const [deleting, setDeleting] = createSignal(false);
  const [purgeOpen, setPurgeOpen] = createSignal(false);
  const [purgeConfirmText, setPurgeConfirmText] = createSignal('');
  const [purging, setPurging] = createSignal(false);
  let filesRequest: AbortController | undefined;
  onCleanup(() => filesRequest?.abort());

  const rootLocked = () => {
    const u = storage()?.usage;
    if (!u) return false;
    return u.root_path_locked ?? (u.music_file_count > 0 || u.music_bytes > 0 || u.imports_bytes > 0);
  };

  const importLocked = () => {
    const u = storage()?.usage;
    if (!u) return false;
    return u.import_subpath_locked ?? ((u.imports_file_count ?? 0) > 0 || u.imports_bytes > 0);
  };

  const dirty = () => {
    const current = storage();
    const next = draft();
    if (!current) return false;
    const rootChanged = !rootLocked() && next.root.trim() !== current.settings.vps_root_path;
    const folderChanged = !importLocked() && next.folder.trim() !== current.settings.import_subpath;
    return (
      rootChanged ||
      folderChanged ||
      Math.round(Number(next.quota) * GIB) !== current.settings.quota_bytes ||
      Math.round(Number(next.maxUpload) * MIB) !== current.settings.max_upload_bytes
    );
  };

  const updateDraft = (field: keyof ReturnType<typeof storageDraft>, value: string) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setNotice(undefined);
  };

  const loadFiles = async (query = browserQuery()): Promise<void> => {
    filesRequest?.abort();
    const controller = new AbortController();
    filesRequest = controller;
    setBrowserQuery(query);
    setBrowseError(false);
    setFileList(undefined);
    setSelectedPaths(new Set<string>());
    setFilesLoading(true);
    try {
      const result = await fetchAdminStorageFiles(query, controller.signal);
      if (controller.signal.aborted) return;
      if (!Array.isArray(result.entries)) throw new Error('Invalid storage listing');
      if (query.offset > 0 && !result.entries.length) {
        await loadFiles({ ...query, offset: Math.max(0, Math.floor((result.total - 1) / storagePageSize) * storagePageSize) });
        return;
      }
      setFileList(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (query.folder && error instanceof ApiError && error.status === 404) {
        await loadFiles({ ...query, folder: parentFolder(query.folder), offset: 0 });
        return;
      }
      setBrowseError(true);
    } finally {
      if (filesRequest === controller) setFilesLoading(false);
    }
  };

  const loadStorage = async () => {
    if (loading() || saving()) return;
    setLoading(true);
    setNotice(undefined);
    setCopied(false);
    try {
      const result = await fetchAdminStorage();
      if (!result?.settings || !result.usage || !result.paths) throw new Error('Storage data is unavailable.');
      if (!dirty()) setDraft(storageDraft(result.settings));
      setStorage(result);
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load storage settings.' });
    } finally {
      setLoading(false);
    }
  };

  onMount(() => {
    void loadStorage();
    void loadFiles();
  });

  const listedFiles = createMemo(() => fileList()?.entries.filter((entry) => !entry.directory) ?? []);
  const folders = createMemo(() => {
    const segments = browserQuery().folder.split('/').filter(Boolean);
    return segments.map((name, index) => ({ name, path: segments.slice(0, index + 1).join('/') }));
  });
  const openFolder = (folder: string) => {
    setFileFilter('');
    void loadFiles({ folder, search: '', kind: '', offset: 0 });
  };

  const selectedBytes = createMemo(() => {
    const sel = selectedPaths();
    let total = 0;
    for (const f of listedFiles()) {
      if (sel.has(f.path)) total += f.size_bytes;
    }
    return total;
  });

  const allVisibleSelected = createMemo(() => {
    const vis = listedFiles();
    if (vis.length === 0) return false;
    const sel = selectedPaths();
    return vis.every((f) => sel.has(f.path));
  });

  const togglePath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const vis = listedFiles();
    if (vis.length === 0) return;
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected()) {
        for (const f of vis) next.delete(f.path);
      } else {
        for (const f of vis) next.add(f.path);
      }
      return next;
    });
  };

  const refreshAppMediaState = async (clearPlayback: boolean) => {
    if (clearPlayback) player?.dismissPlayer(false);
    if (musicData) {
      await Promise.allSettled([musicData.refreshFavorites(), musicData.refreshPlaylists()]);
    }
  };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const csrf = auth.csrfToken();
    const current = storage();
    if (!csrf || !current || !dirty() || loading() || saving()) return;
    const next = draft();
    const quota = Math.round(Number(next.quota) * GIB);
    const maxUpload = Math.round(Number(next.maxUpload) * MIB);
    if (!(quota >= GIB && quota <= 10240 * GIB) || !(maxUpload >= MIB && maxUpload <= 256 * MIB)) {
      setNotice({ tone: 'error', text: 'Enter a storage quota of 1–10,240 GB and an upload limit of 1–256 MB.' });
      return;
    }
    setSaving(true);
    setNotice(undefined);
    try {
      const result = await updateAdminStorage({
        vps_root_path: rootLocked() ? current.settings.vps_root_path : next.root.trim(),
        import_subpath: importLocked() ? current.settings.import_subpath : next.folder.trim(),
        quota_bytes: quota,
        max_upload_bytes: maxUpload,
      }, csrf);
      setStorage(result);
      setDraft(storageDraft(result.settings));
      setCopied(false);
      setNotice({
        tone: 'ok',
        text: t('storageQuotaSaved', [formatStorageSize(result.settings.quota_bytes), result.settings.vps_root_path]),
      });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not save the storage policy.' });
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteSelected = async () => {
    const csrf = auth.csrfToken();
    const paths = deleteDialogPaths();
    if (!csrf || !paths?.length || deleting()) return;
    setDeleting(true);
    setNotice(undefined);
    try {
      const res = await deleteAdminStorageFiles(paths, csrf);
      if (res.deleted_track_ids?.length) {
        player?.purgeTracks(res.deleted_track_ids);
        musicData?.markTracksDeleted(res.deleted_track_ids);
      } else if (res.deleted_files) {
        musicData?.refreshAfterLibraryMutation();
      }
      setDeleteDialogPaths(null);
      if (res.status) {
        setStorage(res.status);
        setDraft(storageDraft(res.status.settings));
      }
      setSelectedPaths(new Set<string>());
      await loadFiles();
      await refreshAppMediaState(false);
      const cleanedCount = res.cleaned_tracks + res.cleaned_import_jobs;
      setNotice({
        tone: res.errors?.length ? 'error' : 'ok',
        text: res.errors?.length
          ? `${t('storageFilesDeletedToast', [res.deleted_files, formatStorageSize(res.freed_bytes), cleanedCount])} ${res.errors[0]}`
          : t('storageFilesDeletedToast', [res.deleted_files, formatStorageSize(res.freed_bytes), cleanedCount]),
      });
    } catch (error) {
      setDeleteDialogPaths(null);
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : t('storageFilesDeleteFailed'),
      });
    } finally {
      setDeleting(false);
    }
  };

  const confirmForcePurge = async () => {
    const csrf = auth.csrfToken();
    if (!csrf || purgeConfirmText().trim() !== 'DELETE' || purging()) return;
    setPurging(true);
    setNotice(undefined);
    try {
      const res = await purgeAdminStorage('DELETE', csrf);
      setPurgeOpen(false);
      setPurgeConfirmText('');
      if (res.status) {
        setStorage(res.status);
        setDraft(storageDraft(res.status.settings));
      }
      setSelectedPaths(new Set<string>());
      await loadFiles();
      await refreshAppMediaState(true);
      musicData?.refreshAfterLibraryMutation();
      setNotice({
        tone: 'ok',
        text: t('storagePurgeSuccess', [res.deleted_files, formatStorageSize(res.freed_bytes), res.cleaned_db_rows]),
      });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : t('storagePurgeFailed'),
      });
    } finally {
      setPurging(false);
    }
  };

  const discard = () => {
    const current = storage();
    if (current) setDraft(storageDraft(current.settings));
    setNotice(undefined);
  };

  const envSnippet = (settings: StorageSettings) => [
    'MYPOP_IMAGE=ghcr.io/tranducanh3103/vibe-music:latest',
    `VPS_STORAGE_ROOT=${settings.vps_root_path}`,
    `STORAGE_QUOTA_BYTES=${settings.quota_bytes}`,
    `IMPORT_MAX_UPLOAD_BYTES=${settings.max_upload_bytes}`,
  ].join('\n');

  const copyEnv = async (settings: StorageSettings) => {
    try {
      await navigator.clipboard.writeText(envSnippet(settings));
      setCopied(true);
    } catch {
      setNotice({ tone: 'error', text: 'Clipboard unavailable. Select the .env text below to copy it.' });
    }
  };

  const increaseQuota = (delta: number) => {
    const quota = Number(draft().quota);
    updateDraft('quota', String(Math.min(10240, (quota > 0 ? quota : 1) + delta)));
  };

  return (
    <SettingsPanel
      id="settings-storage" title={t('uiVpsStorageQuota')}
      description={t('uiManageSharedDiskSpaceImportFoldersAnd')}
      icon={<FolderIcon class="size-5" />}
      action={<Button size="sm" disabled={loading() || saving()} onClick={() => { void loadStorage(); void loadFiles(); }}>
        <RefreshIcon class="size-4" />
        {loading() ? t('uiRefreshing') : storage() ? t('uiRefreshUsage') : t('uiLoadStorageSettings')}
      </Button>}
    >
      <div class="flex min-w-0 flex-col gap-5">
        <Show when={notice()}>{(message) => <SettingsFeedback {...message()} />}</Show>
        <Show when={storage()} fallback={
          <Show when={loading()}><SkeletonStoragePanel label={t('uiLoadingStorageSettings')} /></Show>
        }>
          {(current) => {
            const usage = () => current().usage;
            return (
              <>
                <div class="grid gap-2 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/45 p-3.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-lg font-semibold tracking-tight tabular-nums text-[var(--color-text)]">
                      {formatStorageSize(usage().total_used_bytes)} / {formatStorageSize(usage().quota_bytes)}
                    </span>
                    <StatusBadge
                      tone={usage().quota_exceeded ? 'error' : usage().used_percent >= 85 ? 'warn' : 'ok'}
                      label={usage().quota_exceeded ? t('uiQuotaFull') : usage().used_percent >= 85 ? t('uiNearLimit') : t('uiSpaceAvailable')}
                    />
                  </div>
                  <progress class="import-progress w-full" value={Math.min(100, usage().used_percent)} max={100} aria-label={t('uiVpsStorageUsage')} />
                  <p class="text-xs text-[var(--color-text-muted)]">
                    {formatStorageSize(usage().remaining_bytes)} {t('uiRemaining')} {usage().music_file_count} {t('uiAudioFiles')}
                  </p>
                  <dl class="grid grid-cols-2 gap-2 border-t border-[var(--color-glass-border)] pt-2.5 text-xs @min-[32rem]:grid-cols-4">
                    <For each={[
                      ['Music', usage().music_bytes], ['Imports', usage().imports_bytes],
                      ['Database', usage().data_bytes], ['Backups', usage().backups_bytes],
                    ] as const}>
                      {([label, bytes]) => (
                        <div>
                          <dt class="text-[var(--color-text-muted)]">{label}</dt>
                          <dd class="mt-0.5 font-semibold tabular-nums text-[var(--color-text)]">{formatStorageSize(bytes)}</dd>
                        </div>
                      )}
                    </For>
                  </dl>
                </div>

                <form onSubmit={(event) => void save(event)} autocomplete="off">
                  <fieldset disabled={saving()} class="flex min-w-0 flex-col gap-4">
                    <div class="grid gap-3 @min-[32rem]:grid-cols-2">
                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        <span class="flex items-center justify-between gap-2">
                          <span>{t('uiVpsSharedRootDirectory')}</span>
                          <Show when={rootLocked()}>
                            <span class="inline-flex items-center gap-1 rounded-full bg-[var(--color-glass-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                              <LockIcon class="size-3" />
                              {t('storagePathLockedBadge')}
                            </span>
                          </Show>
                        </span>
                        <input
                          type="text"
                          required
                          disabled={rootLocked()}
                          value={draft().root}
                          onInput={(e) => updateDraft('root', e.currentTarget.value)}
                          class="form-input w-full font-mono disabled:cursor-not-allowed disabled:opacity-65"
                        />
                        <Show when={rootLocked()}>
                          <span class="text-xs font-normal text-[var(--color-text-muted)]">
                            {t('storageRootLockedHint')}
                          </span>
                        </Show>
                      </label>

                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        <span class="flex items-center justify-between gap-2">
                          <span>{t('uiImportSubfolderInsideMusic')}</span>
                          <Show when={importLocked()}>
                            <span class="inline-flex items-center gap-1 rounded-full bg-[var(--color-glass-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                              <LockIcon class="size-3" />
                              {t('storagePathLockedBadge')}
                            </span>
                          </Show>
                        </span>
                        <input
                          type="text"
                          required
                          disabled={importLocked()}
                          value={draft().folder}
                          onInput={(e) => updateDraft('folder', e.currentTarget.value)}
                          class="form-input w-full font-mono disabled:cursor-not-allowed disabled:opacity-65"
                        />
                        <Show when={importLocked()}>
                          <span class="text-xs font-normal text-[var(--color-text-muted)]">
                            {t('storageImportLockedHint')}
                          </span>
                        </Show>
                      </label>

                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        {t('uiStorageQuotaGb')}
                        <input type="number" required min={1} max={10240} step="any" value={draft().quota}
                          onInput={(e) => updateDraft('quota', e.currentTarget.value)} class="form-input w-full tabular-nums" />
                      </label>
                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        {t('uiMaxSingleUploadMb')}
                        <input type="number" required min={1} max={256} step="any" value={draft().maxUpload}
                          onInput={(e) => updateDraft('maxUpload', e.currentTarget.value)} class="form-input w-full tabular-nums" />
                      </label>
                    </div>
                    <div class="mobile-control-row flex flex-wrap items-center gap-2" role="group" aria-label={t('uiQuickStorageQuota')}>
                      <Button size="sm" onClick={() => increaseQuota(10)}>+10 GB</Button>
                      <Button size="sm" onClick={() => increaseQuota(50)}>+50 GB</Button>
                      <For each={quotaPresets}>
                        {(quota) => (
                          <Button size="sm" aria-pressed={Number(draft().quota) === quota}
                            variant={Number(draft().quota) === quota ? 'primary' : 'ghost'}
                            onClick={() => updateDraft('quota', String(quota))}>
                            {quota === 1000 ? '1 TB' : `${quota} GB`}
                          </Button>
                        )}
                      </For>
                    </div>
                    <div class="mobile-control-row flex flex-wrap items-center gap-2">
                      <Button type="submit" variant="primary" disabled={!dirty() || loading()}>
                        {saving() ? t('uiSaving') : t('uiSaveStoragePolicy')}
                      </Button>
                      <Show when={dirty()}><Button variant="ghost" onClick={discard}>{t('uiDiscardChanges')}</Button></Show>
                    </div>
                  </fieldset>
                </form>

                {/* VPS Storage File Manager & Force Cleanup */}
                <section
                  aria-label={t('storageFilesTitle')}
                  class="@container flex min-w-0 flex-col gap-3 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/35 p-3.5"
                >
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0">
                      <h3 class="text-sm font-semibold text-[var(--color-text)]">{t('storageFilesTitle')}</h3>
                      <p class="mt-0.5 text-xs text-[var(--color-text-muted)]">{t('storageFilesDescription')}</p>
                    </div>
                    <Button size="sm" variant="ghost" disabled={filesLoading()} onClick={() => void loadFiles()}>
                      <RefreshIcon class="size-3.5" />
                      {filesLoading() ? t('uiRefreshing') : t('storageFilesRefresh')}
                    </Button>
                  </div>

                  <nav aria-label={t('storageFolderLocation')} class="compact-action-row flex items-center gap-1">
                    <Button size="sm" variant="ghost" aria-current={browserQuery().folder ? undefined : 'location'} onClick={() => openFolder('')}>
                      <FolderIcon class="size-4 shrink-0" /> {t('storageFolderRoot')}
                    </Button>
                    <For each={folders()}>
                      {(folder) => (
                        <div class="flex shrink-0 items-center gap-1">
                          <ChevronRightIcon class="size-3 shrink-0" />
                          <Button size="sm" variant="ghost" class="max-w-48 [&>span]:truncate" title={folder.name}
                            aria-current={folder.path === browserQuery().folder ? 'location' : undefined}
                            onClick={() => openFolder(folder.path)}>
                            {folder.name}
                          </Button>
                        </div>
                      )}
                    </For>
                  </nav>

                  <form role="search" aria-label={t('storageFilesTitle')} class="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] items-center gap-2 @min-[32rem]:grid-cols-[minmax(0,1fr)_12rem_6.5rem]" onSubmit={(event) => {
                    event.preventDefault();
                    void loadFiles({ ...browserQuery(), search: fileFilter().trim(), offset: 0 });
                  }}>
                    <div class="relative col-span-2 min-w-0 @min-[32rem]:col-span-1">
                      <SearchIcon class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                      <input
                        type="search"
                        value={fileFilter()}
                        onInput={(e) => setFileFilter(e.currentTarget.value)}
                        placeholder={t('storageFilesFilterPlaceholder')}
                        aria-label={t('storageFilesFilterPlaceholder')}
                        maxLength={128}
                        class="form-input storage-search-field min-w-0"
                      />
                    </div>
                    <select aria-label={t('storageFileType')} class="form-input single-line-select h-12" value={browserQuery().kind}
                      onChange={(event) => void loadFiles({
                        ...browserQuery(), kind: event.currentTarget.value as StorageBrowseKind, search: fileFilter().trim(), offset: 0,
                      })}>
                      <For each={storageKinds}>{(kind) => <option value={kind.value}>{t(kind.label)}</option>}</For>
                    </select>
                    <Button type="submit" size="sm" class="min-h-12 w-full whitespace-nowrap">{t('uiSearch')}</Button>
                  </form>
                  <div class="compact-action-row flex items-center gap-2 empty:hidden">
                    <Show when={browserQuery().folder}>
                      <Button size="sm" variant="ghost" onClick={() => openFolder(parentFolder(browserQuery().folder))}>
                        {t('storageFolderUp')}
                      </Button>
                    </Show>
                    <Show when={browserQuery().search || browserQuery().kind}>
                      <Button size="sm" variant="ghost" onClick={() => openFolder(browserQuery().folder)}>
                        {t('storageClearFilters')}
                      </Button>
                    </Show>
                    <Show when={listedFiles().length > 0}>
                      <Button size="sm" variant="ghost" onClick={toggleSelectAllVisible}>
                        {allVisibleSelected() ? t('storageFilesClearSelection') : t('storageFilesSelectAll')}
                      </Button>
                    </Show>
                  </div>

                  <Show
                    when={fileList()?.entries.length}
                    fallback={
                      <p role="status" class="rounded-lg border border-dashed border-[var(--color-glass-border)] px-3 py-5 text-center text-xs text-[var(--color-text-muted)]">
                        {filesLoading() ? t('uiLoadingStorageSettings')
                          : browseError() ? t('storageFilesLoadFailed')
                            : browserQuery().search || browserQuery().kind ? t('storageNoMatchingFiles') : t('storageCurrentFolderEmpty')}
                      </p>
                    }
                  >
                    <ul class="max-h-[26rem] divide-y divide-[var(--color-glass-border)]/60 overflow-y-auto rounded-lg border border-[var(--color-glass-border)] bg-[var(--color-canvas)]/45"
                      style={{ 'scrollbar-gutter': 'stable' }}>
                      <For each={fileList()?.entries}>
                        {(file) => {
                          const checked = () => selectedPaths().has(file.path);
                          return (
                            <Show when={!file.directory} fallback={
                              <li>
                                <button type="button" onClick={() => openFolder(file.path)} title={file.path}
                                  class="flex min-h-12 w-full min-w-0 cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-[var(--color-glass-subtle)]">
                                  <FolderIcon class="size-4 shrink-0 text-[var(--color-accent)]" />
                                  <span class="min-w-0 flex-1 truncate font-medium">{file.name}</span>
                                  <ChevronRightIcon class="size-4 shrink-0 text-[var(--color-text-muted)]" />
                                </button>
                              </li>
                            }>
                            <li class="flex items-center gap-2 px-2 py-1 text-xs hover:bg-[var(--color-glass-subtle)]/70 sm:px-3">
                              <label class="grid size-11 shrink-0 cursor-pointer place-items-center">
                              <input
                                type="checkbox"
                                checked={checked()}
                                aria-label={file.path}
                                onChange={() => togglePath(file.path)}
                                class="size-4 cursor-pointer accent-[var(--color-accent)]"
                              />
                              </label>
                              <Show
                                when={file.is_audio}
                                fallback={<span aria-hidden="true" class="shrink-0 rounded bg-[var(--color-accent-soft)] px-1 py-0.5 text-[10px] uppercase text-[var(--color-accent)]">{file.ext.slice(1, 5) || '·'}</span>}
                              >
                                <MusicNoteIcon class="size-3.5 shrink-0 text-[var(--color-accent)]" />
                              </Show>
                              <div class="min-w-0 flex-1">
                                <p class="line-clamp-2 font-medium text-[var(--color-text)] [overflow-wrap:anywhere]" title={file.path}>
                                  {file.name}
                                </p>
                                <Show when={browserQuery().search || browserQuery().kind}>
                                  <p class="truncate text-[11px] text-[var(--color-text-muted)]" title={file.path}>{parentFolder(file.path) || t('storageFolderRoot')}</p>
                                </Show>
                                <p class="text-[11px] text-[var(--color-text-muted)]">
                                  {t(file.kind === 'audio' ? 'storageFileAudioBadge' : file.kind === 'image' ? 'storageKindImage' : 'storageFileOtherBadge')}
                                  {file.ext && ` · ${file.ext.slice(1).toUpperCase()}`}
                                  {' · '}
                                  <span class="tabular-nums">{formatStorageSize(file.size_bytes)}</span>
                                </p>
                              </div>
                              <button
                                type="button"
                                aria-label={t('storageFilesDeleteSingleAria', [file.name])}
                                title={t('storageFilesDeleteSingleAria', [file.name])}
                                onClick={() => setDeleteDialogPaths([file.path])}
                                class="pressable inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-status-error-bg)] hover:text-[var(--color-status-error-fg)]"
                              >
                                <TrashIcon class="size-3.5" />
                              </button>
                            </li>
                            </Show>
                          );
                        }}
                      </For>
                    </ul>
                  </Show>

                  <Show when={fileList()?.total}>
                    <div class="mobile-control-row flex items-center justify-between gap-2">
                      <span class="tabular-nums text-xs text-[var(--color-text-muted)]">{t('storageBrowseRange', [
                        browserQuery().offset + 1, browserQuery().offset + (fileList()?.entries.length ?? 0), fileList()?.total ?? 0,
                      ])}</span>
                      <div class="flex items-center gap-2">
                        <Button size="sm" disabled={!browserQuery().offset} onClick={() => void loadFiles({
                          ...browserQuery(), offset: Math.max(0, browserQuery().offset - storagePageSize),
                        })}>{t('storageBrowsePrevious')}</Button>
                        <Button size="sm" disabled={!fileList()?.has_more} onClick={() => void loadFiles({
                          ...browserQuery(), offset: browserQuery().offset + storagePageSize,
                        })}>{t('storageBrowseNext')}</Button>
                      </div>
                    </div>
                  </Show>

                  <div class="mobile-control-row flex items-center justify-between gap-2 border-t border-[var(--color-glass-border)] pt-3">
                    <div class="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={selectedPaths().size === 0 || deleting() || purging()}
                        class="border border-[var(--color-status-error-fg)]/40 text-[var(--color-status-error-fg)] hover:bg-[var(--color-status-error-bg)]"
                        onClick={() => setDeleteDialogPaths(Array.from(selectedPaths()))}
                      >
                        <TrashIcon class="size-3.5" />
                        {t('storageFilesDeleteSelected', [selectedPaths().size])}
                      </Button>
                      <Show when={selectedPaths().size > 0}>
                        <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                          {t('storageFilesSelectedSummary', [selectedPaths().size, formatStorageSize(selectedBytes())])}
                        </span>
                      </Show>
                    </div>

                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={deleting() || purging()}
                      class="bg-[var(--color-status-error-bg)] font-semibold text-[var(--color-status-error-fg)] hover:opacity-90"
                      onClick={() => {
                        setPurgeConfirmText('');
                        setPurgeOpen(true);
                      }}
                    >
                      <AlertTriangleIcon class="size-3.5" />
                      {t('storageFilesForcePurge')}
                    </Button>
                  </div>
                </section>

                <details class="group min-w-0 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/35 px-3.5">
                  <summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                    {t('uiServerPathsAndEnv')} <ChevronDownIcon class="size-4 group-open:rotate-180" />
                  </summary>
                  <div class="grid min-w-0 gap-3 pb-3.5">
                    <dl class="grid gap-2 break-all font-mono text-xs @min-[36rem]:grid-cols-2">
                      <For each={[
                        ['Music', current().paths.vps_music_dir], ['Imports', current().paths.vps_imports_dir],
                        ['Database', current().paths.vps_data_dir], ['Backups', current().paths.vps_backups_dir],
                        ['Gonic data', current().paths.vps_gonic_data_dir], ['Gonic cache', current().paths.vps_gonic_cache_dir],
                      ] as const}>
                        {([label, path]) => <div><dt class="font-semibold">{label}</dt><dd class="text-[var(--color-text-muted)]">{path}</dd></div>}
                      </For>
                    </dl>
                    <pre class="no-scrollbar overflow-x-auto rounded-lg bg-[var(--color-glass-subtle)] p-2.5 text-xs">{envSnippet(current().settings)}</pre>
                    <div>
                      <Button size="sm" onClick={() => void copyEnv(current().settings)}>
                        {copied() ? t('uiCopiedEnv') : t('uiCopyVpsEnv')}
                      </Button>
                    </div>
                  </div>
                </details>
              </>
            );
          }}
        </Show>
      </div>

      {/* Confirm delete selected VPS files */}
      <ModalDialog
        open={deleteDialogPaths() !== null}
        title={t('storageFilesDeleteConfirmTitle')}
        onClose={() => { if (!deleting()) setDeleteDialogPaths(null); }}
      >
        <div class="flex flex-col gap-4">
          <p class="text-sm text-[var(--color-text-muted)]">
            {t('storageFilesDeleteConfirmBody', [deleteDialogPaths()?.length ?? 0])}
          </p>
          <Show when={(deleteDialogPaths()?.length ?? 0) > 0}>
            <ul class="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/50 p-2.5 font-mono text-xs">
              <For each={(deleteDialogPaths() ?? []).slice(0, 12)}>
                {(p) => <li class="truncate">{p}</li>}
              </For>
              <Show when={(deleteDialogPaths()?.length ?? 0) > 12}>
                <li class="text-[var(--color-text-muted)]">+{(deleteDialogPaths()?.length ?? 0) - 12}…</li>
              </Show>
            </ul>
          </Show>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" disabled={deleting()} onClick={() => setDeleteDialogPaths(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={deleting()}
              class="player-dismiss-rail !border-transparent hover:opacity-90"
              onClick={() => void confirmDeleteSelected()}
            >
              {deleting() ? t('working') : t('storageFilesDeleteSelected', [deleteDialogPaths()?.length ?? 0])}
            </Button>
          </div>
        </div>
      </ModalDialog>

      {/* Confirm force wipe ALL VPS music storage + DB orphan cleanup */}
      <ModalDialog
        open={purgeOpen()}
        title={t('storagePurgeConfirmTitle')}
        onClose={() => { if (!purging()) setPurgeOpen(false); }}
      >
        <div class="flex flex-col gap-4">
          <p class="rounded-lg bg-[var(--color-status-error-bg)] p-3 text-sm text-[var(--color-status-error-fg)]">
            {t('storagePurgeConfirmBody')}
          </p>
          <label class="grid gap-1.5 text-sm font-medium text-[var(--color-text)]">
            {t('storagePurgeConfirmInputLabel')}
            <input
              type="text"
              autocomplete="off"
              value={purgeConfirmText()}
              placeholder="DELETE"
              onInput={(e) => setPurgeConfirmText(e.currentTarget.value)}
              class="form-input w-full font-mono"
            />
          </label>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" disabled={purging()} onClick={() => setPurgeOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={purgeConfirmText().trim() !== 'DELETE' || purging()}
              class="player-dismiss-rail !border-transparent hover:opacity-90"
              onClick={() => void confirmForcePurge()}
            >
              {purging() ? t('working') : t('storagePurgeConfirmAction')}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </SettingsPanel>
  );
}
