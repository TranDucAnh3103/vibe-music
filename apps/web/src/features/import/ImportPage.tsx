import { localizeError, t } from '../../lib/i18n';
import { createEffect, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { StateView } from '../../components/StateView';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../components/ToastContext';
import {
  AlertCircleIcon,
  CheckCircleIcon,
  FolderIcon,
  LinkIcon,
  MusicNoteIcon,
  RefreshIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { startLibraryScan } from '../settings/settingsApi';
import {
  cancelImportJob,
  clearCompletedImports,
  enqueueYouTubeUrls,
  fetchImports,
  retryImportJob,
  uploadAudioFile,
  type ImportCapabilities,
  type ImportJob,
  type ImportQueueSummary,
} from './importApi';

const MAX_IMPORT_QUEUE = 50;
const ALLOWED_EXTS = new Set(['.mp3', '.flac', '.m4a', '.ogg', '.opus', '.wav', '.aac']);

interface StagedFile {
  id: string;
  file: File;
  relativePath: string;
  progress: number;
  state: 'ready' | 'uploading' | 'done' | 'error';
  error?: string | undefined;
}

interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FsEntry[]) => void, err?: () => void) => void };
}

function isSupportedAudio(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return ALLOWED_EXTS.has(name.slice(dot).toLowerCase());
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function* readAudioEntries(entry: FsEntry): AsyncGenerator<{ file: File; relativePath: string }> {
  if (entry.isFile && entry.file && isSupportedAudio(entry.name)) {
    const readFile = entry.file.bind(entry);
    const file = await new Promise<File | null>((resolve) => readFile(resolve, () => resolve(null)));
    if (file) yield { file, relativePath: entry.fullPath.replace(/^\/+/, '') };
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    while (true) {
      const batch = await new Promise<FsEntry[]>((resolve) =>
        reader.readEntries(resolve, () => resolve([])),
      );
      if (batch.length === 0) break;
      for (const child of batch) yield* readAudioEntries(child);
    }
  }
}

const importStatusLabel = {
  queued: 'importQueued',
  downloading: 'importDownloading',
  converting: 'importConverting',
  scanning: 'importScanning',
  completed: 'importCompleted',
  failed: 'importFailed',
  cancelled: 'importCancelled',
} as const;

function jobTone(status: ImportJob['status']): 'ok' | 'warn' | 'error' {
  switch (status) {
    case 'completed':
      return 'ok';
    case 'failed':
    case 'cancelled':
      return 'error';
    default:
      return 'warn';
  }
}

export function ImportPage() {
  const auth = useAuth();
  const toast = useToast();

  const [tab, setTab] = createSignal<'files' | 'youtube'>('files');
  const [capabilities, setCapabilities] = createSignal<ImportCapabilities | null>(null);
  const [summary, setSummary] = createSignal<ImportQueueSummary>({
    total: 0,
    queued: 0,
    active: 0,
    completed: 0,
    failed: 0,
  });
  const [jobs, setJobs] = createSignal<ImportJob[]>([]);
  const queueLimit = () => summary().queue_limit ?? MAX_IMPORT_QUEUE;
  const queueUsed = () => summary().queue_used ?? summary().queued + summary().active;
  const queueRemaining = () => Math.max(0, queueLimit() - queueUsed());
  const [loading, setLoading] = createSignal(true);
  const [loadErr, setLoadErr] = createSignal<string | null>(null);

  // Files & Folder uploader state
  const [staged, setStaged] = createSignal<StagedFile[]>([]);
  const [uploadFolder, setUploadFolder] = createSignal('');
  const [convertMp3, setConvertMp3] = createSignal(true);
  const [uploading, setUploading] = createSignal(false);
  const [dragActive, setDragActive] = createSignal(false);

  // YouTube queue state
  const [ytText, setYtText] = createSignal('');
  const [ytFolder, setYtFolder] = createSignal('');
  const [ytBusy, setYtBusy] = createSignal(false);
  const [ytErr, setYtErr] = createSignal<string | null>(null);

  let fileInputRef: HTMLInputElement | undefined;
  let folderInputRef: HTMLInputElement | undefined;
  let pollTimer: number | undefined;
  let disposed = false;

  const isAdmin = () => auth.user()?.role === 'admin';

  const parsedUrls = createMemo(() =>
    ytText()
      .split(/[\r\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );

  const loadQueue = async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadErr(null);
    try {
      const data = await fetchImports(100);
      setCapabilities(data.capabilities);
      setSummary(data.summary);
      setJobs(data.jobs);
    } catch (err) {
      if (!silent) setLoadErr(err instanceof Error ? err.message : 'Failed to load import queue.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const schedulePoll = () => {
    if (pollTimer !== undefined) window.clearTimeout(pollTimer);
    if (disposed || queueUsed() === 0) return;
    pollTimer = window.setTimeout(() => {
      void loadQueue(true).then(() => schedulePoll());
    }, 2000);
  };

  createEffect(() => { document.title = `${t('uiImportMusic')} | Vibe Music`; });

  onMount(() => {
    void loadQueue().then(() => schedulePoll());
  });

  onCleanup(() => {
    disposed = true;
    if (pollTimer !== undefined) window.clearTimeout(pollTimer);
  });

  const addFiles = (items: { file: File; relativePath: string }[]) => {
    const valid = items.filter((it) => isSupportedAudio(it.file.name));
    const skipped = items.length - valid.length;
    if (valid.length === 0) {
      if (skipped > 0) {
        toast.showToast({
          message: 'No supported audio files found (mp3, flac, m4a, ogg, opus, wav, aac).',
          tone: 'warn',
        });
      }
      return;
    }
    const pending = staged().filter((item) => item.state !== 'done').length;
    const accepted = valid.slice(0, Math.max(0, queueLimit() - pending));
    if (accepted.length > 0) {
      setStaged((prev) => {
        const remainingDone = queueLimit() - pending - accepted.length;
        const finished = prev.filter((item) => item.state === 'done');
        return [
          ...finished.slice(Math.max(0, finished.length - remainingDone)),
          ...prev.filter((item) => item.state !== 'done'),
          ...accepted.map((item) => ({
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            file: item.file,
            relativePath: item.relativePath,
            progress: 0,
            state: 'ready' as const,
          })),
        ];
      });
    }
    if (accepted.length < valid.length) {
      toast.showToast({ tone: 'warn', message: t('uiFileSelectionIsLimitedToItemsAdded', [queueLimit(), accepted.length]) });
    } else if (skipped > 0) {
      toast.showToast({ message: t('uiAddedAudioFilesUnsupported', [accepted.length, skipped]) });
    }
  };

  const handlePickerChange = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;
    addFiles(
      files.map((f) => ({
        file: f,
        relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      })),
    );
    input.value = '';
  };

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const dt = e.dataTransfer;
    if (!dt) return;

    const entries = Array.from(dt.items ?? [], (item) => item.webkitGetAsEntry?.() as FsEntry | null);
    if (entries.some(Boolean)) {
      const items: { file: File; relativePath: string }[] = [];
      const pending = staged().filter((item) => item.state !== 'done').length;
      const scanLimit = Math.max(0, queueLimit() - pending) + 1;
      for (const entry of entries) {
        if (!entry) continue;
        for await (const item of readAudioEntries(entry)) {
          items.push(item);
          if (items.length >= scanLimit) break;
        }
        if (items.length >= scanLimit) break;
      }
      if (!disposed) addFiles(items);
      return;
    }

    const fallback = Array.from(dt.files ?? []);
    addFiles(fallback.map((f) => ({ file: f, relativePath: f.name })));
  };

  const startUploads = async () => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    const queue = staged().filter((s) => s.state === 'ready' || s.state === 'error');
    if (queue.length === 0 || uploading() || queueRemaining() === 0) return;

    setUploading(true);
    const batchId = `upload-${Date.now()}`;
    let cursor = 0;
    let okCount = 0;
    let failCount = 0;
    let queueFull = false;
    const workerCount = Math.min(2, queueRemaining());

    const worker = async () => {
      while (cursor < queue.length && !queueFull && !disposed) {
        const item = queue[cursor++];
        if (!item) break;
        setStaged((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, state: 'uploading', progress: 0, error: undefined } : s)),
        );
        try {
          await uploadAudioFile({
            file: item.file,
            relativePath: item.relativePath,
            folder: uploadFolder().trim(),
            batchId,
            convertMp3: convertMp3(),
            csrfToken: csrf,
            onProgress: (pct) => {
              setStaged((prev) =>
                prev.map((s) => (s.id === item.id ? { ...s, progress: pct } : s)),
              );
            },
          });
          okCount += 1;
          setStaged((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, state: 'done', progress: 100 } : s)),
          );
        } catch (err) {
          if (err instanceof ApiError && err.code === 'IMPORT_QUEUE_FULL') {
            queueFull = true;
            setStaged((previous) => previous.map((s) =>
              s.id === item.id ? { ...s, state: 'ready', progress: 0 } : s,
            ));
            break;
          }
          failCount += 1;
          const msg = err instanceof Error ? err.message : 'Upload failed.';
          setStaged((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, state: 'error', error: msg } : s)),
          );
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      if (disposed) return;
      toast.showToast({
        message:
          queueFull
            ? t('uiQueueIsFullUploadedRemainingFilesAre', [okCount])
            : failCount === 0
            ? t('uiUploadedToServer', [okCount, okCount === 1 ? 'track' : 'tracks'])
            : t('uiUploadedFailed', [okCount, failCount]),
        tone: failCount === 0 && !queueFull ? 'ok' : 'warn',
      });
      await loadQueue(true);
      schedulePoll();
    } finally {
      setUploading(false);
    }
  };

  const handleEnqueueYouTube = async (e: SubmitEvent) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    const urls = parsedUrls();
    if (!csrf || !urls.length || ytBusy() || urls.length > queueRemaining()) return;

    setYtBusy(true);
    setYtErr(null);
    try {
      const res = await enqueueYouTubeUrls(urls, ytFolder().trim(), csrf);
      setYtText('');
      toast.showToast(
        res.expanded_count > 0
          ? t('uiQueuedTracksFromPlaylist', [res.jobs.length])
          : t('uiQueuedYoutube', [res.jobs.length, res.jobs.length === 1 ? 'track' : 'tracks']),
      );
      await loadQueue(true);
      schedulePoll();
    } catch (err) {
      setYtErr(err instanceof Error ? err.message : 'Failed to queue YouTube URLs.');
      if (err instanceof ApiError && err.code === 'IMPORT_QUEUE_FULL') {
        await loadQueue(true);
        schedulePoll();
      }
    } finally {
      setYtBusy(false);
    }
  };

  const handleCancel = async (id: string) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    await cancelImportJob(id, csrf);
    await loadQueue(true);
    schedulePoll();
  };

  const handleRetry = async (id: string) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    try {
      await retryImportJob(id, csrf);
    } catch (err) {
      toast.showToast({ tone: 'warn', message: err instanceof Error ? err.message : 'Could not retry import.' });
    }
    await loadQueue(true);
    schedulePoll();
  };

  const handleClearCompleted = async () => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    const removed = await clearCompletedImports(csrf);
    toast.showToast(t('uiClearedFinished', [removed, removed === 1 ? 'job' : 'jobs']));
    await loadQueue(true);
  };

  const handleScanLibrary = async () => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    try {
      await startLibraryScan(csrf);
      toast.showToast(t('uiLibraryScanStarted'));
    } catch (err) {
      toast.showToast({
        message: err instanceof Error ? err.message : 'Scan failed.',
        tone: 'error',
      });
    }
  };

  const readyCount = () => staged().filter((s) => s.state === 'ready' || s.state === 'error').length;

  return (
    <div class="motion-stage-in flex flex-col gap-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-bold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            {t('uiImportMusic2')}
          </h1>
          <p class="mt-0.5 text-sm text-[var(--color-text-muted)]">
            {t('uiUploadAudioFilesOrWholeFoldersOr')}
          </p>
        </div>

        <div class="glass-pill flex items-center gap-1 rounded-full p-1">
          <button
            type="button"
            aria-pressed={tab() === 'files'}
            onClick={() => setTab('files')}
            class={`pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${
              tab() === 'files'
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <UploadIcon class="h-3.5 w-3.5" />
            <span>{t('uiFilesFolder')}</span>
          </button>
          <button
            type="button"
            aria-pressed={tab() === 'youtube'}
            onClick={() => setTab('youtube')}
            class={`pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${
              tab() === 'youtube'
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <LinkIcon class="h-3.5 w-3.5" />
            <span>{t('uiYoutubePlaylist')}</span>
          </button>
        </div>
      </div>

      {/* Shared VPS storage quota meter */}
      <Show when={capabilities()?.storage_quota_bytes}>
        {(quotaBytes) => {
          const used = () => capabilities()!.storage_used_bytes ?? 0;
          const remaining = () => capabilities()!.storage_remaining_bytes ?? Math.max(0, quotaBytes() - used());
          const pct = () => Math.min(100, Math.round((used() / Math.max(1, quotaBytes())) * 100));
          const isFull = () => used() >= quotaBytes();
          const fmtGB = (b: number) => `${(b / (1024 * 1024 * 1024)).toFixed(b >= 1024 * 1024 * 1024 ? 1 : 2)} GB`;
          return (
            <div
              class={`glass-panel flex flex-col gap-2 rounded-2xl px-4 py-3 text-xs ${
                isFull() ? 'border border-[var(--color-status-error-fg)]/40' : ''
              }`}
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-semibold text-[var(--color-text)]">
                  {t('uiSharedStorage')} {fmtGB(used())} / {fmtGB(quotaBytes())}
                </span>
                <span class="tabular-nums text-[var(--color-text-muted)]">
                  {isFull()
                    ? t('uiStorageFullAskAnAdminToExpand')
                    : t('uiFree', [fmtGB(remaining()), pct()])}
                </span>
              </div>
              <progress
                class="import-progress w-full"
                value={pct()}
                max={100}
                aria-label={t('uiSharedStorageUsage')}
              />
            </div>
          );
        }}
      </Show>

      {/* Capability notice if server lacks directory or yt-dlp */}
      <Show when={capabilities() && (!capabilities()!.import_dir_configured || (tab() === 'youtube' && !capabilities()!.yt_dlp_available))}>
        <div
          role="status"
          class="flex items-start gap-3 rounded-2xl border border-[var(--color-status-warn-fg)]/30 bg-[var(--color-status-warn-bg)] px-4 py-3 text-sm text-[var(--color-status-warn-fg)]"
        >
          <AlertCircleIcon class="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <Show when={!capabilities()!.import_dir_configured}>
              <span>
                {t('importDirectoryMissing', ['MUSIC_IMPORT_DIR'])}
              </span>
            </Show>
            <Show when={capabilities()!.import_dir_configured && !capabilities()!.yt_dlp_available}>
              <span>
                <code>yt-dlp</code> {t('uiIsNotAvailableInThisEnvironmentRebuild')}
              </span>
            </Show>
          </p>
        </div>
      </Show>

      {/* FILES & FOLDER UPLOADER */}
      <Show when={queueRemaining() === 0}>
        <p class="text-sm text-[var(--color-status-warn-fg)]">
          {t('uiTheImportQueueIsFullWaitFor')}
        </p>
      </Show>

      <Show when={tab() === 'files'}>
        <section class="glass-card flex flex-col gap-5 rounded-3xl p-5 sm:p-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => void handleDrop(e)}
            class={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition-colors sm:py-10 ${
              dragActive()
                ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)]'
                : 'border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/40'
            }`}
          >
            <span class="glass-pill inline-flex h-12 w-12 items-center justify-center rounded-2xl text-[var(--color-accent)]">
              <MusicNoteIcon class="h-6 w-6" />
            </span>
            <div>
              <p class="text-sm font-semibold text-[var(--color-text)]">
                {t('uiDropAudioFilesOrAlbumFoldersHere')}
              </p>
              <p class="mt-0.5 text-xs text-[var(--color-text-muted)]">
                MP3, FLAC, M4A, OGG, OPUS, WAV, AAC · {t('upTo')}{' '}
                {capabilities() ? formatBytes(capabilities()!.max_upload_bytes) : '64 MB'} {t('perFile')}
              </p>
            </div>
            <div class="mobile-control-row flex flex-wrap items-center justify-center gap-2 pt-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".mp3,.flac,.m4a,.ogg,.opus,.wav,.aac,audio/*"
                class="hidden"
                onChange={handlePickerChange}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                class="hidden"
                onChange={handlePickerChange}
              />
              <Button variant="primary" size="sm" onClick={() => fileInputRef?.click()}>
                <UploadIcon class="h-4 w-4" />
                <span>{t('uiChooseFiles')}</span>
              </Button>
              <Button variant="secondary" size="sm" onClick={() => folderInputRef?.click()}>
                <FolderIcon class="h-4 w-4" />
                <span>{t('uiChooseFolder')}</span>
              </Button>
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div class="flex flex-col gap-1.5">
              <label for="upload-folder-input" class="text-xs font-medium text-[var(--color-text)]">
                {t('uiDestinationAlbumFolderOptional')}
              </label>
              <input
                id="upload-folder-input"
                type="text"
                value={uploadFolder()}
                onInput={(e) => setUploadFolder(e.currentTarget.value)}
                placeholder={t('uiEGWeekendFavorites')}
                class="form-input min-h-10 rounded-xl py-2 text-sm"
              />
            </div>

            <label class="glass-pill inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl px-3.5 text-xs font-medium text-[var(--color-text)]">
              <input
                type="checkbox"
                checked={convertMp3()}
                onChange={(e) => setConvertMp3(e.currentTarget.checked)}
                class="h-4 w-4 accent-[var(--color-accent)]"
              />
              <span>{t('uiAutoConvertNonMp3ToMp3')}</span>
            </label>
          </div>

          <Show when={staged().length > 0}>
            <div class="flex flex-col gap-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="tabular-nums text-xs font-semibold text-[var(--color-text)]">
                  {staged().length} {staged().length === 1 ? 'file' : 'files'} {t('uiSelected')}
                </p>
                <div class="mobile-control-row flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={uploading()}
                    onClick={() => setStaged([])}
                  >
                    {t('uiClearList')}
                  </Button>
                  <Show when={readyCount() > 0 || uploading()}>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={uploading() || readyCount() === 0 || queueRemaining() === 0}
                      onClick={() => void startUploads()}
                    >
                      <UploadIcon class="h-4 w-4" />
                      <span>
                        {uploading()
                          ? t('uiUploading')
                          : t('uiUpload', [readyCount(), readyCount() === 1 ? 'file' : 'files'])}
                      </span>
                    </Button>
                  </Show>
                </div>
              </div>

              <ul class="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
                <For each={staged()}>
                  {(item) => (
                    <li class="rounded-xl bg-[var(--color-glass-subtle)]/65 px-3 py-2.5">
                      <div class="flex items-center justify-between gap-2">
                        <div class="min-w-0 flex-1">
                          <p class="truncate text-xs font-semibold text-[var(--color-text)]">
                            {item.relativePath}
                          </p>
                          <p class="tabular-nums text-[11px] text-[var(--color-text-muted)]">
                            {formatBytes(item.file.size)}
                            <Show when={item.error}>
                              <span class="ml-2 text-[var(--color-status-error-fg)]">
                                {localizeError(item.error ?? '', 'importJobError')}
                              </span>
                            </Show>
                          </p>
                        </div>
                        <Show when={item.state === 'done'}>
                          <CheckCircleIcon class="h-4 w-4 shrink-0 text-[var(--color-status-ok-fg)]" />
                        </Show>
                        <Show when={item.state !== 'uploading' && item.state !== 'done'}>
                          <button
                            type="button"
                            aria-label={t('uiRemove', [item.file.name])}
                            onClick={() => setStaged((prev) => prev.filter((s) => s.id !== item.id))}
                            class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)]"
                          >
                            <XIcon class="h-3.5 w-3.5" />
                          </button>
                        </Show>
                      </div>
                      <Show when={item.state === 'uploading' || item.state === 'done'}>
                        <progress
                          aria-label={t('uiUploadProgressFor', [item.file.name])}
                          max={100}
                          value={item.progress}
                          class="import-progress mt-2"
                        />
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>
        </section>
      </Show>

      {/* YOUTUBE SINGLE / PLAYLIST / MULTI-URL QUEUE */}
      <Show when={tab() === 'youtube'}>
        <form
          onSubmit={(e) => void handleEnqueueYouTube(e)}
          class="glass-card flex flex-col gap-4 rounded-3xl p-5 sm:p-6"
        >
          <Show when={ytErr()}>
            {(msg) => (
              <p
                role="alert"
                class="rounded-xl bg-[var(--color-status-error-bg)] px-4 py-2.5 text-xs font-medium text-[var(--color-status-error-fg)]"
              >
                {msg()}
              </p>
            )}
          </Show>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <label for="yt-urls-input" class="text-sm font-semibold text-[var(--color-text)]">
                {t('uiYoutubeVideoOrPlaylistLinks')}
              </label>
              <span class="glass-pill tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                {t(parsedUrls().length === 1 ? 'oneLink' : 'manyLinks', [parsedUrls().length])}
              </span>
            </div>
            <textarea
              id="yt-urls-input"
              rows={4}
              value={ytText()}
              onInput={(e) => setYtText(e.currentTarget.value)}
              placeholder={`${t('importLinksHint')}\nhttps://www.youtube.com/watch?v=...\nhttps://www.youtube.com/playlist?list=...`}
              class="form-input min-h-28 rounded-2xl text-sm"
            />
            <p class="text-xs text-[var(--color-text-muted)]">
              {t('uiPlaylistLinksAreAutomaticallyExpandedIntoIndividual')}
            </p>
          </div>

          <div class="flex flex-wrap items-end justify-between gap-3">
            <div class="min-w-[200px] flex-1">
              <label for="yt-folder-input" class="text-xs font-medium text-[var(--color-text)]">
                {t('uiFolderAlbumNameOptional')}
              </label>
              <input
                id="yt-folder-input"
                type="text"
                value={ytFolder()}
                onInput={(e) => setYtFolder(e.currentTarget.value)}
                placeholder={t('uiDefaultsToPlaylistTitle')}
                class="form-input mt-1 min-h-10 rounded-xl py-2 text-sm"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              disabled={ytBusy() || !parsedUrls().length || parsedUrls().length > queueRemaining()}
            >
              <LinkIcon class="h-4 w-4" />
              <span>{ytBusy() ? t('uiExpandingQueueing') : t('uiQueueMp3Download')}</span>
            </Button>
          </div>
        </form>
      </Show>

      {/* LIVE SERVER IMPORT QUEUE */}
      <section class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)]">
              {t('uiServerImportQueue')}
            </h2>
            <span class="text-sm font-semibold tabular-nums text-[var(--color-text-muted)]">
              {queueUsed()} / {queueLimit()} {t('uiSlotsUsed')}
            </span>
            <Show when={summary().queued > 0}>
              <StatusBadge tone="warn" label={t('uiQueued2', [summary().queued])} />
            </Show>
            <Show when={summary().active > 0}>
              <StatusBadge tone="warn" label={t('uiActive', [summary().active])} />
            </Show>
            <Show when={summary().completed > 0}>
              <StatusBadge tone="ok" label={t('uiDone2', [summary().completed])} />
            </Show>
            <Show when={summary().failed > 0}>
              <StatusBadge tone="error" label={t('uiFailed', [summary().failed])} />
            </Show>
          </div>

          <div class="mobile-control-row flex items-center gap-2">
            <Show when={isAdmin()}>
              <Button variant="secondary" size="sm" onClick={() => void handleScanLibrary()}>
                <RefreshIcon class="h-3.5 w-3.5" />
                <span>{t('uiScanLibrary')}</span>
              </Button>
            </Show>
            <Show when={summary().completed > 0 || summary().failed > 0}>
              <Button variant="ghost" size="sm" onClick={() => void handleClearCompleted()}>
                <TrashIcon class="h-3.5 w-3.5" />
                <span>{t('uiClearFinished')}</span>
              </Button>
            </Show>
          </div>
        </div>

        <div role="status" aria-live="polite" class="visually-hidden">
          {t('importQueueSummary', [summary().active, summary().queued])}
        </div>

        <Show when={loading()}>
          <StateView kind="loading" title={t('uiLoadingImportQueue')} description={t('uiCheckingServerJobs')} />
        </Show>

        <Show when={!loading() && loadErr()}>
          {(msg) => (
            <StateView
              kind="error"
              title={t('uiQueueUnavailable')}
              description={msg()}
              onRetry={() => void loadQueue()}
            />
          )}
        </Show>

        <Show when={!loading() && !loadErr() && jobs().length === 0}>
          <StateView
            kind="empty"
            title={t('uiNoImportJobsYet')}
            description={t('uiUploadFilesOrPasteAYoutubeLink')}
          />
        </Show>

        <Show when={!loading() && !loadErr() && jobs().length > 0}>
          <ul class="flex flex-col gap-2">
            <For each={jobs()}>
              {(job) => {
                const isActive = () =>
                  job.status === 'queued' ||
                  job.status === 'downloading' ||
                  job.status === 'converting' ||
                  job.status === 'scanning';
                return (
                  <li class="glass-card flex flex-col gap-2 rounded-2xl p-3.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="min-w-0 flex-1">
                        <p class="truncate text-sm font-semibold text-[var(--color-text)]">
                          {job.title}
                        </p>
                        <p class="truncate text-xs text-[var(--color-text-muted)]">
                          {job.source_type === 'youtube' ? 'YouTube → MP3' : t('uiFileUpload')}
                          <Show when={job.target_folder}>
                            <span> &middot; {job.target_folder}</span>
                          </Show>
                          <Show when={job.artist}>
                            <span> &middot; {job.artist}</span>
                          </Show>
                        </p>
                      </div>
                      <div class="flex shrink-0 items-center gap-1.5">
                        <StatusBadge
                          tone={jobTone(job.status)}
                          label={
                            job.status === 'downloading' && job.progress > 0
                              ? t('jobDownloadProgress', [job.progress])
                              : t(importStatusLabel[job.status])
                          }
                        />
                        <Show when={isActive()}>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('uiCancel', [job.title])}
                            onClick={() => void handleCancel(job.id)}
                          >
                            {t('cancel')}
                          </Button>
                        </Show>
                        <Show
                          when={
                            job.source_type === 'youtube' &&
                            (job.status === 'failed' || job.status === 'cancelled')
                          }
                        >
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={t('uiRetry2', [job.title])}
                            disabled={queueRemaining() === 0}
                            onClick={() => void handleRetry(job.id)}
                          >
                            {t('uiRetry')}
                          </Button>
                        </Show>
                      </div>
                    </div>

                    <Show when={isActive() && job.status !== 'queued'}>
                      <progress
                        aria-label={t('uiImportProgressFor', [job.title])}
                        max={100}
                        value={job.progress > 0 ? job.progress : undefined}
                        class="import-progress"
                      />
                    </Show>

                    <Show when={job.error_message}>
                      <p class="text-xs text-[var(--color-status-error-fg)]">{localizeError(job.error_message ?? '', 'importJobError')}</p>
                    </Show>
                    <Show when={job.status === 'completed' && job.output_path}>
                      <p class="truncate font-mono text-[11px] text-[var(--color-text-muted)]">
                        {job.output_path}
                      </p>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </section>
    </div>
  );
}
