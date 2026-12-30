import { localizeError, t } from '../../lib/i18n';
import { loadFileFailures, saveFileFailures, type ImportFileFailure } from './importRecovery';
import { createLongPress } from '../../lib/longPress';
import { createEffect, For, Show, createMemo, createSignal, onCleanup, onMount, untrack } from 'solid-js';
import { A } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { ModalDialog } from '../../components/ModalDialog';
import { SkeletonCardRows } from '../../components/Skeleton';
import { StateView } from '../../components/StateView';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../components/ToastContext';
import {
  AlertCircleIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  DiscIcon,
  DownloadIcon,
  EditIcon,
  FolderIcon,
  LibraryIcon,
  LinkIcon,
  MoreHorizontalIcon,
  MusicNoteIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { ConfirmDeleteDialog } from '../library/LibraryCrudDialogs';
import { useMusicData } from '../library/musicDataContext';
import { metadataText } from '../library/libraryApi';
import { useTrackMenu, type CustomMenuAction } from '../library/TrackContextMenu';
import { startLibraryScan } from '../settings/settingsApi';
import {
  bulkCancelImports,
  bulkDeleteImports,
  bulkRetryImports,
  cancelImportJob,
  clearCompletedImports,
  deleteImportJob,
  enqueueYouTubeUrls,
  fetchImports,
  probeYouTubeUrl,
  retryImportJob,
  setImportQueuePaused,
  updateImportJob,
  uploadAudioFile,
  type ImportCapabilities,
  type ImportJob,
  type ImportQueueSummary,
  type YouTubeProbeResult,
} from './importApi';
import {
  MAX_CHUNK_AUTO_RETRIES,
  MAX_MIX_VIDEOS,
  YOUTUBE_CHUNK_SIZE,
  createYouTubeBatchPlan,
  isYouTubeMixUrl,
  isYouTubePlaylistUrl,
  loadSavedYouTubeBatch,
  parseYouTubeLinks,
  saveYouTubeBatch,
  youtubeDedupeKey,
  type YouTubeBatchPlan,
  type YouTubeChunkState,
} from './youtubeBatch';

const MAX_IMPORT_QUEUE = 50;
const YOUTUBE_PREVIEW_ROWS = 5;
const MAX_COVER_BYTES = 4 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['.mp3', '.flac', '.m4a', '.ogg', '.opus', '.wav', '.aac']);
const ALLOWED_COVER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_COVER_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const COMPANION_COVER_ORDER = [
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'cover.webp',
  'folder.jpg',
  'folder.jpeg',
  'folder.png',
  'folder.webp',
  'front.jpg',
  'front.png',
];

interface StagedFile {
  id: string;
  file: File;
  companionCover?: File | undefined;
  relativePath: string;
  progress: number;
  state: 'ready' | 'uploading' | 'done' | 'error';
  error?: string | undefined;
  title: string;
  artist: string;
  album: string;
  trackNumber: string;
  titleEdited: boolean;
  artistEdited: boolean;
  albumEdited: boolean;
  trackEdited: boolean;
  expanded: boolean;
}

interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FsEntry[]) => void, err?: () => void) => void };
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  return name.slice(dot).toLowerCase();
}

function isSupportedAudio(name: string): boolean {
  return ALLOWED_EXTS.has(fileExtension(name));
}

function isSupportedCover(file: File): boolean {
  const mime = file.type.toLowerCase();
  if (mime && ALLOWED_COVER_TYPES.has(mime)) return true;
  if (!mime || mime === 'application/octet-stream') {
    return ALLOWED_COVER_EXTS.has(fileExtension(file.name));
  }
  return false;
}

function companionCoverRank(name: string): number {
  return COMPANION_COVER_ORDER.indexOf(name.toLowerCase());
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseOptionalYear(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d{4}$/.test(trimmed)) return undefined;
  const num = Number(trimmed);
  return num >= 1900 && num <= 2100 ? num : undefined;
}

function parseOptionalTrack(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d{1,3}$/.test(trimmed)) return undefined;
  const num = Number(trimmed);
  return num >= 1 && num <= 999 ? num : undefined;
}

function sourceFolder(relativePath: string) {
  const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.slice(0, -1).join('/');
}

function parseTrackDefaults(fileName: string): {
  title: string;
  artist: string;
  album: string;
  trackNumber: string;
} {
  const ext = fileExtension(fileName);
  const stem = (ext ? fileName.slice(0, -ext.length) : fileName).replace(/_/g, ' ').trim();

  let trackNumber = '';
  let title = stem;
  const trackMatch = stem.match(/^\s*(\d{1,3})\s*[-.)]\s*(.+)\s*$/);
  if (trackMatch) {
    trackNumber = String(Number(trackMatch[1]));
    title = (trackMatch[2] ?? '').trim();
    const titled = title.match(/^.+?\s+[-–—]\s+(.+)$/);
    if (titled?.[1]) title = titled[1].trim();
  }

  return { title, artist: '', album: '', trackNumber };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatImportError(raw: string): string {
  if (raw === 'this audio is already queued or in the library') return t('importDuplicateAudio');
  if (!raw) return t('importJobError');
  const localized = localizeError(raw, 'importJobError');
  if (localized === t('importJobError') && raw !== t('importJobError')) {
    return raw;
  }
  return localized;
}

async function* readImportEntries(entry: FsEntry): AsyncGenerator<{ file: File; relativePath: string }> {
  if (entry.isFile && entry.file && (isSupportedAudio(entry.name) || companionCoverRank(entry.name) >= 0)) {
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
      for (const child of batch) yield* readImportEntries(child);
    }
  }
}

