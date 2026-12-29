import { localizeError, t } from '../../lib/i18n';
import { createLongPress } from '../../lib/longPress';
import { createEffect, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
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
  EditIcon,
  FolderIcon,
  LibraryIcon,
  LinkIcon,
  MoreHorizontalIcon,
  MusicNoteIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import { ConfirmDeleteDialog } from '../library/LibraryCrudDialogs';
import { useTrackMenu, type CustomMenuAction } from '../library/TrackContextMenu';
import { startLibraryScan } from '../settings/settingsApi';
import {
  cancelImportJob,
  clearCompletedImports,
  deleteImportJob,
  enqueueYouTubeUrls,
  fetchImports,
  probeYouTubeUrl,
  retryImportJob,
  updateImportJob,
  uploadAudioFile,
  type ImportCapabilities,
  type ImportJob,
  type ImportQueueSummary,
  type YouTubeProbeResult,
} from './importApi';

const MAX_IMPORT_QUEUE = 50;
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

function parseTrackDefaults(fileName: string, relativePath: string): {
  title: string;
  artist: string;
  album: string;
  trackNumber: string;
} {
  const ext = fileExtension(fileName);
  const stem = (ext ? fileName.slice(0, -ext.length) : fileName).replace(/_/g, ' ').trim();

  let trackNumber = '';
  let artist = '';
  let title = stem;
  let album = '';

  const fullMatch = stem.match(/^\s*(\d{1,3})\s*[-._)]\s*(.+?)\s*[-–—]\s*(.+)\s*$/);
  if (fullMatch) {
    trackNumber = String(Number(fullMatch[1]));
    artist = (fullMatch[2] ?? '').trim();
    title = (fullMatch[3] ?? '').trim();
  } else {
    const trackMatch = stem.match(/^\s*(\d{1,3})\s*(?:[-._)]|\s+)\s*(.+)\s*$/);
    if (trackMatch) {
      trackNumber = String(Number(trackMatch[1]));
      title = (trackMatch[2] ?? '').trim();
    } else {
      const dashMatch = stem.match(/^(.+?)\s*[-–—]\s*(.+)$/);
      if (dashMatch) {
        artist = (dashMatch[1] ?? '').trim();
        title = (dashMatch[2] ?? '').trim();
      }
    }
  }

  const segments = relativePath.split(/[\\/]+/).filter((seg) => seg.length > 0);
  if (segments.length >= 3) {
    album = segments[segments.length - 2] ?? '';
    if (!artist) artist = segments[segments.length - 3] ?? '';
  } else if (segments.length === 2) {
    album = segments[0] ?? '';
  }

  return { title, artist, album, trackNumber };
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
  const auth = useAuth();
  const toast = useToast();
  const trackMenu = useTrackMenu();

  const [tab, setTab] = createSignal<'files' | 'youtube'>('files');
  const [editJobTarget, setEditJobTarget] = createSignal<ImportJob | null>(null);
  const [editJobBusy, setEditJobBusy] = createSignal(false);
  const [deleteJobTarget, setDeleteJobTarget] = createSignal<ImportJob | null>(null);
  const [deleteJobBusy, setDeleteJobBusy] = createSignal(false);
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

  let fileInputRef: HTMLInputElement | undefined;
  let folderInputRef: HTMLInputElement | undefined;
  let coverInputRef: HTMLInputElement | undefined;
  let pollTimer: number | undefined;
  let probeController: AbortController | undefined;
  let disposed = false;

  const isAdmin = () => auth.user()?.role === 'admin';

  const parsedUrls = createMemo(() =>
    ytText()
      .split(/[\r\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );

  const canProbe = createMemo(() => parsedUrls().length === 1 && isValidHttpUrl(parsedUrls()[0]!));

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
    if (parsedUrls().length <= 1 && ytTitle().trim()) count += 1;
    if (ytArtist().trim()) count += 1;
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

  const loadQueue = async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadErr(null);
    try {
      const data = await fetchImports(100);
      setCapabilities(data.capabilities);
      setSummary(data.summary);
      setJobs(data.jobs);
    } catch (err) {
      if (!silent) setLoadErr(err instanceof Error ? err.message : t('uiFailedToLoadImportQueue'));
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
      setProbeResult(null);
      setProbeErr(null);
      setProbeThumbFailed(false);
      setProbedUrl(null);
      setProbing(false);
    }
  });

  onMount(() => {
    void loadQueue().then(() => schedulePoll());
  });

  onCleanup(() => {
    disposed = true;
    probeController?.abort();
    if (pollTimer !== undefined) window.clearTimeout(pollTimer);
    safeRevokeObjectUrl(coverPreviewUrl());
  });

  const pickBestCompanionCover = (items: { file: File; relativePath: string }[]) => {
    if (coverFile() && !coverAutoDetected()) return;
    const candidates = items
      .map((item) => ({ item, rank: companionCoverRank(item.file.name) }))
      .filter((entry) => entry.rank >= 0 && entry.item.file.size <= MAX_COVER_BYTES)
      .sort((a, b) => a.rank - b.rank);
    const best = candidates[0]?.item;
    if (best && (!coverFile() || coverAutoDetected())) {
      applyCoverFile(best.file, true);
    }
  };

  const addFiles = (items: { file: File; relativePath: string }[]) => {
    pickBestCompanionCover(items);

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
            const defaults = parseTrackDefaults(item.file.name, item.relativePath);
            return {
              id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
              file: item.file,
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
    const batchId = `upload-${Date.now()}`;
    const sharedArtist = metaArtist().trim();
    const sharedAlbumArtist = metaAlbumArtist().trim();
    const sharedAlbum = metaAlbum().trim();
    const sharedGenre = metaGenre().trim();
    const sharedYear = parseOptionalYear(metaYear());
    const sharedCover = coverFile() ?? undefined;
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
          await uploadAudioFile({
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
            cover: sharedCover,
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
            setStaged((previous) =>
              previous.map((s) => (s.id === item.id ? { ...s, state: 'ready', progress: 0 } : s)),
            );
            break;
          }
          failCount += 1;
          const msg = err instanceof Error ? err.message : t('uiUploadFailed');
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
    setProbedUrl(url);
    try {
      const info = await probeYouTubeUrl(url, csrf, controller.signal);
      if (disposed || controller.signal.aborted) return;
      setProbeResult(info);
      setYtMetaOpen(true);
      if (!info.is_playlist && info.title) setYtTitle(info.title);
      if (info.artist) setYtArtist(info.artist);
      if (info.album_artist) setYtAlbumArtist(info.album_artist);
      if (info.album) setYtAlbum(info.album);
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
    if (!csrf || !urls.length || ytBusy() || urls.length > queueRemaining()) return;

    setYtBusy(true);
    setYtErr(null);
    try {
      const singleVideo = urls.length === 1 && !probeResult()?.is_playlist;
      const res = await enqueueYouTubeUrls(urls, ytFolder().trim(), csrf, {
        title: singleVideo ? ytTitle().trim() || undefined : undefined,
        artist: ytArtist().trim() || undefined,
        album_artist: ytAlbumArtist().trim() || undefined,
        album: ytAlbum().trim() || undefined,
        genre: ytGenre().trim() || undefined,
        year: parseOptionalYear(ytYear()),
        organize: ytOrganize(),
        fetch_metadata: ytFetchMeta(),
      });
      setYtText('');
      setProbeResult(null);
      setProbeErr(null);
      setProbedUrl(null);
      setYtTitle('');
      toast.showToast(
        res.expanded_count > 0
          ? t('uiQueuedTracksFromPlaylist', [res.jobs.length])
          : t('uiQueuedYoutube', [res.jobs.length, res.jobs.length === 1 ? t('uiTrack') : t('uiTracks2')]),
      );
      await loadQueue(true);
      schedulePoll();
    } catch (err) {
      setYtErr(err instanceof Error ? formatImportError(err.message) : t('uiFailedToQueueYoutubeUrls'));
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
        message: err instanceof Error ? formatImportError(err.message) : t('uiScanFailed'),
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
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                <span class="text-xs font-semibold text-[var(--color-text)]">
                  {t('uiMetadataCoverArt')}
                </span>
                <Show when={coverFile()}>
                  <StatusBadge tone="ok" label={t('uiCoverAttached')} />
                </Show>
                <Show when={filledFileMetaCount() > 0}>
                  <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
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
                        <Button variant="ghost" size="sm" onClick={clearCover}>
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
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label for="yt-urls-input" class="text-sm font-semibold text-[var(--color-text)]">
                {t('uiYoutubeVideoOrPlaylistLinks')}
              </label>
              <div class="mobile-control-row flex items-center gap-2">
                <span class="glass-pill tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                  {t(parsedUrls().length === 1 ? 'oneLink' : 'manyLinks', [parsedUrls().length])}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canProbe() || probing()}
                  onClick={() => void handleProbeYouTube()}
                >
                  <SearchIcon class="h-3.5 w-3.5" />
                  <span>{probing() ? t('uiFetchingInfo') : t('uiFetchInfo')}</span>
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
            <p class="text-xs text-[var(--color-text-muted)]">
              {canProbe()
                ? t('uiPlaylistLinksAreAutomaticallyExpandedIntoIndividual')
                : t('uiFetchInfoHint')}
            </p>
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
              <div
                aria-label={t('uiYouTubePreview')}
                class="glass-panel flex flex-wrap items-start gap-3 rounded-2xl p-3 sm:flex-nowrap"
              >
                <div class="glass-pill relative flex aspect-video w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl sm:w-36">
                  <Show
                    when={info().thumbnail_url && isValidHttpUrl(info().thumbnail_url) && !probeThumbFailed()}
                    fallback={<MusicNoteIcon class="h-6 w-6 text-[var(--color-text-muted)]" />}
                  >
                    <img
                      src={info().thumbnail_url}
                      alt={info().title}
                      referrerpolicy="no-referrer"
                      loading="lazy"
                      onError={() => setProbeThumbFailed(true)}
                      class="h-full w-full object-cover"
                    />
                  </Show>
                </div>

                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="flex items-start justify-between gap-2">
                    <p class="line-clamp-2 text-sm font-semibold text-[var(--color-text)]">
                      {info().title}
                    </p>
                    <button
                      type="button"
                      aria-label={t('uiDismissPreview')}
                      onClick={() => {
                        setProbeResult(null);
                        setProbedUrl(null);
                      }}
                      class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)]"
                    >
                      <XIcon class="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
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
                      <span class="glass-pill rounded-full px-2 py-0.5 text-[var(--color-text)]">
                        {info().artist}
                      </span>
                    </Show>
                    <Show when={info().album}>
                      <span class="glass-pill rounded-full px-2 py-0.5 text-[var(--color-text-muted)]">
                        {info().album}
                      </span>
                    </Show>
                    <Show when={info().genre}>
                      <span class="glass-pill rounded-full px-2 py-0.5 text-[var(--color-text-muted)]">
                        {info().genre}
                      </span>
                    </Show>
                    <Show when={info().year >= 1900}>
                      <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[var(--color-text-muted)]">
                        {info().year}
                      </span>
                    </Show>
                  </div>
                </div>
              </div>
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
              <div class="flex flex-col gap-3 border-t border-[var(--color-glass-border)]/60 p-4">
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Show when={parsedUrls().length <= 1 && !probeResult()?.is_playlist}>
                    <div class="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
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
                  <div class="flex flex-col gap-1">
                    <label for="yt-album-artist" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiAlbumArtistOptional')}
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
                  <div class="flex flex-col gap-1">
                    <label for="yt-album" class="text-xs font-medium text-[var(--color-text)]">
                      {t('uiAlbum')}
                    </label>
                    <input
                      id="yt-album"
                      type="text"
                      value={ytAlbum()}
                      onInput={(e) => setYtAlbum(e.currentTarget.value)}
                      placeholder={t('uiAlbumPlaceholder')}
                      class="form-input min-h-10 rounded-xl py-1.5 text-sm"
                    />
                  </div>
                  <div class="flex flex-col gap-1 sm:col-span-2 lg:col-span-2">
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

                <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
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
            <Show when={summary().completed > 0 || summary().failed > 0}>
              <Button variant="ghost" size="sm" onClick={() => void handleClearCompleted()}>
                <TrashIcon class="h-3.5 w-3.5" />
                <span>{t('uiClearFinished')}</span>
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
          <ul class="flex flex-col gap-2">
            <For each={jobs()}>
              {(job) => {
                const isActive = () =>
                  job.status === 'queued' ||
                  job.status === 'downloading' ||
                  job.status === 'converting' ||
                  job.status === 'scanning';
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
                    class="glass-card long-press-target flex flex-col gap-2 rounded-2xl p-3.5"
                    onContextMenu={lp.onContextMenu}
                    onPointerDown={lp.onPointerDown}
                    onPointerMove={lp.onPointerMove}
                    onPointerUp={lp.onPointerUp}
                    onPointerCancel={lp.onPointerCancel}
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex min-w-0 flex-1 items-center gap-3">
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
                          <p class="truncate text-sm font-semibold text-[var(--color-text)]">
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
                              job.artist ||
                              job.album_artist ||
                              job.album ||
                              job.genre ||
                              (job.year && job.year >= 1900) ||
                              (job.track_number && job.track_number > 0)
                            }
                          >
                            <div class="mt-1 flex flex-wrap items-center gap-1">
                              <Show when={job.track_number && job.track_number > 0}>
                                <span class="glass-pill tabular-nums rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {t('uiTrackNumberBadge', [job.track_number!])}
                                </span>
                              </Show>
                              <Show when={job.artist}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text)]">
                                  {job.artist}
                                </span>
                              </Show>
                              <Show when={job.album_artist && job.album_artist !== job.artist}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {job.album_artist}
                                </span>
                              </Show>
                              <Show when={job.album}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {job.album}
                                </span>
                              </Show>
                              <Show when={job.genre}>
                                <span class="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                                  {job.genre}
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
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('crudEditImportJob')}
                          onClick={() => setEditJobTarget(job)}
                        >
                          <EditIcon class="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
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
                          class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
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
                  <input name="artist" value={job.artist ?? ''} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiAlbumArtistOptional')}
                  <input name="album_artist" value={job.album_artist ?? ''} class="form-input min-h-10 py-1.5 text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs font-medium">
                  {t('uiAlbum')}
                  <input name="album" value={job.album ?? ''} class="form-input min-h-10 py-1.5 text-sm" />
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
    </div>
  );
}