function safeCreateObjectUrl(file: File): string | null {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  try {
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

function safeRevokeObjectUrl(url: string | null) {
  if (!url) return;
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore revoke errors in constrained environments.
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
  const musicData = useMusicData();
  const auth = useAuth();
  const toast = useToast();
  const trackMenu = useTrackMenu();

  const [tab, setTab] = createSignal<'files' | 'youtube'>('files');
  const [editJobTarget, setEditJobTarget] = createSignal<ImportJob | null>(null);
  const [editJobBusy, setEditJobBusy] = createSignal(false);
  const [deleteJobTarget, setDeleteJobTarget] = createSignal<ImportJob | null>(null);
  const [deleteJobBusy, setDeleteJobBusy] = createSignal(false);
  const [selectedJobIds, setSelectedJobIds] = createSignal<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = createSignal(false);
  const [bulkConfirm, setBulkConfirm] = createSignal<'cancelAll' | 'deleteSelected' | 'deleteAll' | null>(null);
  const [capabilities, setCapabilities] = createSignal<ImportCapabilities | null>(null);
  const [summary, setSummary] = createSignal<ImportQueueSummary>({
    total: 0,
    queued: 0,
    active: 0,
    completed: 0,
    failed: 0,
    paused: false,
  });
  const [jobs, setJobs] = createSignal<ImportJob[]>([]);
  const [failuresOnly, setFailuresOnly] = createSignal(false);
  const [fileFailures, setFileFailures] = createSignal<ImportFileFailure[]>([]);
  createEffect(() => {
    const userId = auth.user()?.id;
    setFileFailures(userId ? loadFileFailures(userId) : []);
  });
  const rememberFileFailure = (userId: string, path: string, failure?: ImportFileFailure) => {
    if (!userId || auth.user()?.id !== userId) return;
    const remaining = fileFailures().filter((entry) => entry.path !== path);
    const updated = (failure ? [failure, ...remaining] : remaining).slice(0, 200);
    setFileFailures(updated);
    saveFileFailures(userId, updated);
  };
  const unsuccessfulJobs = createMemo(() => jobs().filter((job) => job.status === "failed" || job.status === "cancelled"));
  const visibleJobs = () => failuresOnly() ? unsuccessfulJobs() : jobs();
  const queuePaused = () => Boolean(summary().paused);
  const waitingCount = () => summary().queued + summary().active;
  const queueLimit = () => summary().queue_limit ?? MAX_IMPORT_QUEUE;
  const queueUsed = () => summary().queue_used ?? summary().queued + summary().active;
  const queueRemaining = () => Math.max(0, queueLimit() - queueUsed());
  const [loading, setLoading] = createSignal(true);
  const [loadErr, setLoadErr] = createSignal<string | null>(null);

  // Files & Folder uploader state
  const [staged, setStaged] = createSignal<StagedFile[]>([]);
  const [uploadFolder, setUploadFolder] = createSignal('');
  const [convertMp3, setConvertMp3] = createSignal(true);
  const [organizeFiles, setOrganizeFiles] = createSignal(true);
  const [uploading, setUploading] = createSignal(false);
  const [dragActive, setDragActive] = createSignal(false);

  // Batch metadata & cover art state
  const [metaOpen, setMetaOpen] = createSignal(true);
  const [metaArtist, setMetaArtist] = createSignal('');
  const [metaAlbumArtist, setMetaAlbumArtist] = createSignal('');
  const [metaAlbum, setMetaAlbum] = createSignal('');
  const [metaGenre, setMetaGenre] = createSignal('');
  const [metaYear, setMetaYear] = createSignal('');
  const [coverFile, setCoverFile] = createSignal<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = createSignal<string | null>(null);
  const [coverAutoDetected, setCoverAutoDetected] = createSignal(false);
  const [coverDragActive, setCoverDragActive] = createSignal(false);
  const [coverErr, setCoverErr] = createSignal<string | null>(null);

  // YouTube queue state
  const [ytText, setYtText] = createSignal('');
  const [ytFolder, setYtFolder] = createSignal('');
  const [ytBusy, setYtBusy] = createSignal(false);
  const [ytErr, setYtErr] = createSignal<string | null>(null);
  const [ytMetaOpen, setYtMetaOpen] = createSignal(true);
  const [ytTitle, setYtTitle] = createSignal('');
  const [ytArtist, setYtArtist] = createSignal('');
  const [ytAlbumArtist, setYtAlbumArtist] = createSignal('');
  const [ytAlbum, setYtAlbum] = createSignal('');
  const [ytGenre, setYtGenre] = createSignal('');
  const [ytYear, setYtYear] = createSignal('');
  const [ytOrganize, setYtOrganize] = createSignal(true);
  const [ytFetchMeta, setYtFetchMeta] = createSignal(true);
  const [probing, setProbing] = createSignal(false);
  const [probeErr, setProbeErr] = createSignal<string | null>(null);
  const [probeResult, setProbeResult] = createSignal<YouTubeProbeResult | null>(null);
  const [probedUrl, setProbedUrl] = createSignal<string | null>(null);
  const [probeThumbFailed, setProbeThumbFailed] = createSignal(false);
  const [showAllProbeEntries, setShowAllProbeEntries] = createSignal(false);
  const [batchPlan, setBatchPlan] = createSignal<YouTubeBatchPlan | null>(null);
  const [batchDispatching, setBatchDispatching] = createSignal(false);

  let fileInputRef: HTMLInputElement | undefined;
  let folderInputRef: HTMLInputElement | undefined;
  let coverInputRef: HTMLInputElement | undefined;
  let ytTxtInputRef: HTMLInputElement | undefined;
  let selectAllRef: HTMLInputElement | undefined;
  let pollTimer: number | undefined;
  let queueRequest = 0;
  let probeController: AbortController | undefined;
  let disposed = false;

  const isAdmin = () => auth.user()?.role === 'admin';

  const parsedLinkInfo = createMemo(() => parseYouTubeLinks(ytText()));
  const parsedUrls = createMemo(() => parsedLinkInfo().urls);
  const singleMixCandidate = createMemo(() => parsedUrls().length === 1 && isYouTubeMixUrl(parsedUrls()[0]!));
  const singlePlaylistCandidate = createMemo(
    () => parsedUrls().length === 1 && isYouTubePlaylistUrl(parsedUrls()[0]!) && !singleMixCandidate(),
  );
  const plannedChunkCount = createMemo(() => {
    const count = parsedUrls().length;
    if (count <= YOUTUBE_CHUNK_SIZE) return 0;
    return Math.ceil(count / YOUTUBE_CHUNK_SIZE);
  });

  const canProbe = createMemo(() => parsedUrls().length === 1 && isValidHttpUrl(parsedUrls()[0]!));
  const isPlaylistOrBatchInput = createMemo(
    () =>
      parsedUrls().length > 1 ||
      singleMixCandidate() ||
      singlePlaylistCandidate() ||
      Boolean(probeResult()?.is_playlist),
  );

  const hasImportFailures = () => unsuccessfulJobs().length > 0 || fileFailures().length > 0 ||
    (batchPlan()?.chunks.some((chunk) => chunk.failedUrls.length > 0) ?? false);

  const selectedJobs = createMemo(() => {
    const sel = selectedJobIds();
    if (sel.size === 0) return [] as ImportJob[];
    return visibleJobs().filter((j) => sel.has(j.id));
  });
  const allJobsSelected = createMemo(
    () => visibleJobs().length > 0 && selectedJobs().length === visibleJobs().length,
  );
  const someJobsSelected = createMemo(
    () => selectedJobs().length > 0 && selectedJobs().length < visibleJobs().length,
  );
  const selectedPendingCount = createMemo(
    () =>
      selectedJobs().filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'downloading' ||
          j.status === 'converting' ||
          j.status === 'scanning',
      ).length,
  );
  const selectedRetryableCount = createMemo(
    () =>
      selectedJobs().filter(
        (j) => j.source_type === 'youtube' && (j.status === 'failed' || j.status === 'cancelled'),
      ).length,
  );

  // Prune stale selection IDs whenever queue rows change.
  createEffect(() => {
    const validIds = new Set(jobs().map((j) => j.id));
    const current = selectedJobIds();
    if (current.size === 0) return;
    let changed = false;
    const next = new Set<string>();
    for (const id of current) {
      if (validIds.has(id)) {
        next.add(id);
      } else {
        changed = true;
      }
    }
    if (changed) setSelectedJobIds(next);
  });

  createEffect(() => {
    if (selectAllRef) {
      selectAllRef.indeterminate = someJobsSelected();
    }
  });

  const filledFileMetaCount = createMemo(() => {
    let count = 0;
    if (metaArtist().trim()) count += 1;
    if (metaAlbumArtist().trim()) count += 1;
    if (metaAlbum().trim()) count += 1;
    if (metaGenre().trim()) count += 1;
    if (parseOptionalYear(metaYear()) !== undefined) count += 1;
    return count;
  });

  const filledYtMetaCount = createMemo(() => {
    let count = 0;
    if (!isPlaylistOrBatchInput() && ytTitle().trim()) count += 1;
    if (!isPlaylistOrBatchInput() && ytArtist().trim()) count += 1;
    if (ytAlbumArtist().trim()) count += 1;
    if (ytAlbum().trim()) count += 1;
    if (ytGenre().trim()) count += 1;
    if (parseOptionalYear(ytYear()) !== undefined) count += 1;
    return count;
  });

  const applyCoverFile = (file: File, autoDetected = false): boolean => {
    if (!isSupportedCover(file)) {
      const msg = t('uiCoverInvalidType');
      setCoverErr(msg);
      if (!autoDetected) toast.showToast({ tone: 'warn', message: msg });
      return false;
    }
    if (file.size > MAX_COVER_BYTES) {
      const msg = t('uiCoverTooLarge');
      setCoverErr(msg);
      if (!autoDetected) toast.showToast({ tone: 'warn', message: msg });
      return false;
    }
    setCoverErr(null);
    safeRevokeObjectUrl(coverPreviewUrl());
    setCoverFile(file);
    setCoverPreviewUrl(safeCreateObjectUrl(file));
    setCoverAutoDetected(autoDetected);
    if (autoDetected) {
      toast.showToast(t('uiCoverDetectedToast', [file.name]));
    }
    return true;
  };

  const clearCover = () => {
    safeRevokeObjectUrl(coverPreviewUrl());
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setCoverAutoDetected(false);
    setCoverErr(null);
  };

  const removeCover = () => {
    setStaged((items) => items.map((item) => ({ ...item, companionCover: undefined })));
    clearCover();
  };

  const clearYoutubeMetadata = () => {
    setYtTitle('');
    setYtArtist('');
    setYtAlbumArtist('');
    setYtAlbum('');
    setYtGenre('');
    setYtYear('');
    setYtFolder('');
  };

  const applyQueueChanges = (upsert: readonly ImportJob[] = [], removedIDs: readonly string[] = []) => {
    queueRequest++;
    const changedIDs = new Set([...removedIDs, ...upsert.map((job) => job.id)]);
    const next = [...upsert, ...jobs().filter((job) => !changedIDs.has(job.id))]
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
      .slice(0, 100);
    const queued = next.filter((job) => job.status === 'queued').length;
    const active = next.filter((job) => job.status === 'downloading' || job.status === 'converting' || job.status === 'scanning').length;
    setJobs(next);
    if (removedIDs.length) {
      const removed = new Set(removedIDs);
      setSelectedJobIds((previous) => new Set([...previous].filter((id) => !removed.has(id))));
    }
    setSummary((previous) => ({
      ...previous, total: next.length, queued, active,
      completed: next.filter((job) => job.status === 'completed').length,
      failed: next.filter((job) => job.status === 'failed' || job.status === 'cancelled').length,
      queue_used: Math.max(0, (previous.queue_used ?? previous.queued + previous.active) - previous.queued - previous.active + queued + active),
    }));
    if (upsert.length) musicData.observeImportJobs(upsert, true);
  };

  const loadQueue = async (silent = false) => {
    const request = ++queueRequest;
    if (!silent) setLoading(true);
    setLoadErr(null);
    try {
      const data = await fetchImports(200);
      if (disposed || request !== queueRequest) return;
      setCapabilities(data.capabilities);
      setSummary(data.summary);
      setJobs(data.jobs);
      musicData.observeImportJobs(data.jobs);
    } catch (err) {
      if (!disposed && request === queueRequest && !silent) setLoadErr(err instanceof Error ? err.message : t('uiFailedToLoadImportQueue'));
    } finally {
      if (!disposed && request === queueRequest) setLoading(false);
    }
  };

  const schedulePoll = () => {
    if (pollTimer !== undefined) window.clearTimeout(pollTimer);
    if (queuePaused() && summary().active === 0) return;
    const hasPendingBatch = Boolean(
      batchPlan() &&
        !batchPlan()!.paused &&
        !queuePaused() &&
        batchPlan()!.chunks.some((c) => c.status === 'pending' || c.status === 'active'),
    );
    if (disposed || (queueUsed() === 0 && !hasPendingBatch)) return;
    pollTimer = window.setTimeout(() => {
      void loadQueue(true)
        .then(() => {
          if (!queuePaused()) return advanceBatchPlan();
          return undefined;
        })
        .then(() => schedulePoll());
    }, 1000);
  };

  const persistBatch = (next: YouTubeBatchPlan | null) => {
    setBatchPlan(next);
    const uid = auth.user()?.id ?? '';
    if (uid) saveYouTubeBatch(uid, next);
  };

  const batchTotals = createMemo(() => {
    const plan = batchPlan();
    if (!plan) return { completed: 0, failed: 0, active: 0, pending: 0, total: 0 };
    let completed = 0;
    let failed = 0;
    let active = 0;
    let pending = 0;
    for (const chunk of plan.chunks) {
      completed += chunk.completedUrls.length;
      failed += chunk.failedUrls.length;
      const seen = chunk.completedUrls.length + chunk.failedUrls.length;
      const queuedNotDone = Math.max(0, chunk.queuedUrls.length - seen);
      active += queuedNotDone;
      pending += Math.max(0, chunk.urls.length - chunk.queuedUrls.length);
    }
    return { completed, failed, active, pending, total: plan.totalUrls };
  });

  // Syncs server job outcomes into the local chunk plan, auto-retries transient
  // failures up to MAX_CHUNK_AUTO_RETRIES, and feeds the next chunk when slots open.
  const advanceBatchPlan = async () => {
    const plan = batchPlan();
    const csrf = auth.csrfToken();
    if (!plan || !csrf || batchDispatching() || disposed) return;

    const currentJobs = jobs();
    const jobsByUrl = new Map<string, ImportJob>();
    for (const job of currentJobs) {
      if (job.batch_id === plan.batchId && job.source_url) {
        const key = youtubeDedupeKey(job.source_url);
        const prev = jobsByUrl.get(key);
        if (!prev || job.updated_at >= prev.updated_at) {
          jobsByUrl.set(key, job);
        }
      }
    }

    let changed = false;
    const retryJobs: { jobId: string; url: string; chunkIdx: number }[] = [];
    const nextChunks = plan.chunks.map((chunk) => {
      const completedSet = new Set(chunk.completedUrls);
      const failedSet = new Set(chunk.failedUrls);
      const queuedSet = new Set(chunk.queuedUrls);
      const attempts = { ...chunk.attemptsByUrl };
      let chunkChanged = false;

      for (const u of chunk.urls) {
        const matched = jobsByUrl.get(youtubeDedupeKey(u));
        if (!matched) continue;
        if (!queuedSet.has(u)) {
          queuedSet.add(u);
          chunkChanged = true;
        }
        if (matched.status === 'completed') {
          if (!completedSet.has(u)) {
            completedSet.add(u);
            failedSet.delete(u);
            chunkChanged = true;
          }
        } else if (matched.status === 'failed' && matched.error_message === 'this audio is already queued or in the library') {
          if (!completedSet.has(u)) {
            completedSet.add(u);
            failedSet.delete(u);
            chunkChanged = true;
          }
        } else if (matched.status === 'failed') {
          const tries = attempts[u] ?? 1;
          if (!plan.paused && tries < MAX_CHUNK_AUTO_RETRIES + 1) {
            retryJobs.push({ jobId: matched.id, url: u, chunkIdx: chunk.index });
          } else if (!failedSet.has(u)) {
            failedSet.add(u);
            chunkChanged = true;
          }
        }
      }

      const queuedUrls = Array.from(queuedSet);
      const completedUrls = Array.from(completedSet);
      const failedUrls = Array.from(failedSet);
      let status: YouTubeChunkState['status'] = chunk.status;
      if (completedUrls.length === chunk.urls.length) {
        status = 'done';
      } else if (completedUrls.length + failedUrls.length >= chunk.urls.length) {
        status = failedUrls.length > 0 ? 'failed' : 'done';
      } else if (queuedUrls.length > 0) {
        status = 'active';
      } else {
        status = 'pending';
      }
      if (status !== chunk.status) chunkChanged = true;
      if (!chunkChanged) return chunk;
      changed = true;
      return { ...chunk, queuedUrls, completedUrls, failedUrls, attemptsByUrl: attempts, status };
    });

    let workingPlan: YouTubeBatchPlan = changed ? { ...plan, chunks: nextChunks } : plan;
    if (changed) persistBatch(workingPlan);

    if (workingPlan.paused) return;

    let slots = queueRemaining();
    if (slots <= 0) return;

    // 1. Auto-retry failed jobs inside active/failed chunks before advancing further.
    let retriedCount = 0;
    for (const item of retryJobs) {
      if (slots <= 0) break;
      try {
        await retryImportJob(item.jobId, csrf);
        slots -= 1;
        retriedCount += 1;
        const c = workingPlan.chunks[item.chunkIdx];
        if (c) {
          const nextAttempts = { ...c.attemptsByUrl, [item.url]: (c.attemptsByUrl[item.url] ?? 1) + 1 };
          const updatedChunks = workingPlan.chunks.map((ch) =>
            ch.index === item.chunkIdx
              ? {
                  ...ch,
                  attemptsByUrl: nextAttempts,
                  failedUrls: ch.failedUrls.filter((u) => u !== item.url),
                  status: 'active' as const,
                }
              : ch,
          );
          workingPlan = { ...workingPlan, chunks: updatedChunks };
        }
      } catch {
        break;
      }
    }
    if (retriedCount > 0) {
      persistBatch(workingPlan);
      toast.showToast(t('ytBatchAutoRetryToast', [retriedCount]));
    }

    // 2. Feed remaining URLs from the earliest chunk that still has unqueued links.
    const targetChunk = workingPlan.chunks.find((c) => c.queuedUrls.length < c.urls.length);
    if (!targetChunk || slots <= 0) return;

    const queuedSet = new Set(targetChunk.queuedUrls);
    const toSend = targetChunk.urls.filter((u) => !queuedSet.has(u)).slice(0, Math.min(slots, YOUTUBE_CHUNK_SIZE));
    if (toSend.length === 0) return;

    setBatchDispatching(true);
    try {
      const result = await enqueueYouTubeUrls(toSend, workingPlan.meta.folder, csrf, {
        batch_id: workingPlan.batchId,
        artist: workingPlan.meta.artist,
        album_artist: workingPlan.meta.album_artist,
        album: workingPlan.meta.album,
        genre: workingPlan.meta.genre,
        year: workingPlan.meta.year,
        organize: workingPlan.meta.organize,
        fetch_metadata: workingPlan.meta.fetch_metadata,
      });
      const accepted = new Set(result.jobs.map((job) => youtubeDedupeKey(job.source_url ?? '')));
      const skipped = result.jobs.length < toSend.length ? toSend.filter((url) => !accepted.has(youtubeDedupeKey(url))) : [];
      applyQueueChanges(result.jobs);
      const updatedChunks = workingPlan.chunks.map((ch) => {
        if (ch.index !== targetChunk.index) return ch;
        const attemptsByUrl = { ...ch.attemptsByUrl };
        for (const u of toSend) {
          attemptsByUrl[u] = attemptsByUrl[u] ?? 1;
        }
        return {
          ...ch,
          queuedUrls: [...ch.queuedUrls, ...toSend],
          completedUrls: [...new Set([...ch.completedUrls, ...skipped])],
          attemptsByUrl,
          status: 'active' as const,
          error: undefined,
        };
      });
      persistBatch({ ...workingPlan, chunks: updatedChunks });
      if (skipped.length) toast.showToast(t('importSkippedDuplicates', [skipped.length]));
      await loadQueue(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'IMPORT_DUPLICATE') {
        const updatedChunks = workingPlan.chunks.map((ch) => {
          if (ch.index !== targetChunk.index) return ch;
          const queuedUrls = [...new Set([...ch.queuedUrls, ...toSend])];
          const completedUrls = [...new Set([...ch.completedUrls, ...toSend])];
          return { ...ch, queuedUrls, completedUrls, status: completedUrls.length === ch.urls.length ? 'done' as const : 'active' as const };
        });
        persistBatch({ ...workingPlan, chunks: updatedChunks });
        toast.showToast(t('importSkippedDuplicates', [toSend.length]));
        return;
      }
      const msg = err instanceof Error ? formatImportError(err.message) : t('uiFailedToQueueYoutubeUrls');
      const updatedChunks = workingPlan.chunks.map((ch) =>
        ch.index === targetChunk.index ? { ...ch, error: msg } : ch,
      );
      persistBatch({ ...workingPlan, chunks: updatedChunks, paused: err instanceof ApiError && err.code !== 'IMPORT_QUEUE_FULL' ? true : workingPlan.paused });
      if (err instanceof ApiError && err.code !== 'IMPORT_QUEUE_FULL') {
        toast.showToast({ tone: 'error', message: msg });
      }
    } finally {
      setBatchDispatching(false);
    }
  };

  const handleRetryBatchFailed = async () => {
    const plan = batchPlan();
    const csrf = auth.csrfToken();
    if (!plan || !csrf) return;
    const failedUrls = new Set(plan.chunks.flatMap((c) => c.failedUrls));
    if (failedUrls.size === 0) return;

    const failedJobs = jobs().filter(
      (j) => j.batch_id === plan.batchId && j.status === 'failed' && j.source_url && failedUrls.has(j.source_url),
    );
    let retried = 0;
    const retriedUrls = new Set<string>();
    for (const j of failedJobs) {
      if (queueRemaining() - retried <= 0) break;
      try {
        await retryImportJob(j.id, csrf);
        retried += 1;
        if (j.source_url) retriedUrls.add(j.source_url);
      } catch {
        break;
      }
    }
    if (retriedUrls.size > 0) {
      persistBatch({
        ...plan,
        paused: false,
        chunks: plan.chunks.map((ch) => ({
          ...ch,
          failedUrls: ch.failedUrls.filter((u) => !retriedUrls.has(u)),
          status: ch.failedUrls.some((u) => retriedUrls.has(u)) ? 'active' : ch.status,
        })),
      });
      toast.showToast(t('ytBatchAutoRetryToast', [retried]));
      await loadQueue(true);
      schedulePoll();
    }
  };

  const handleLoadYtTxtFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const text = await file.text();
    const parsed = parseYouTubeLinks(text);
    if (parsed.urls.length === 0) {
      toast.showToast({ tone: 'warn', message: t('ytNoValidUrlsToast') });
      return;
    }
    setYtText(parsed.urls.join('\n'));
    toast.showToast(t('ytLoadedTxtToast', [parsed.urls.length, file.name]));
  };

  const handleCopyExtractedLinks = async (urls: string[]) => {
    try {
      await navigator.clipboard?.writeText(urls.join('\n'));
      toast.showToast(t('ytCopiedLinksToast', [urls.length]));
    } catch {
      setYtText(urls.join('\n'));
    }
  };

  createEffect(() => {
    document.title = `${t('uiImportMusic')} | Vibe Music`;
  });

  // Reset stale preview/error if user edits URLs to multiple lines, empties the box,
  // or replaces the probed link with a different single URL.
  createEffect(() => {
    const urls = parsedUrls();
    const probed = probedUrl();
    if (urls.length !== 1 || (probed !== null && urls[0] !== probed)) {
      probeController?.abort();
      untrack(() => {
        const prior = probeResult();
        if (!prior) return;
        if (!prior.is_playlist && ytTitle() === prior.title) setYtTitle('');
        if (!prior.is_playlist && ytArtist() === prior.artist) setYtArtist('');
        if (prior.is_playlist && ytAlbum() === prior.album) setYtAlbum('');
        if (prior.is_playlist && ytAlbumArtist() === prior.album_artist) setYtAlbumArtist('');
        if (ytGenre() === prior.genre) setYtGenre('');
        if (ytYear() === String(prior.year)) setYtYear('');
      });
      setProbeResult(null);
      setProbeErr(null);
      setProbeThumbFailed(false);
      setProbedUrl(null);
      setProbing(false);
    }
  });

  onMount(() => {
    const uid = auth.user()?.id ?? '';
    if (uid) {
      const saved = loadSavedYouTubeBatch(uid);
      if (saved) setBatchPlan(saved);
    }
    void loadQueue()
      .then(() => advanceBatchPlan())
      .then(() => schedulePoll());
  });

  onCleanup(() => {
    disposed = true;
    probeController?.abort();
    if (pollTimer !== undefined) window.clearTimeout(pollTimer);
    safeRevokeObjectUrl(coverPreviewUrl());
  });

  const companionCovers = (items: { file: File; relativePath: string }[]) => {
    const byFolder = new Map<string, File>();
    const candidates = items
      .map((item) => ({ item, rank: companionCoverRank(item.file.name) }))
      .filter((entry) => entry.rank >= 0 && entry.item.file.size <= MAX_COVER_BYTES)
      .sort((a, b) => a.rank - b.rank);
    for (const { item } of candidates) {
      const folder = sourceFolder(item.relativePath);
      if (folder && !byFolder.has(folder)) byFolder.set(folder, item.file);
    }
    return byFolder;
  };

  const addFiles = (items: { file: File; relativePath: string }[]) => {
    const byFolder = companionCovers(items);

    const audioCandidates = items.filter((it) => isSupportedAudio(it.file.name));
    const coverCandidatesCount = items.filter((it) => companionCoverRank(it.file.name) >= 0).length;
    const skipped = items.length - audioCandidates.length - coverCandidatesCount;

    if (audioCandidates.length === 0) {
      if (skipped > 0) {
        toast.showToast({
          message: t('uiNoSupportedAudioFilesFoundMp3Flac'),
          tone: 'warn',
        });
      }
      return;
    }

    const pending = staged().filter((item) => item.state !== 'done').length;
    const accepted = audioCandidates.slice(0, Math.max(0, queueLimit() - pending));
    if (accepted.length > 0) {
      setStaged((prev) => {
        const remainingDone = queueLimit() - pending - accepted.length;
        const finished = prev.filter((item) => item.state === 'done');
        return [
          ...finished.slice(Math.max(0, finished.length - remainingDone)),
          ...prev.filter((item) => item.state !== 'done'),
          ...accepted.map((item) => {
            const defaults = parseTrackDefaults(item.file.name);
            return {
              id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
              file: item.file,
              companionCover: byFolder.get(sourceFolder(item.relativePath)),
              relativePath: item.relativePath,
              progress: 0,
              state: 'ready' as const,
              title: defaults.title,
              artist: defaults.artist,
              album: defaults.album,
              trackNumber: defaults.trackNumber,
              titleEdited: false,
              artistEdited: false,
              albumEdited: false,
              trackEdited: false,
              expanded: false,
            };
          }),
        ];
      });
      if (!coverFile() || coverAutoDetected()) {
        const pendingCovers = staged().filter((item) => item.state !== 'done').map((item) => item.companionCover);
        const only = pendingCovers[0];
        if (only && pendingCovers.every((cover) => cover === only)) applyCoverFile(only, true);
        else if (coverAutoDetected()) clearCover();
      }
    }
    if (accepted.length < audioCandidates.length) {
      toast.showToast({
        tone: 'warn',
        message: t('uiFileSelectionIsLimitedToItemsAdded', [queueLimit(), accepted.length]),
      });
    } else if (skipped > 0) {
      toast.showToast({ message: t('uiAddedAudioFilesUnsupported', [accepted.length, skipped]) });
    }
  };

  const updateStagedTrack = (
    id: string,
    patch: Partial<
      Pick<
        StagedFile,
        | 'title'
        | 'artist'
        | 'album'
        | 'trackNumber'
        | 'titleEdited'
        | 'artistEdited'
        | 'albumEdited'
        | 'trackEdited'
        | 'expanded'
      >
    >,
  ) => {
    setStaged((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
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

  const handleCoverPickerChange = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) applyCoverFile(file, false);
    input.value = '';
  };

  const handleCoverDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setCoverDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) applyCoverFile(file, false);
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
      const scanLimit = Math.max(0, queueLimit() - pending) + 12;
      let audioSeen = 0;
      const audioLimit = Math.max(0, queueLimit() - pending) + 1;
      for (const entry of entries) {
        if (!entry) continue;
        for await (const item of readImportEntries(entry)) {
          items.push(item);
          if (isSupportedAudio(item.file.name)) {
            audioSeen += 1;
            if (audioSeen >= audioLimit) break;
          }
          if (items.length >= scanLimit) break;
        }
        if (audioSeen >= audioLimit || items.length >= scanLimit) break;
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
    const recoveryUserId = auth.user()?.id ?? "";
    const batchId = `upload-${Date.now()}`;
    const sharedArtist = metaArtist().trim();
    const sharedAlbum = metaAlbum().trim();
    const sharedAlbumArtist = metaAlbumArtist().trim() || (sharedAlbum && staged().length > 1 ? 'Various Artists' : '');
    const sharedGenre = metaGenre().trim();
    const sharedYear = parseOptionalYear(metaYear());
    const sharedCover = !coverAutoDetected() ? coverFile() ?? undefined : undefined;
    const organize = organizeFiles();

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
        const resolvedArtist = item.artistEdited
          ? item.artist.trim() || undefined
          : sharedArtist || undefined;
        const resolvedAlbum = item.albumEdited
          ? item.album.trim() || undefined
          : sharedAlbum || undefined;
        const resolvedTitle = item.titleEdited ? item.title.trim() || undefined : undefined;
        const resolvedTrack = item.trackEdited ? parseOptionalTrack(item.trackNumber) : undefined;
        try {
          const uploaded = await uploadAudioFile({
            file: item.file,
            relativePath: item.relativePath,
            folder: uploadFolder().trim(),
            batchId,
            convertMp3: convertMp3(),
            csrfToken: csrf,
            title: resolvedTitle,
            artist: resolvedArtist,
            albumArtist: sharedAlbumArtist || undefined,
            album: resolvedAlbum,
            genre: sharedGenre || undefined,
            year: sharedYear,
            trackNumber: resolvedTrack,
            organize,
            cover: sharedCover ?? item.companionCover,
            coverIfMissing: !sharedCover && !!item.companionCover,
            onProgress: (pct) => {
              setStaged((prev) =>
                prev.map((s) => (s.id === item.id ? { ...s, progress: pct } : s)),
              );
            },
          });
          applyQueueChanges([uploaded]);
          rememberFileFailure(recoveryUserId, item.relativePath);
          okCount += 1;
          setStaged((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, state: 'done', progress: 100 } : s)),
          );
        } catch (err) {
          if (err instanceof ApiError && err.code === 'IMPORT_QUEUE_FULL') {
            queueFull = true;
            setStaged((previous) =>
              previous.map((s) => (s.id === item.id ? { ...s, state: 'ready', progress: 0 } : s)),
            );
            break;
          }
          failCount += 1;
          const msg = err instanceof Error ? err.message : t('uiUploadFailed');
          rememberFileFailure(recoveryUserId, item.relativePath, {
            path: item.relativePath, title: resolvedTitle ?? item.title, artist: resolvedArtist ?? item.artist,
            album: resolvedAlbum ?? item.album, track_number: item.trackNumber, error: msg,
          });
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
        message: queueFull
          ? t('uiQueueIsFullUploadedRemainingFilesAre', [okCount])
          : failCount === 0
            ? t('uiUploadedToServer', [okCount, okCount === 1 ? t('uiTrack') : t('uiTracks2')])
            : t('uiUploadedFailed', [okCount, failCount]),
        tone: failCount === 0 && !queueFull ? 'ok' : 'warn',
      });
      await loadQueue(true);
      schedulePoll();
    } finally {
      setUploading(false);
    }
  };

  const handleProbeYouTube = async () => {
    const csrf = auth.csrfToken();
    const url = parsedUrls()[0];
    if (!csrf || !url || !canProbe() || probing()) return;

    probeController?.abort();
    const controller = new AbortController();
    probeController = controller;

    setProbing(true);
    setProbeErr(null);
    setProbeThumbFailed(false);
    setShowAllProbeEntries(false);
    setProbedUrl(url);
    try {
      const info = await probeYouTubeUrl(url, csrf, controller.signal);
      if (disposed || controller.signal.aborted) return;
      setProbeResult(info);
      setYtMetaOpen(true);
      if (info.is_playlist) {
        // Playlists keep each video's own YouTube channel as per-track artist.
        setYtTitle('');
        setYtArtist('');
      } else {
        if (info.title) setYtTitle(info.title);
        if (info.artist) setYtArtist(info.artist);
      }
      if (info.genre) setYtGenre(info.genre);
      if (info.year >= 1900 && info.year <= 2100) setYtYear(String(info.year));
    } catch (err) {
      if (controller.signal.aborted) return;
      setProbeResult(null);
      setProbeErr(err instanceof Error ? formatImportError(err.message) : t('uiFetchInfoFailed'));
    } finally {
      if (!controller.signal.aborted) setProbing(false);
    }
  };

  const handleEnqueueYouTube = async (e: SubmitEvent) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    const urls = parsedUrls();
    if (!csrf || !urls.length || ytBusy()) return;

    setYtBusy(true);
    setYtErr(null);
    try {
      let targetUrls = urls;
      let isMix = singleMixCandidate();
      const sharedAlbum = ytAlbum().trim();
      const sharedAlbumArtist = ytAlbumArtist().trim();
      let batchTitle = '';
      let isExpandedPlaylist = false;

      // Use already-probed entries or auto-probe a single playlist/mix URL
      // so infinite Mixes cap at 20 and large saved playlists split into 50-link chunks.
      const existingProbe = probeResult();
      if (urls.length === 1 && existingProbe?.is_playlist && existingProbe.entries && existingProbe.entries.length > 0) {
        targetUrls = existingProbe.entries.map((ent) => ent.url);
        isMix = Boolean(existingProbe.is_mix) || isMix;
        batchTitle = existingProbe.title || sharedAlbum;
        isExpandedPlaylist = targetUrls.length > 1;
      } else if (urls.length === 1 && isYouTubePlaylistUrl(urls[0]!)) {
        try {
          const info = await probeYouTubeUrl(urls[0]!, csrf);
          if (info?.is_playlist && Array.isArray(info.entries) && info.entries.length > 0) {
            targetUrls = info.entries.map((ent) => ent.url);
            isMix = Boolean(info.is_mix) || isMix;
            batchTitle = info.title || sharedAlbum;
            isExpandedPlaylist = targetUrls.length > 1;
          }
        } catch {
          // Graceful fallback: let backend expand the playlist directly.
        }
      }

      if (isMix && targetUrls.length > MAX_MIX_VIDEOS) {
        targetUrls = targetUrls.slice(0, MAX_MIX_VIDEOS);
      }

      // Use the chunked orchestrator when there are > 50 links OR more links than currently free queue slots.
      const shouldChunk = targetUrls.length > YOUTUBE_CHUNK_SIZE || targetUrls.length > queueRemaining();
      if (shouldChunk && (isExpandedPlaylist || targetUrls.length > 1)) {
        const albumName = sharedAlbum;
        const albumArtistName = albumName ? sharedAlbumArtist || 'Various Artists' : undefined;
        const plan = createYouTubeBatchPlan({
          title: batchTitle || albumName || t('uiSinglesSection'),
          urls: targetUrls,
          isMix,
          meta: {
            folder: ytFolder().trim(),
            album_artist: albumArtistName,
            album: albumName,
            genre: ytGenre().trim() || undefined,
            year: parseOptionalYear(ytYear()),
            organize: ytOrganize(),
            fetch_metadata: ytFetchMeta(),
          },
        });
        persistBatch(plan);
        setYtText('');
        setProbeResult(null);
        setProbeErr(null);
        setProbedUrl(null);
        clearYoutubeMetadata();
        toast.showToast(t('ytBatchStartedToast', [plan.chunks.length, plan.totalUrls, albumName || t('uiSinglesSection')]));
        if (!queuePaused()) {
          await advanceBatchPlan();
        }
        schedulePoll();
        return;
      }

      const singleVideo =
        targetUrls.length === 1 &&
        !isExpandedPlaylist &&
        !isYouTubePlaylistUrl(targetUrls[0]!);
      const effectiveAlbumArtist = sharedAlbum
        ? sharedAlbumArtist || (singleVideo ? undefined : 'Various Artists')
        : undefined;
      const res = await enqueueYouTubeUrls(targetUrls, ytFolder().trim(), csrf, {
        title: singleVideo ? ytTitle().trim() || undefined : undefined,
        artist: singleVideo ? ytArtist().trim() || undefined : undefined,
        album_artist: effectiveAlbumArtist || undefined,
        album: sharedAlbum || undefined,
        genre: ytGenre().trim() || undefined,
        year: parseOptionalYear(ytYear()),
        organize: ytOrganize(),
        fetch_metadata: ytFetchMeta(),
      });
      applyQueueChanges(res.jobs);
      setYtText('');
      setProbeResult(null);
      setProbeErr(null);
      setProbedUrl(null);
      clearYoutubeMetadata();
      const skipped = targetUrls.every((url) => !isYouTubePlaylistUrl(url)) ? targetUrls.length - res.jobs.length : 0;
      toast.showToast(
        skipped > 0
          ? t('importQueuedWithDuplicates', [res.jobs.length, skipped])
          : res.expanded_count > 0 || isExpandedPlaylist
          ? t('uiQueuedTracksFromPlaylist', [res.jobs.length])
          : t('uiQueuedYoutube', [res.jobs.length, res.jobs.length === 1 ? t('uiTrack') : t('uiTracks2')]),
      );
      await loadQueue(true);
      schedulePoll();
    } catch (err) {
      setYtErr(err instanceof ApiError && err.code === 'IMPORT_DUPLICATE'
        ? t('importDuplicateAudio') : err instanceof Error ? formatImportError(err.message) : t('uiFailedToQueueYoutubeUrls'));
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
    const item = jobs().find((job) => job.id === id);
    if (item && (item.status === 'queued' || item.status === 'downloading' || item.status === 'converting' || item.status === 'scanning')) {
      applyQueueChanges([{ ...item, status: 'cancelled' }]);
    }
    await loadQueue(true);
    schedulePoll();
  };

  const handleRetry = async (id: string) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    try {
      await retryImportJob(id, csrf);
    } catch (err) {
      toast.showToast({
        tone: 'warn',
        message: err instanceof Error ? formatImportError(err.message) : t('uiCouldNotRetryImport'),
      });
    }
    await loadQueue(true);
    schedulePoll();
  };

  const handleSaveJobEdit = async (e: SubmitEvent & { currentTarget: HTMLFormElement }, target: ImportJob) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf || editJobBusy()) return;
    const fd = new FormData(e.currentTarget);
    const title = String(fd.get('title') ?? '').trim();
    if (!title) return;
    setEditJobBusy(true);
    try {
      await updateImportJob(
        target.id,
        {
          title,
          artist: String(fd.get('artist') ?? '').trim(),
          album_artist: String(fd.get('album_artist') ?? '').trim(),
          album: String(fd.get('album') ?? '').trim(),
          genre: String(fd.get('genre') ?? '').trim(),
          year: parseOptionalYear(String(fd.get('year') ?? '')),
          track_number: parseOptionalTrack(String(fd.get('track_number') ?? '')),
          target_folder: String(fd.get('target_folder') ?? '').trim(),
        },
        csrf,
      );
      setEditJobTarget(null);
      toast.showToast(t('uiSaveChanges'));
      await loadQueue(true);
    } catch (err) {
      toast.showToast({
        tone: 'error',
        message: err instanceof Error ? formatImportError(err.message) : t('authError'),
      });
    } finally {
      setEditJobBusy(false);
    }
  };

  const handleConfirmDeleteJob = async () => {
    const target = deleteJobTarget();
    const csrf = auth.csrfToken();
    if (!target || !csrf || deleteJobBusy()) return;
    setDeleteJobBusy(true);
    try {
      await deleteImportJob(target.id, csrf);
      applyQueueChanges([], [target.id]);
      setDeleteJobTarget(null);
      toast.showToast(t('uiRemoved', [target.title]));
      await loadQueue(true);
    } catch (err) {
      toast.showToast({
        tone: 'error',
        message: err instanceof Error ? formatImportError(err.message) : t('authError'),
      });
    } finally {
      setDeleteJobBusy(false);
    }
  };

  const jobMenuActions = (job: ImportJob, isActive: boolean): CustomMenuAction[] => {
    const actions: CustomMenuAction[] = [
      {
        id: 'edit-job',
        label: t('crudEditImportJob'),
        icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => {
          setEditJobTarget(job);
        },
      },
    ];
    if (isActive) {
      actions.push({
        id: 'cancel-job',
        label: t('cancel'),
        icon: <XIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => void handleCancel(job.id),
      });
    }
    if (job.source_type === 'youtube' && (job.status === 'failed' || job.status === 'cancelled') && queueRemaining() > 0) {
      actions.push({
        id: 'retry-job',
        label: t('uiRetry'),
        icon: <RefreshIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />,
        onSelect: () => void handleRetry(job.id),
      });
    }
    actions.push({
      id: 'delete-job',
      label: t('crudDeleteImportJob'),
      danger: true,
      dividerBefore: true,
      icon: <TrashIcon class="h-4 w-4 shrink-0" />,
      onSelect: () => {
        setDeleteJobTarget(job);
      },
    });
    return actions;
  };

  const exportImportFailures = () => {
    const queueFailures = unsuccessfulJobs().map((job) => ({
      id: job.id, source: job.source_type, url: job.source_url, title: job.title,
      album: job.album, artist: job.artist, album_artist: job.album_artist,
      folder: job.target_folder, genre: job.genre, year: job.year, track_number: job.track_number,
      status: job.status, error: job.error_message, updated_at: job.updated_at,
    }));
    const plan = batchPlan();
    const failedUrls = new Map<string, string>();
    for (const url of [...queueFailures.flatMap((job) => job.url ? [job.url] : []),
      ...(plan?.chunks.flatMap((chunk) => chunk.failedUrls) ?? [])]) {
      if (url) failedUrls.set(youtubeDedupeKey(url), url);
    }
    const report = {
      version: 1,
      exported_at: new Date().toISOString(),
      retry_urls: [...failedUrls.values()],
      queue: queueFailures,
      files: fileFailures(),
      batch_metadata: plan?.meta,
      upload_options: {
        folder: uploadFolder(), convert_mp3: convertMp3(), organize: organizeFiles(),
        artist: metaArtist(), album_artist: metaAlbumArtist(), album: metaAlbum(),
        genre: metaGenre(), year: metaYear(),
      },
    };
    const href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = 'vibe-import-failures.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1_000);
  };

  const handleClearCompleted = async () => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    const removed = await clearCompletedImports(csrf);
    applyQueueChanges([], jobs().filter((job) => job.status === 'completed').map((job) => job.id));
    toast.showToast(t('uiClearedFinished', [removed, removed === 1 ? 'job' : 'jobs']));
    await loadQueue(true);
  };

  const toggleSelectJob = (id: string) => {
    setSelectedJobIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAllJobs = () => {
    if (allJobsSelected()) {
      setSelectedJobIds(new Set<string>());
    } else {
      setSelectedJobIds(new Set(visibleJobs().map((j) => j.id)));
    }
  };

  const handleToggleQueuePaused = async () => {
    const csrf = auth.csrfToken();
    if (!csrf || bulkBusy()) return;
    const nextPaused = !queuePaused();
    setBulkBusy(true);
    try {
      const serverPaused = await setImportQueuePaused(nextPaused, csrf);
      const plan = batchPlan();
      if (plan && plan.paused !== serverPaused) {
        persistBatch({ ...plan, paused: serverPaused });
      }
      toast.showToast(t(serverPaused ? 'importQueuePausedToast' : 'importQueueResumedToast'));
      await loadQueue(true);
      if (!serverPaused) {
        await advanceBatchPlan();
      }
      schedulePoll();
    } catch (err) {
      toast.showToast({
        tone: 'error',
        message: err instanceof Error ? formatImportError(err.message) : t('authError'),
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkCancelSelected = async () => {
    const csrf = auth.csrfToken();
    const ids = Array.from(selectedJobIds());
    if (!csrf || ids.length === 0 || bulkBusy()) return;
    setBulkBusy(true);
    try {
      const cancelled = await bulkCancelImports({ ids }, csrf);
      toast.showToast(t('importBulkCancelledToast', [cancelled]));
      setSelectedJobIds(new Set<string>());
      await loadQueue(true);
      schedulePoll();
    } catch (err) {
      toast.showToast({
        tone: 'error',
        message: err instanceof Error ? formatImportError(err.message) : t('authError'),
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkRetrySelected = async () => {
    const csrf = auth.csrfToken();
    const ids = Array.from(selectedJobIds());
    if (!csrf || ids.length === 0 || bulkBusy()) return;
    setBulkBusy(true);
    try {
      const retried = await bulkRetryImports({ ids }, csrf);
      toast.showToast(t('importBulkRetriedToast', [retried]));
      setSelectedJobIds(new Set<string>());
      await loadQueue(true);
      schedulePoll();
    } catch (err) {
      toast.showToast({
        tone: 'warn',
        message: err instanceof Error ? formatImportError(err.message) : t('uiCouldNotRetryImport'),
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleConfirmBulkAction = async () => {
    const action = bulkConfirm();
    const csrf = auth.csrfToken();
    if (!action || !csrf || bulkBusy()) return;
    setBulkBusy(true);
    try {
      if (action === 'cancelAll') {
        const cancelled = await bulkCancelImports({ all_pending: true }, csrf);
        const plan = batchPlan();
        if (plan) persistBatch({ ...plan, paused: true });
        setSelectedJobIds(new Set<string>());
        toast.showToast(t('importBulkCancelledToast', [cancelled]));
      } else if (action === 'deleteSelected') {
        const ids = Array.from(selectedJobIds());
        const removed = await bulkDeleteImports({ ids }, csrf);
        applyQueueChanges([], ids);
        setSelectedJobIds(new Set<string>());
        toast.showToast(t('importBulkDeletedToast', [removed]));
      } else if (action === 'deleteAll') {
        const removed = await bulkDeleteImports({ all: true }, csrf);
        applyQueueChanges([], jobs().map((job) => job.id));
        setSelectedJobIds(new Set<string>());
        persistBatch(null);
        toast.showToast(t('importBulkDeletedToast', [removed]));
      }
      setBulkConfirm(null);
      await loadQueue(true);
      schedulePoll();
    } catch (err) {
      toast.showToast({
        tone: 'error',
        message: err instanceof Error ? formatImportError(err.message) : t('authError'),
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleScanLibrary = async () => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    try {
      await startLibraryScan(csrf);
      toast.showToast(t('uiLibraryScanStarted'));
    } catch (err) {
      toast.showToast({
        message: err instanceof Error ? formatImportError(err.message) : t('uiScanFailed'),
        tone: 'error',
      });
    }
  };

  const readyCount = () => staged().filter((s) => s.state === 'ready' || s.state === 'error').length;

  return (
    <div class="motion-stage-in flex min-w-0 flex-col gap-5 sm:gap-6">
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

        <div class="glass-pill grid w-72 max-w-full grid-cols-2 items-center gap-1 rounded-full p-1">
          <button
            type="button"
            aria-pressed={tab() === 'files'}
            onClick={() => setTab('files')}
            class={`pressable inline-flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-semibold ${
              tab() === 'files'
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <UploadIcon class="h-3.5 w-3.5 shrink-0" />
            <span class="min-w-0 truncate">{t('uiFilesFolder')}</span>
          </button>
          <button
            type="button"
            aria-pressed={tab() === 'youtube'}
            onClick={() => setTab('youtube')}
            class={`pressable inline-flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-semibold ${
              tab() === 'youtube'
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <LinkIcon class="h-3.5 w-3.5 shrink-0" />
            <span class="min-w-0 truncate">{t('uiYoutubePlaylist')}</span>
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
      <Show
        when={
          capabilities() &&
          (!capabilities()!.import_dir_configured || (tab() === 'youtube' && !capabilities()!.yt_dlp_available))
        }
      >
        <div
          role="status"
          class="flex items-start gap-3 rounded-2xl border border-[var(--color-status-warn-fg)]/30 bg-[var(--color-status-warn-bg)] px-4 py-3 text-sm text-[var(--color-status-warn-fg)]"
        >
          <AlertCircleIcon class="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <Show when={!capabilities()!.import_dir_configured}>
              <span>{t('importDirectoryMissing', ['MUSIC_IMPORT_DIR'])}</span>
            </Show>
            <Show when={capabilities()!.import_dir_configured && !capabilities()!.yt_dlp_available}>
              <span>
                <code>yt-dlp</code> {t('uiIsNotAvailableInThisEnvironmentRebuild')}
              </span>
            </Show>
          </p>
        </div>
      </Show>

      <Show when={queueRemaining() === 0}>
        <p class="text-sm text-[var(--color-status-warn-fg)]">
          {t('uiTheImportQueueIsFullWaitFor')}
        </p>
      </Show>

      {/* FILES & FOLDER UPLOADER */}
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

          <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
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

          {/* Collapsible Metadata & Cover Art panel */}
          <div class="glass-panel flex flex-col rounded-2xl">
            <button
              type="button"
              aria-expanded={metaOpen()}
              aria-label={t('uiToggleMetadataPanel')}
              onClick={() => setMetaOpen((open) => !open)}
              class="pressable flex w-full cursor-pointer items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left"
            >
              <div class="flex min-w-0 items-center gap-2">
                <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                <span class="min-w-0 text-xs font-semibold text-[var(--color-text)]">
                  {t('uiMetadataCoverArt')}
                </span>
                <Show when={coverFile()}>
                  <StatusBadge tone="ok" label={t('uiCoverAttached')} />
                </Show>
                <Show when={filledFileMetaCount() > 0}>
                  <span class="glass-pill shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap tabular-nums text-[var(--color-text-muted)]">
                    {t('uiTagsCount', [filledFileMetaCount()])}
                  </span>
                </Show>
              </div>
              <span class="shrink-0 text-[var(--color-text-muted)]">
                <Show when={metaOpen()} fallback={<ChevronDownIcon class="h-4 w-4" />}>
                  <ChevronUpIcon class="h-4 w-4" />
                </Show>
              </span>
            </button>

            <Show when={metaOpen()}>
              <div class="flex flex-col gap-4 border-t border-[var(--color-glass-border)]/60 p-4">
                {/* Cover Art picker */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCoverDragActive(true);
                  }}
                  onDragLeave={() => setCoverDragActive(false)}
                  onDrop={handleCoverDrop}
                  class={`flex flex-wrap items-center gap-4 rounded-2xl border border-dashed p-3 transition-colors ${
                    coverDragActive()
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)]'
                      : 'border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/35'
                  }`}
                >
                  <div class="glass-pill relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl">
                    <Show
                      when={coverPreviewUrl()}
                      fallback={<DiscIcon class="h-8 w-8 text-[var(--color-text-muted)]" />}
                    >
                      {(src) => (
                        <img
                          src={src()}
                          alt={t('uiCoverArtPreview')}
                          class="h-full w-full object-cover"
                        />
                      )}
                    </Show>
                  </div>

                  <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                    <p class="text-xs font-semibold text-[var(--color-text)]">{t('uiCoverArt')}</p>
                    <p class="text-[11px] text-[var(--color-text-muted)]">
                      {coverFile() ? (
                        <span class="flex flex-wrap items-center gap-1.5">
                          <span class="truncate font-medium text-[var(--color-text)]">
                            {coverFile()!.name}
                          </span>
                          <span class="tabular-nums">({formatBytes(coverFile()!.size)})</span>
                          <Show when={coverAutoDetected()}>
                            <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-accent)]">
                              {t('uiCoverAutoDetected')}
                            </span>
                          </Show>
                        </span>
                      ) : (
                        t('uiCoverArtHint')
                      )}
                    </p>
                    <Show when={coverErr()}>
                      {(msg) => (
                        <p role="alert" class="text-[11px] font-medium text-[var(--color-status-error-fg)]">
                          {msg()}
                        </p>
                      )}
                    </Show>
                    <div class="mobile-control-row flex items-center gap-2 pt-0.5">
                      <input
                        ref={coverInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                        aria-label={t('uiCoverArt')}
                        class="hidden"
                        onChange={handleCoverPickerChange}
                      />
                      <Button variant="secondary" size="sm" onClick={() => coverInputRef?.click()}>
                        <UploadIcon class="h-3.5 w-3.5" />
                        <span>{t('uiChooseCover')}</span>
                      </Button>
                      <Show when={coverFile()}>
                        <Button variant="ghost" size="sm" onClick={removeCover}>
                          <XIcon class="h-3.5 w-3.5" />
                          <span>{t('uiRemoveCover')}</span>
                        </Button>
                      </Show>
                    </div>
                  </div>
                </div>

                {/* Shared metadata fields */}
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div class="flex flex-col gap-1">
                    <label for="meta-artist" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiArtist')}
                    </label>
                    <input
                      id="meta-artist"
                      type="text"
                      value={metaArtist()}
                      onInput={(e) => setMetaArtist(e.currentTarget.value)}
                      placeholder={t('uiArtistPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1">
                    <label for="meta-album-artist" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiAlbumArtistOptional')}
                    </label>
                    <input
                      id="meta-album-artist"
                      type="text"
                      value={metaAlbumArtist()}
                      onInput={(e) => setMetaAlbumArtist(e.currentTarget.value)}
                      placeholder={t('uiAlbumArtistPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1">
                    <label for="meta-album" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiAlbum')}
                    </label>
                    <input
                      id="meta-album"
                      type="text"
                      value={metaAlbum()}
                      onInput={(e) => setMetaAlbum(e.currentTarget.value)}
                      placeholder={t('uiAlbumPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1 sm:col-span-2 lg:col-span-2">
                    <label for="meta-genre" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiGenre')}
                    </label>
                    <input
                      id="meta-genre"
                      type="text"
                      value={metaGenre()}
                      onInput={(e) => setMetaGenre(e.currentTarget.value)}
                      placeholder={t('uiGenrePlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1">
                    <label for="meta-year" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiYear')}
                    </label>
                    <input
                      id="meta-year"
                      type="number"
                      inputmode="numeric"
                      min={1900}
                      max={2100}
                      value={metaYear()}
                      onInput={(e) => setMetaYear(e.currentTarget.value)}
                      placeholder={t('uiYearPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <label class="glass-pill flex cursor-pointer items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs">
                  <input
                    id="meta-organize"
                    type="checkbox"
                    checked={organizeFiles()}
                    onChange={(e) => setOrganizeFiles(e.currentTarget.checked)}
                    class="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                  />
                  <span class="flex flex-col gap-0.5">
                    <span class="font-semibold text-[var(--color-text)]">{t('uiOrganizeByMeta')}</span>
                    <span class="text-[11px] text-[var(--color-text-muted)]">
                      {t('uiOrganizeByMetaHint')}
                    </span>
                  </span>
                </label>
              </div>
            </Show>
          </div>

          {/* Staged audio files with per-track quick edit */}
          <Show when={staged().length > 0}>
            <div class="flex flex-col gap-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="tabular-nums text-xs font-semibold text-[var(--color-text)]">
                    {staged().length} {staged().length === 1 ? t('fileSingular') : t('filePlural')}{' '}
                    {t('uiSelected')}
                  </p>
                  <Show when={coverFile()}>
                    <span class="glass-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--color-accent)]">
                      <DiscIcon class="h-3 w-3" />
                      <span>{t('uiCoverAttached')}</span>
                    </span>
                  </Show>
                </div>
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
                          : t('uiUpload', [readyCount(), readyCount() === 1 ? t('fileSingular') : t('filePlural')])}
                      </span>
                    </Button>
                  </Show>
                </div>
              </div>

              <ul class="flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
                <For each={staged()}>
                  {(item) => {
                    const effectiveArtist = () =>
                      item.artistEdited ? item.artist.trim() : metaArtist().trim() || item.artist.trim();
                    const effectiveAlbum = () =>
                      item.albumEdited ? item.album.trim() : metaAlbum().trim() || item.album.trim();
                    return (
                      <li class="rounded-xl bg-[var(--color-glass-subtle)]/65 px-3 py-2.5">
                        <div class="flex items-center justify-between gap-2">
                          <div class="min-w-0 flex-1">
                            <p class="truncate text-xs font-semibold text-[var(--color-text)]">
                              {item.relativePath}
                            </p>
                            <p class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--color-text-muted)]">
                              <span class="tabular-nums">{formatBytes(item.file.size)}</span>
                              <Show when={item.trackNumber.trim()}>
                                <span class="tabular-nums">&middot; #{item.trackNumber.trim()}</span>
                              </Show>
                              <Show when={item.title.trim()}>
                                <span class="truncate">&middot; {item.title.trim()}</span>
                              </Show>
                              <Show when={effectiveArtist()}>
                                <span class="truncate">&middot; {effectiveArtist()}</span>
                              </Show>
                              <Show when={effectiveAlbum()}>
                                <span class="truncate">&middot; {effectiveAlbum()}</span>
                              </Show>
                              <Show when={item.error}>
                                <span class="text-[var(--color-status-error-fg)]">
                                  &middot; {formatImportError(item.error ?? '')}
                                </span>
                              </Show>
                            </p>
                          </div>
                          <div class="flex shrink-0 items-center gap-1">
                            <Show when={item.state !== 'uploading' && item.state !== 'done'}>
                              <button
                                type="button"
                                aria-expanded={item.expanded}
                                aria-label={t('uiPerTrackTagsFor', [item.file.name])}
                                onClick={() => updateStagedTrack(item.id, { expanded: !item.expanded })}
                                class={`pressable inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-medium ${
                                  item.expanded
                                    ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                                    : 'text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]'
                                }`}
                              >
                                <EditIcon class="h-3 w-3" />
                                <span class="hidden sm:inline">
                                  {item.expanded ? t('uiHideTags') : t('uiEditTags')}
                                </span>
                              </button>
                            </Show>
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
                        </div>

                        <Show when={item.expanded && item.state !== 'uploading' && item.state !== 'done'}>
                          <div class="mt-2.5 grid grid-cols-1 gap-2 border-t border-[var(--color-glass-border)]/50 pt-2.5 sm:grid-cols-2">
                            <div class="flex flex-col gap-0.5">
                              <label
                                for={`track-title-${item.id}`}
                                class="text-[11px] font-medium text-[var(--color-text-muted)]"
                              >
                                {t('uiTitle')}
                              </label>
                              <input
                                id={`track-title-${item.id}`}
                                type="text"
                                value={item.title}
                                onInput={(e) =>
                                  updateStagedTrack(item.id, {
                                    title: e.currentTarget.value,
                                    titleEdited: true,
                                  })
                                }
                                placeholder={t('uiTitlePlaceholder')}
                                class="form-input min-h-9 rounded-lg px-2.5 py-1 text-xs"
                              />
                            </div>
                            <div class="flex flex-col gap-0.5">
                              <label
                                for={`track-artist-${item.id}`}
                                class="text-[11px] font-medium text-[var(--color-text-muted)]"
                              >
                                {t('uiArtist')}
                              </label>
                              <input
                                id={`track-artist-${item.id}`}
                                type="text"
                                value={item.artistEdited ? item.artist : metaArtist() || item.artist}
                                onInput={(e) =>
                                  updateStagedTrack(item.id, {
                                    artist: e.currentTarget.value,
                                    artistEdited: true,
                                  })
                                }
                                placeholder={t('uiArtistPlaceholder')}
                                class="form-input min-h-9 rounded-lg px-2.5 py-1 text-xs"
                              />
                            </div>
                            <div class="flex flex-col gap-0.5">
                              <label
                                for={`track-num-${item.id}`}
                                class="text-[11px] font-medium text-[var(--color-text-muted)]"
                              >
                                {t('uiTrackNumber')}
                              </label>
                              <input
                                id={`track-num-${item.id}`}
                                type="number"
                                inputmode="numeric"
                                min={1}
                                max={999}
                                value={item.trackNumber}
                                onInput={(e) =>
                                  updateStagedTrack(item.id, {
                                    trackNumber: e.currentTarget.value,
                                    trackEdited: true,
                                  })
                                }
                                placeholder="1"
                                class="form-input min-h-9 rounded-lg px-2.5 py-1 text-xs tabular-nums"
                              />
                            </div>
                            <div class="flex flex-col gap-0.5">
                              <label
                                for={`track-album-${item.id}`}
                                class="text-[11px] font-medium text-[var(--color-text-muted)]"
                              >
                                {t('uiAlbum')}
                              </label>
                              <input
                                id={`track-album-${item.id}`}
                                type="text"
                                value={item.albumEdited ? item.album : metaAlbum() || item.album}
                                onInput={(e) =>
                                  updateStagedTrack(item.id, {
                                    album: e.currentTarget.value,
                                    albumEdited: true,
                                  })
                                }
                                placeholder={t('uiAlbumPlaceholder')}
                                class="form-input min-h-9 rounded-lg px-2.5 py-1 text-xs"
                              />
                            </div>
                          </div>
                        </Show>

                        <Show when={item.state === 'uploading' || item.state === 'done'}>
                          <progress
                            aria-label={t('uiUploadProgressFor', [item.file.name])}
                            max={100}
                            value={item.progress}
                            class="import-progress mt-2"
                          />
                        </Show>
                      </li>
                    );
                  }}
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
          class="glass-card @container flex min-w-0 flex-col gap-4 rounded-3xl p-4 sm:p-6"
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

          <div class="flex min-w-0 flex-col gap-2">
            <div class="flex min-w-0 flex-col items-start gap-1 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:justify-between">
              <label for="yt-urls-input" class="text-sm font-semibold text-[var(--color-text)]">
                {t('uiYoutubeVideoOrPlaylistLinks')}
              </label>
              <div class="compact-action-row flex items-center gap-2">
                <span class="glass-pill tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                  {t(parsedUrls().length === 1 ? 'oneLink' : 'manyLinks', [parsedUrls().length])}
                </span>
                <input
                  ref={ytTxtInputRef}
                  type="file"
                  accept=".txt,text/plain"
                  aria-label={t('ytLoadTxtFile')}
                  class="hidden"
                  onChange={(e) => void handleLoadYtTxtFile(e)}
                />
                <Button variant="ghost" size="sm" class="max-sm:px-2" onClick={() => ytTxtInputRef?.click()}>
                  <UploadIcon class="h-3.5 w-3.5 shrink-0" />
                  <span>{t('ytLoadTxtFile')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  class="max-sm:px-2"
                  disabled={!canProbe() || probing()}
                  onClick={() => void handleProbeYouTube()}
                >
                  <SearchIcon class="h-3.5 w-3.5 shrink-0" />
                  <span aria-live="polite">{probing() ? t('uiFetchingInfo') : t('uiFetchInfo')}</span>
                </Button>
              </div>
            </div>
            <textarea
              id="yt-urls-input"
              rows={4}
              value={ytText()}
              onInput={(e) => setYtText(e.currentTarget.value)}
              placeholder={`${t('importLinksHint')}\nhttps://www.youtube.com/watch?v=...\nhttps://www.youtube.com/playlist?list=...`}
              class="form-input min-h-28 rounded-2xl text-sm"
            />
            <div class="grid min-w-0 gap-1.5 text-xs text-[var(--color-text-muted)]">
              <p>
                {canProbe()
                  ? t('uiPlaylistLinksAreAutomaticallyExpandedIntoIndividual')
                  : t('uiFetchInfoHint')}
              </p>
              <div class="compact-action-row flex items-center gap-1.5 empty:hidden">
                <Show when={singleMixCandidate()}>
                  <StatusBadge tone="warn" label={t('ytMixCapBadge', [MAX_MIX_VIDEOS])} />
                </Show>
                <Show when={singlePlaylistCandidate()}>
                  <StatusBadge tone="ok" label={t('ytPlaylistChunkBadge')} />
                </Show>
                <Show when={plannedChunkCount() > 1}>
                  <StatusBadge tone="ok" label={t('ytChunkPlanPreview', [plannedChunkCount()])} />
                </Show>
                <Show when={parsedLinkInfo().duplicateCount > 0}>
                  <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                    {t('ytDupesSkipped', [parsedLinkInfo().duplicateCount])}
                  </span>
                </Show>
                <Show when={parsedLinkInfo().invalidCount > 0}>
                  <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--color-status-warn-fg)]">
                    {t('ytInvalidSkipped', [parsedLinkInfo().invalidCount])}
                  </span>
                </Show>
              </div>
            </div>
          </div>

          <Show when={probeErr()}>
            {(msg) => (
              <p
                role="alert"
                class="rounded-xl bg-[var(--color-status-error-bg)] px-4 py-2.5 text-xs font-medium text-[var(--color-status-error-fg)]"
              >
                {msg()}
              </p>
            )}
          </Show>

          {/* YouTube probe preview card */}
          <Show when={probeResult()}>
            {(info) => (
              <section
                aria-label={t('uiYouTubePreview')}
                class="glass-panel grid min-w-0 gap-3 rounded-2xl p-3 @min-[34rem]:p-4"
              >
                <div class="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)_2.75rem] items-center gap-2 @min-[30rem]:grid-cols-[6.5rem_minmax(0,1fr)_2.75rem] @min-[30rem]:gap-3">
                  <div class="glass-pill relative grid aspect-video w-full place-items-center overflow-hidden rounded-lg">
                    <Show
                      when={info().thumbnail_url && isValidHttpUrl(info().thumbnail_url) && !probeThumbFailed()}
                      fallback={<MusicNoteIcon class="h-6 w-6 text-[var(--color-text-muted)]" />}
                    >
                      <img
                        src={info().thumbnail_url}
                        alt=""
                        referrerpolicy="no-referrer"
                        loading="lazy"
                        onError={() => setProbeThumbFailed(true)}
                        class="h-full w-full object-cover"
                      />
                    </Show>
                  </div>

                  <h2 title={info().title} class="line-clamp-2 min-w-0 text-sm leading-5 font-semibold [overflow-wrap:anywhere] text-[var(--color-text)]">
                    {info().title}
                  </h2>
                  <button
                    type="button"
                    aria-label={t('uiDismissPreview')}
                    onClick={() => {
                      setProbeResult(null);
                      setProbedUrl(null);
                    }}
                    class="grid size-11 cursor-pointer place-items-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)]"
                  >
                    <XIcon class="h-3.5 w-3.5" />
                  </button>
                </div>
                <div class="compact-action-row flex items-center gap-1.5 text-xs empty:hidden">
                  <Show when={info().is_mix}>
                    <StatusBadge tone="warn" label={t('ytMixCapBadge', [info().max_applied ?? MAX_MIX_VIDEOS])} />
                  </Show>
                  <Show when={info().is_playlist}>
                    <StatusBadge
                      tone="ok"
                      label={t('uiPlaylistTrackCountBadge', [info().entry_count])}
                    />
                  </Show>
                  <Show when={info().duration_sec > 0}>
                    <span class="glass-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 tabular-nums text-[var(--color-text-muted)]">
                      <ClockIcon class="h-3 w-3" />
                      <span>{formatDuration(info().duration_sec)}</span>
                    </span>
                  </Show>
                  <Show when={info().artist}>
                    <span title={info().artist} class="glass-pill max-w-48 truncate rounded-full px-2 py-0.5 text-[var(--color-text)]">
                      {info().artist}
                    </span>
                  </Show>
                  <Show when={info().album && info().album !== info().title}>
                    <span title={info().album} class="glass-pill max-w-48 truncate rounded-full px-2 py-0.5 text-[var(--color-text-muted)]">
                      {info().album}
                    </span>
                  </Show>
                  <Show when={info().genre}>
                    <span title={info().genre} class="glass-pill max-w-36 truncate rounded-full px-2 py-0.5 text-[var(--color-text-muted)]">
                      {info().genre}
                    </span>
                  </Show>
                  <Show when={info().year >= 1900}>
                    <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[var(--color-text-muted)]">
                      {info().year}
                    </span>
                  </Show>
                </div>
                <Show when={info().entries && info().entries!.length > 0}>
                  <div class="grid min-w-0 gap-2 border-t border-[var(--color-glass-border)]/50 pt-2">
                    <div class="flex min-w-0 flex-col items-start gap-1 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:justify-between">
                      <h3 id="youtube-preview-tracks-title" class="text-xs font-semibold text-[var(--color-text)]">
                        {t('ytExtractedLinksTitle', [info().entries!.length])}
                      </h3>
                      <div class="compact-action-row flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          class="w-27 max-sm:px-2 @min-[25rem]:w-28"
                          onClick={() => void handleCopyExtractedLinks(info().entries!.map((e) => e.url))}
                        >
                          {t('ytCopyLinks')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          class="w-27 max-sm:px-2 @min-[25rem]:w-32"
                          onClick={() => {
                            const snapshot = info();
                            const entries = snapshot.entries ?? [];
                            setProbeResult(null);
                            setYtText(entries.map((e) => e.url).join('\n'));
                          }}
                        >
                          {t('ytFillLinksBox')}
                        </Button>
                      </div>
                    </div>
                    <ol id="youtube-preview-tracks" aria-labelledby="youtube-preview-tracks-title"
                      tabindex={showAllProbeEntries() ? 0 : undefined}
                      class="max-h-72 min-w-0 divide-y divide-[var(--color-glass-border)]/60 overflow-y-auto rounded-xl border border-[var(--color-glass-border)] text-xs text-[var(--color-text-muted)]">
                      <For each={showAllProbeEntries() ? info().entries! : info().entries!.slice(0, YOUTUBE_PREVIEW_ROWS)}>
                        {(ent, idx) => (
                          <li class="grid min-h-10 grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-2 px-2 py-1.5 @min-[30rem]:grid-cols-[1.75rem_minmax(0,1fr)_minmax(0,10rem)]">
                            <span aria-hidden="true" class="text-right tabular-nums opacity-70">{idx() + 1}.</span>
                            <span title={ent.title} class="min-w-0 truncate leading-5 text-[var(--color-text)]">{ent.title}</span>
                            <Show when={ent.artist}>
                              <span title={ent.artist} class="col-start-2 min-w-0 truncate leading-4 opacity-80 @min-[30rem]:col-start-3">{ent.artist}</span>
                            </Show>
                          </li>
                        )}
                      </For>
                    </ol>
                    <Show when={info().entries!.length > YOUTUBE_PREVIEW_ROWS}>
                      <Button size="sm" variant="ghost" class="min-h-11 justify-self-start"
                        aria-controls="youtube-preview-tracks" aria-expanded={showAllProbeEntries()}
                        onClick={() => setShowAllProbeEntries((expanded) => !expanded)}>
                        {showAllProbeEntries() ? t('ytCollapsePreview') : t('ytViewAllPreview', [info().entries!.length])}
                      </Button>
                    </Show>
                  </div>
                </Show>
              </section>
            )}
          </Show>

          {/* Collapsible YouTube metadata overrides */}
          <div class="glass-panel flex flex-col rounded-2xl">
            <button
              type="button"
              aria-expanded={ytMetaOpen()}
              onClick={() => setYtMetaOpen((open) => !open)}
              class="pressable flex w-full cursor-pointer items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left"
            >
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                <span class="text-xs font-semibold text-[var(--color-text)]">
                  {t('uiMetadataOverrides')}
                </span>
                <Show when={filledYtMetaCount() > 0}>
                  <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                    {t('uiTagsCount', [filledYtMetaCount()])}
                  </span>
                </Show>
              </div>
              <span class="shrink-0 text-[var(--color-text-muted)]">
                <Show when={ytMetaOpen()} fallback={<ChevronDownIcon class="h-4 w-4" />}>
                  <ChevronUpIcon class="h-4 w-4" />
                </Show>
              </span>
            </button>

            <Show when={ytMetaOpen()}>
              <div class="grid min-w-0 gap-3 border-t border-[var(--color-glass-border)]/60 p-3 @min-[32rem]:p-4">
                <div class="grid min-w-0 grid-cols-1 gap-3 @min-[32rem]:grid-cols-2 [&>div]:min-w-0">
                  <Show when={!isPlaylistOrBatchInput()}>
                    <div class="flex flex-col gap-1 @min-[32rem]:col-span-2">
                      <label for="yt-title" class="text-xs font-medium text-[var(--color-text)]">
                        {t('uiTitle')}
                      </label>
                      <input
                        id="yt-title"
                        type="text"
                        value={ytTitle()}
                        onInput={(e) => setYtTitle(e.currentTarget.value)}
                        placeholder={t('uiTitlePlaceholder')}
                        class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                      />
                      <span class="text-[11px] text-[var(--color-text-muted)]">
                        {t('uiTitleSingleOnlyHint')}
                      </span>
                    </div>
                  </Show>
                  <Show
                    when={!isPlaylistOrBatchInput()}
                    fallback={
                      <p class="glass-pill flex items-center gap-2 rounded-xl px-3 py-2 text-xs leading-5 text-[var(--color-text-muted)] @min-[32rem]:col-span-2">
                        <CheckCircleIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                        <span>{t('ytPerTrackArtistHint')}</span>
                      </p>
                    }
                  >
                    <div class="flex flex-col gap-1">
                      <label for="yt-artist" class="text-xs font-medium text-[var(--color-text)]">
                        {t('uiArtist')}
                      </label>
                      <input
                        id="yt-artist"
                        type="text"
                        value={ytArtist()}
                        onInput={(e) => setYtArtist(e.currentTarget.value)}
                        placeholder={t('uiArtistPlaceholder')}
                        class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                      />
                    </div>
                  </Show>
                  <div class="flex flex-col gap-1">
                    <label for="yt-album-artist" class="text-xs font-medium text-[var(--color-text)]">
                      {t('ytAlbumArtist')}
                    </label>
                    <input
                      id="yt-album-artist"
                      type="text"
                      value={ytAlbumArtist()}
                      onInput={(e) => setYtAlbumArtist(e.currentTarget.value)}
                      placeholder={t('uiAlbumArtistPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1" classList={{ '@min-[32rem]:col-span-2': !isPlaylistOrBatchInput() }}>
                    <label for="yt-album" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiAlbum')}
                    </label>
                    <input
                      id="yt-album"
                      type="text"
                      value={ytAlbum()}
                      onInput={(e) => setYtAlbum(e.currentTarget.value)}
                      placeholder={t('ytStandaloneAlbumPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                    <Show when={probeResult()?.album}>
                      {(album) => (
                        <Button size="sm" variant="ghost" class="self-start" onClick={() => {
                          setYtAlbum(album());
                          if (!ytAlbumArtist().trim()) setYtAlbumArtist(probeResult()?.album_artist || '');
                        }}>
                          {t('ytUseSuggestedAlbum', [album()])}
                        </Button>
                      )}
                    </Show>
                  </div>
                  <div class="flex flex-col gap-1">
                    <label for="yt-genre" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiGenre')}
                    </label>
                    <input
                      id="yt-genre"
                      type="text"
                      value={ytGenre()}
                      onInput={(e) => setYtGenre(e.currentTarget.value)}
                      placeholder={t('uiGenrePlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1">
                    <label for="yt-year" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiYear')}
                    </label>
                    <input
                      id="yt-year"
                      type="number"
                      inputmode="numeric"
                      min={1900}
                      max={2100}
                      value={ytYear()}
                      onInput={(e) => setYtYear(e.currentTarget.value)}
                      placeholder={t('uiYearPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div class="grid min-w-0 gap-2 @min-[32rem]:grid-cols-2">
                  <label class="glass-pill flex flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-[var(--color-text)]">
                    <input
                      id="yt-organize"
                      type="checkbox"
                      checked={ytOrganize()}
                      onChange={(e) => setYtOrganize(e.currentTarget.checked)}
                      class="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span>{t('uiOrganizeByMeta')}</span>
                  </label>
                  <label class="glass-pill flex flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-[var(--color-text)]">
                    <input
                      id="yt-fetch-meta"
                      type="checkbox"
                      checked={ytFetchMeta()}
                      onChange={(e) => setYtFetchMeta(e.currentTarget.checked)}
                      class="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span>{t('uiFetchMetadataToggle')}</span>
                  </label>
                </div>
              </div>
            </Show>
          </div>

          <div class="grid min-w-0 items-end gap-3 @min-[34rem]:grid-cols-[minmax(0,1fr)_16rem]">
            <div class="min-w-0">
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
              class="min-h-12 w-full min-w-0"
              aria-busy={ytBusy()}
              disabled={ytBusy() || !parsedUrls().length}
            >
              <LinkIcon class="h-4 w-4 shrink-0" />
              <span class="min-w-0 truncate">{ytBusy() ? t('uiExpandingQueueing') : t('uiQueueMp3Download')}</span>
            </Button>
          </div>
        </form>
      </Show>

      {/* CHUNKED YOUTUBE BATCH ORCHESTRATOR */}
      <Show when={batchPlan()}>
        {(plan) => (
          <section class="glass-card flex flex-col gap-3 rounded-3xl p-4 sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-sm font-semibold text-[var(--color-text)]">
                    {t('ytBatchPanelTitle')}
                  </h2>
                  <Show when={plan().isMix}>
                    <StatusBadge tone="warn" label={t('ytMixCapBadge', [MAX_MIX_VIDEOS])} />
                  </Show>
                  <StatusBadge tone="ok" label={t('ytBatchAlbumLabel', [plan().meta.album])} />
                </div>
                <p class="mt-0.5 text-xs tabular-nums text-[var(--color-text-muted)]">
                  {t('ytBatchProgressSummary', [batchTotals().completed, batchTotals().total, plan().chunks.length])}
                  <Show when={batchTotals().failed > 0}>
                    <span> · {t('ytBatchFailedSummary', [batchTotals().failed])}</span>
                  </Show>
                </p>
              </div>
              <div class="mobile-control-row flex flex-wrap items-center gap-1.5">
                <Show when={batchTotals().failed > 0}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleRetryBatchFailed()}
                  >
                    <RefreshIcon class="h-3.5 w-3.5" />
                    <span>{t('ytBatchRetryFailed', [batchTotals().failed])}</span>
                  </Button>
                </Show>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const updated = { ...plan(), paused: !plan().paused };
                    persistBatch(updated);
                    if (!updated.paused) {
                      void advanceBatchPlan().then(() => schedulePoll());
                    }
                  }}
                >
                  {plan().paused ? t('ytBatchResume') : t('ytBatchPause')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => persistBatch(null)}
                >
                  <XIcon class="h-3.5 w-3.5" />
                  <span>{t('ytBatchClearPlan')}</span>
                </Button>
              </div>
            </div>
            <progress
              class="import-progress w-full"
              max={Math.max(1, batchTotals().total)}
              value={batchTotals().completed}
              aria-label={t('ytBatchPanelTitle')}
            />
            <div class="flex flex-wrap gap-1.5">
              <For each={plan().chunks}>
                {(chunk) => (
                  <span
                    class={`glass-pill tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      chunk.status === 'done'
                        ? 'text-[var(--color-status-ok-fg)]'
                        : chunk.status === 'failed'
                          ? 'text-[var(--color-status-error-fg)]'
                          : chunk.status === 'active'
                            ? 'text-[var(--color-accent)]'
                            : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    {t('ytBatchChunkChip', [chunk.index + 1, chunk.completedUrls.length, chunk.urls.length])}
                  </span>
                )}
              </For>
            </div>
          </section>
        )}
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
            <Show when={queuePaused()}>
              <StatusBadge tone="warn" label={t('importQueuePausedBadge')} />
            </Show>
            <Show when={summary().failed > 0}>
              <StatusBadge tone="error" label={t('uiFailed', [summary().failed])} />
            </Show>
          </div>

          <div class="mobile-control-row flex flex-wrap items-center gap-2">
            <Show when={waitingCount() > 0 || queuePaused()}>
              <Button
                variant={queuePaused() ? 'primary' : 'secondary'}
                size="sm"
                disabled={bulkBusy()}
                onClick={() => void handleToggleQueuePaused()}
              >
                <Show when={queuePaused()} fallback={<PauseIcon class="h-3.5 w-3.5" />}>
                  <PlayIcon class="h-3.5 w-3.5" />
                </Show>
                <span>{queuePaused() ? t('importResumeQueue') : t('importPauseQueue')}</span>
              </Button>
            </Show>
            <Show when={waitingCount() > 0}>
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkBusy()}
                onClick={() => setBulkConfirm('cancelAll')}
              >
                <XIcon class="h-3.5 w-3.5" />
                <span>{t('importCancelAllWaiting')}</span>
              </Button>
            </Show>
            <A
              href="/library"
              class="glass-pill pressable inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
            >
              <LibraryIcon class="h-3.5 w-3.5" />
              <span>{t('uiOpenLibrary')}</span>
            </A>
            <Show when={isAdmin()}>
              <Button variant="secondary" size="sm" onClick={() => void handleScanLibrary()}>
                <RefreshIcon class="h-3.5 w-3.5" />
                <span>{t('uiScanLibrary')}</span>
              </Button>
            </Show>
            <Show when={hasImportFailures()}>
              <Button variant="secondary" size="sm" onClick={exportImportFailures}>
                <DownloadIcon class="h-3.5 w-3.5" />
                <span>{t('exportImportFailures')}</span>
              </Button>
            </Show>
            <Show when={unsuccessfulJobs().length > 0 || failuresOnly()}>
              <Button variant={failuresOnly() ? 'primary' : 'secondary'} size="sm"
                aria-pressed={failuresOnly()} onClick={() => {
                  setFailuresOnly(!failuresOnly());
                  setSelectedJobIds(new Set<string>());
                }}>
                {t('filterImportFailures')}
              </Button>
            </Show>
            <Show when={summary().completed > 0}>
              <Button variant="ghost" size="sm" onClick={() => void handleClearCompleted()}>
                <TrashIcon class="h-3.5 w-3.5" />
                <span>{t('clearSuccessfulImports')}</span>
              </Button>
            </Show>
            <Show when={jobs().length > 0}>
              <Button
                variant="danger"
                size="sm"
                disabled={bulkBusy()}
                onClick={() => setBulkConfirm('deleteAll')}
              >
                <TrashIcon class="h-3.5 w-3.5" />
                <span>{t('importDeleteAllJobs')}</span>
              </Button>
            </Show>
          </div>
        </div>

        <p class="glass-panel flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs text-[var(--color-text-muted)]">
          <CheckCircleIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
          <span>{t('uiAutoIndexHint')}</span>
        </p>

        <div role="status" aria-live="polite" class="visually-hidden">
          {t('importQueueSummary', [summary().active, summary().queued])}
        </div>

        <Show when={loading()}>
          <SkeletonCardRows label={t('uiLoadingImportQueue')} rows={4} />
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
          <div class="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-xs">
            <label class="inline-flex cursor-pointer items-center gap-2 font-medium text-[var(--color-text)]">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allJobsSelected()}
                onChange={toggleSelectAllJobs}
                class="h-4 w-4 accent-[var(--color-accent)]"
              />
              <span class="tabular-nums">{t('importSelectAllJobs', [visibleJobs().length])}</span>
            </label>

            <Show when={selectedJobIds().size > 0}>
              <div class="mobile-control-row flex flex-wrap items-center gap-1.5">
                <span class="glass-pill tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--color-accent)]">
                  {t('importSelectedCount', [selectedJobIds().size])}
                </span>
                <Show when={selectedPendingCount() > 0}>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={bulkBusy()}
                    onClick={() => void handleBulkCancelSelected()}
                  >
                    <XIcon class="h-3.5 w-3.5" />
                    <span>{t('importCancelSelected', [selectedPendingCount()])}</span>
                  </Button>
                </Show>
                <Show when={selectedRetryableCount() > 0}>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={bulkBusy() || queueRemaining() === 0}
                    onClick={() => void handleBulkRetrySelected()}
                  >
                    <RefreshIcon class="h-3.5 w-3.5" />
                    <span>{t('importRetrySelected', [selectedRetryableCount()])}</span>
                  </Button>
                </Show>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={bulkBusy()}
                  onClick={() => setBulkConfirm('deleteSelected')}
                >
                  <TrashIcon class="h-3.5 w-3.5" />
                  <span>{t('importDeleteSelected', [selectedJobIds().size])}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedJobIds(new Set<string>())}
                >
                  {t('importClearSelection')}
                </Button>
              </div>
            </Show>
          </div>

          <Show when={failuresOnly() && visibleJobs().length === 0}>
            <p class="text-sm text-[var(--color-text-muted)]">{t('noImportFailures')}</p>
          </Show>
          <ul class="flex flex-col gap-2">
            <For each={visibleJobs()}>
              {(job) => {
                const isActive = () =>
                  job.status === 'queued' ||
                  job.status === 'downloading' ||
                  job.status === 'converting' ||
                  job.status === 'scanning';
                const isSelected = () => selectedJobIds().has(job.id);
                const lp = createLongPress({
                  onOpen: (pos) =>
                    trackMenu.openActionMenu(
                      { title: job.title, subtitle: job.artist || job.target_folder || undefined },
                      jobMenuActions(job, isActive()),
                      pos,
                    ),
                });
                onCleanup(() => lp.dispose());
                return (
                  <li
                    class={`glass-card long-press-target @container flex min-w-0 flex-col gap-2 rounded-2xl p-3.5 transition-colors ${
                      isSelected() ? 'ring-2 ring-[var(--color-accent)]/60' : ''
                    }`}
                    onContextMenu={lp.onContextMenu}
                    onPointerDown={lp.onPointerDown}
                    onPointerMove={lp.onPointerMove}
                    onPointerUp={lp.onPointerUp}
                    onPointerCancel={lp.onPointerCancel}
                  >
                    <div class="grid min-w-0 items-center gap-2 @min-[40rem]:grid-cols-[minmax(0,1fr)_auto]">
                      <div class="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={isSelected()}
                          aria-label={t('importSelectJobAria', [job.title])}
                          onChange={() => toggleSelectJob(job.id)}
                          onPointerDown={(e) => e.stopPropagation()}
                          class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--color-accent)]"
                        />
                        <Show
                          when={job.has_cover}
                          fallback={
                            <CoverArt
                              alt={job.title}
                              size={48}
                              class="h-12 w-12 shrink-0 rounded-xl"
                            />
                          }
                        >
                          <div
                            role="img"
                            aria-label={t('uiHasCoverArt')}
                            title={t('uiHasCoverArt')}
                            class="relative shrink-0"
                          >
                            <CoverArt
                              alt={job.title}
                              size={48}
                              class="h-12 w-12 rounded-xl ring-2 ring-[var(--color-accent)]/45"
                            />
                          </div>
                        </Show>
                        <div class="min-w-0 flex-1">
                          <p title={job.title} class="line-clamp-2 text-sm leading-5 font-semibold [overflow-wrap:anywhere] text-[var(--color-text)]">
                            {job.title}
                          </p>
                          <p class="truncate text-xs text-[var(--color-text-muted)]">
                            {job.source_type === 'youtube' ? 'YouTube → MP3' : t('uiFileUpload')}
                            <Show when={job.target_folder}>
                              <span> &middot; {job.target_folder}</span>
                            </Show>
                          </p>
                          <Show
                            when={
                              metadataText(job.artist) ||
                              metadataText(job.album_artist) ||
                              metadataText(job.album) ||
                              metadataText(job.genre) ||
                              (job.year && job.year >= 1900) ||
                              (job.track_number && job.track_number > 0)
                            }
                          >
                            <div class="compact-action-row mt-1 flex items-center gap-1 [&>span]:max-w-40 [&>span]:truncate">
                              <Show when={job.track_number && job.track_number > 0}>
                                <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {t('uiTrackNumberBadge', [job.track_number!])}
                                </span>
                              </Show>
                              <Show when={metadataText(job.artist)}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text)]">
                                  {metadataText(job.artist)}
                                </span>
                              </Show>
                              <Show when={metadataText(job.album_artist) && metadataText(job.album_artist) !== metadataText(job.artist)}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {metadataText(job.album_artist)}
                                </span>
                              </Show>
                              <Show when={metadataText(job.album)}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {metadataText(job.album)}
                                </span>
                              </Show>
                              <Show when={metadataText(job.genre)}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {metadataText(job.genre)}
                                </span>
                              </Show>
                              <Show when={job.year && job.year >= 1900}>
                                <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {job.year}
                                </span>
                              </Show>
                            </div>
                          </Show>
                        </div>
                      </div>
                      <div class="compact-action-row flex items-center gap-1 @min-[40rem]:justify-end">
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
                        <Button
                          variant="ghost"
                          size="sm"
                          class="hidden @min-[32rem]:inline-flex"
                          aria-label={t('crudEditImportJob')}
                          onClick={() => setEditJobTarget(job)}
                        >
                          <EditIcon class="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          class="hidden @min-[32rem]:inline-flex"
                          aria-label={t('crudDeleteImportJob')}
                          onClick={() => setDeleteJobTarget(job)}
                        >
                          <TrashIcon class="h-3.5 w-3.5 text-[var(--color-status-error-fg)]" />
                        </Button>
                        <button
                          type="button"
                          aria-label={t('uiMoreOptionsFor', [job.title])}
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            trackMenu.openActionMenu(
                              { title: job.title, subtitle: job.artist || job.target_folder || undefined },
                              jobMenuActions(job, isActive()),
                              { x: rect.left - 180, y: rect.bottom + 6 },
                            );
                          }}
                          class="touch-target pressable ml-auto inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)] @min-[40rem]:ml-0"
                        >
                          <MoreHorizontalIcon class="h-4 w-4" />
                        </button>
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
                      <div
                        role="alert"
                        class="flex items-start gap-2 rounded-xl bg-[var(--color-status-error-bg)] px-3 py-2 text-xs text-[var(--color-status-error-fg)]"
                      >
                        <AlertCircleIcon class="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span class="min-w-0 break-words">
                          <span class="visually-hidden">{t('uiErrorDetails')}: </span>
                          {formatImportError(job.error_message ?? '')}
                        </span>
                      </div>
                    </Show>

                    <Show when={job.status === 'completed'}>
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <Show when={job.output_path}>
                          <p class="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--color-text-muted)]">
                            {job.output_path}
                          </p>
                        </Show>
                        <A
                          href="/library"
                          class="pressable inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent)] hover:underline"
                        >
                          <LibraryIcon class="h-3.5 w-3.5" />
                          <span>{t('uiViewInLibrary')}</span>
                        </A>
                      </div>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </section>

      <Show when={editJobTarget()} keyed>
        {(job) => (
          <ModalDialog open title={t('crudEditImportJob')} onClose={() => setEditJobTarget(null)}>
            <form onSubmit={(e) => void handleSaveJobEdit(e, job)}>
              <fieldset disabled={editJobBusy()} class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-xs font-medium sm:col-span-2">
                  {t('uiTitle')}
                  <input name="title" required value={job.title} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiArtist')}
                  <input name="artist" value={metadataText(job.artist)} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiAlbumArtistOptional')}
                  <input name="album_artist" value={metadataText(job.album_artist)} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiAlbum')}
                  <input name="album" value={metadataText(job.album)} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiGenre')}
                  <input name="genre" value={job.genre ?? ''} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiYear')}
                  <input name="year" type="number" min={1900} max={2100} value={job.year && job.year >= 1900 ? String(job.year) : ''} class="form-input min-h-10 py-1.5 text-sm tabular-nums" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiTrackNumber')}
                  <input name="track_number" type="number" min={1} max={999} value={job.track_number && job.track_number > 0 ? String(job.track_number) : ''} class="form-input min-h-10 py-1.5 text-sm tabular-nums" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium sm:col-span-2">
                  {t('uiFolderAlbumNameOptional')}
                  <input name="target_folder" value={job.target_folder ?? ''} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <div class="mobile-control-row flex justify-end gap-2 pt-1 sm:col-span-2">
                  <Button variant="ghost" onClick={() => setEditJobTarget(null)}>{t('cancel')}</Button>
                  <Button type="submit" variant="primary">{editJobBusy() ? t('working') : t('uiSaveChanges')}</Button>
                </div>
              </fieldset>
            </form>
          </ModalDialog>
        )}
      </Show>

      <ConfirmDeleteDialog
        open={!!deleteJobTarget()}
        title={t('crudDeleteImportJob')}
        description={t('crudDeleteImportJobConfirm', [deleteJobTarget()?.title ?? ''])}
        confirmLabel={t('crudDeleteImportJob')}
        busy={deleteJobBusy()}
        onConfirm={handleConfirmDeleteJob}
        onClose={() => setDeleteJobTarget(null)}
      />

      <ConfirmDeleteDialog
        open={bulkConfirm() === 'cancelAll'}
        title={t('importBulkCancelConfirmTitle')}
        description={t('importBulkCancelConfirmBody', [waitingCount()])}
        confirmLabel={t('importCancelAllWaiting')}
        busy={bulkBusy()}
        onConfirm={handleConfirmBulkAction}
        onClose={() => setBulkConfirm(null)}
      />

      <ConfirmDeleteDialog
        open={bulkConfirm() === 'deleteSelected'}
        title={t('importBulkDeleteSelectedConfirmTitle')}
        description={t('importBulkDeleteSelectedConfirmBody', [selectedJobIds().size])}
        confirmLabel={t('importDeleteSelected', [selectedJobIds().size])}
        busy={bulkBusy()}
        onConfirm={handleConfirmBulkAction}
        onClose={() => setBulkConfirm(null)}
      />

      <ConfirmDeleteDialog
        open={bulkConfirm() === 'deleteAll'}
        title={t('importBulkDeleteAllConfirmTitle')}
        description={t('importBulkDeleteAllConfirmBody', [jobs().length])}
        confirmLabel={t('importDeleteAllJobs')}
        busy={bulkBusy()}
        onConfirm={handleConfirmBulkAction}
        onClose={() => setBulkConfirm(null)}
      />
    </div>
  );
}
