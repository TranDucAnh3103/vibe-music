import { createRemoteReceiver } from './remotePlayback';
import { offlineTrack } from '../playlists/offlineDownloads';
import { createResumeSync } from './resumeSync';
import { relatedTracks } from '../library/relatedTracks';
import { MAX_SLEEP_MINUTES } from './playerTypes';
import {
  batch,
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  useContext,
  untrack,
  type Accessor,
  type JSX,
} from 'solid-js';
import { useToast } from '../../components/ToastContext';
import { applyAmbientTintFromUrl, clearAmbientTint } from '../../lib/ambientTint';
import { applyEqPreset, disconnectAudioSource, getDecodedAudioOutput, resumeEqContext, setNormalization, updateNormalization, type EqPreset } from '../../lib/audioEq';
import { canDecodeGapless, createGaplessPlayback, decodeGapless } from './gaplessPlayback';
import { playbackConnection, playbackNetwork, shouldWarmNext, streamQuality, type StreamingPreference, type StreamQuality } from './playbackNetwork';
import { useAuth } from '../auth/authContext';
import { coverArtUrl, fetchTrack, streamTrackUrl } from '../library/libraryApi';
import { t, t as translate } from '../../lib/i18n';
import { ApiError } from '../../lib/http';
import { useMusicData } from '../library/musicDataContext';
import { createAudioWarmup, releaseAudio } from './audioWarmup';
import { recordPlay } from '../playlists/playlistsApi';
import type {
  CrossfadeSeconds,
  PlayableTrack,
  RepeatMode,
  RightSidebarTab,
  SleepTimerMode,
} from './playerTypes';

export interface PlayerContextValue {
  queue: Accessor<PlayableTrack[]>;
  currentIndex: Accessor<number>;
  currentTrack: Accessor<PlayableTrack | null>;
  isPlaying: Accessor<boolean>;
  isBuffering: Accessor<boolean>;
  playRequested: Accessor<boolean>;
  playbackStatus: Accessor<string | null>;
  currentTime: Accessor<number>;
  bufferedTime: Accessor<number>;
  duration: Accessor<number>;
  volume: Accessor<number>;
  muted: Accessor<boolean>;
  shuffle: Accessor<boolean>;
  repeat: Accessor<RepeatMode>;
  autoplay: Accessor<boolean>;
  remoteEnabled: Accessor<boolean>;
  setRemoteEnabled: (enabled: boolean) => void;
  remoteId: Accessor<string | undefined>;
  remoteError: Accessor<boolean>;
  cast: () => Promise<void>;
  streamingPreference: Accessor<StreamingPreference>;
  streamingQuality: Accessor<StreamQuality>;
  normalizeAudio: Accessor<boolean>;
  preloadUpcoming: Accessor<boolean>;
  saveListeningHistory: Accessor<boolean>;
  setStreamingPreference: (preference: StreamingPreference) => void;
  setNormalizeAudio: (enabled: boolean) => void;
  setPreloadUpcoming: (enabled: boolean) => void;
  setSaveListeningHistory: (enabled: boolean) => void;
  setAutoplay: (enabled: boolean) => void;
  playbackRate: Accessor<number>;
  eqPreset: Accessor<EqPreset>;
  crossfadeSec: Accessor<CrossfadeSeconds>;
  sleepTimerMode: Accessor<SleepTimerMode>;
  sleepTimerRemainingSec: Accessor<number | null>;
  playbackError: Accessor<string | null>;
  nowPlayingOpen: Accessor<boolean>;
  rightSidebarTab: Accessor<RightSidebarTab>;
  commandPaletteOpen: Accessor<boolean>;
  shortcutsOpen: Accessor<boolean>;
  setNowPlayingOpen: (open: boolean) => void;
  toggleNowPlaying: () => void;
  setRightSidebarTab: (tab: RightSidebarTab) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  warmCollection: (ids: readonly string[]) => () => void;
  playTrack: (track: PlayableTrack, newQueue?: PlayableTrack[], fromSeconds?: number) => void;
  playQueueAt: (index: number) => void;
  togglePlayPause: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setPlaybackRate: (rate: number) => void;
  setEqPreset: (preset: EqPreset) => void;
  setCrossfadeSec: (sec: CrossfadeSeconds) => void;
  setSleepTimer: (mode: SleepTimerMode) => void;
  retryPlayback: () => void;
  clearPlaybackError: () => void;
  addToQueue: (track: PlayableTrack) => void;
  playNext: (track: PlayableTrack) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  purgeTracks: (trackIds: readonly string[], albumIds?: readonly string[], artistIds?: readonly string[]) => void;
  clearQueue: () => void;
  dismissPlayer: (allowUndo?: boolean) => void;
  restoreDismissed: () => void;
}

interface PersistedPlayerState {
  queue: PlayableTrack[];
  originalQueue: PlayableTrack[];
  currentIndex: number;
  currentTime: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  playbackRate: number;
  eqPreset: EqPreset;
  crossfadeSec?: CrossfadeSeconds;
  autoplay?: boolean;
  dataSaver?: boolean;
  streamingPreference?: StreamingPreference;
  normalizeAudio?: boolean;
  preloadUpcoming?: boolean;
  saveListeningHistory?: boolean;
  savedAt?: number;
}

const STORAGE_PREFIX = 'vibe-player-state:';
const RETRY_DELAYS_MS = [800, 1800, 4000, 8000] as const;
const BUFFER_TIMEOUT_MS = 8000;

const PlayerContext = createContext<PlayerContextValue>();

function fisherYatesShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function PlayerProvider(props: { children: JSX.Element }) {
  const auth = useAuth();
  const musicData = useMusicData();
  const toast = useToast();
  const resumeSync = createResumeSync();
  let maySyncPlayback = false;

  const [queue, setQueue] = createSignal<PlayableTrack[]>([]);
  const [originalQueue, setOriginalQueue] = createSignal<PlayableTrack[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(-1);
  const [isPlaying, setIsPlaying] = createSignal(false);
  const [isBuffering, setIsBuffering] = createSignal(false);
  const [playRequested, setPlayRequested] = createSignal(false);
  const [recovery, setRecovery] = createSignal<'offline' | 'retrying' | null>(null);
  const playbackStatus = () => {
    if (recovery() === 'offline') return t('uiOfflinePlaybackWillResumeWhenYou');
    if (recovery() === 'retrying') return t('uiReconnecting');
    return isBuffering() ? t('uiBuffering') : null;
  };
  const [currentTime, setCurrentTime] = createSignal(0);
  const [bufferedTime, setBufferedTime] = createSignal(0);
  const [duration, setDuration] = createSignal(0);
  const [volume, setVolumeSignal] = createSignal(0.85);
  const [muted, setMuted] = createSignal(false);
  const [shuffle, setShuffle] = createSignal(false);
  const [repeat, setRepeat] = createSignal<RepeatMode>('off');
  const [playbackRate, setPlaybackRateSignal] = createSignal(1);
  const [eqPreset, setEqPresetSignal] = createSignal<EqPreset>('flat');
  const [streamingPreference, updateStreamingPreference] = createSignal<StreamingPreference>('auto');
  const [network, setNetwork] = createSignal(playbackNetwork(undefined, false, false));
  const streamingQuality = () => streamQuality(streamingPreference(), network().metered);
  const dataSaver = () => streamingQuality() === 'saver';
  const [normalizeAudio, updateNormalizeAudio] = createSignal(false);
  const [preloadUpcoming, updatePreloadUpcoming] = createSignal(true);
  const [saveListeningHistory, updateSaveListeningHistory] = createSignal(true);
  let saverFallback = false;
  let activeStreamQuality: StreamQuality = 'original';
  const [autoplay, updateAutoplay] = createSignal(false);
  const [crossfadeSec, setCrossfadeSecSignal] = createSignal<CrossfadeSeconds>(0);
  const [sleepTimerMode, setSleepTimerMode] = createSignal<SleepTimerMode>('off');
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = createSignal<number | null>(null);
  const [playbackError, setPlaybackError] = createSignal<string | null>(null);

  const [nowPlayingOpen, setNowPlayingOpen] = createSignal(true);
  const [rightSidebarTab, setRightSidebarTab] = createSignal<RightSidebarTab>('now');
  const [commandPaletteOpen, setCommandPaletteOpen] = createSignal(false);
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);

  let audio: HTMLAudioElement | undefined;
  let gapless: ReturnType<typeof createGaplessPlayback> | undefined;
  let gaplessStartup: AbortController | undefined;
  let pausedBuffer: { id: string; buffer: AudioBuffer } | undefined;
  let decodedNext: { id: string; buffer: AudioBuffer } | undefined;
  let streamingDecode: { id: string; controller: AbortController } | undefined;
  let onDecodedEnd: () => void;
  const [gaplessRevision, setGaplessRevision] = createSignal(0);

  const stopGapless = () => {
    gaplessStartup?.abort();
    gaplessStartup = undefined;
    streamingDecode?.controller.abort();
    streamingDecode = undefined;
    gapless?.stop();
    decodedNext = undefined;
    setGaplessRevision(0);
  };

  const applyVolume = (level: number) => {
    if (audio) audio.volume = level;
    gapless?.setVolume(level);
  };
  let bindAudioEvents: (element: HTMLAudioElement) => () => void;
  let unbindAudioEvents: (() => void) | undefined;
  let playSeq = 0;
  let retryCount = 0;
  let retryTimer: number | undefined;
  let bufferTimer: number | undefined;
  let pendingSeek: number | undefined;
  let sleepInterval: number | undefined;
  let sleepTimeout: number | undefined;
  let sleepDeadline = 0;
  let pausedBySleep = false;
  let lastSavedAt = 0;
  let historyRecorded = false;
  let activeHistoryTrackId = '';
  let listenedSeconds = 0;
  let lastListeningPosition: number | undefined;
  let restoredForUserId = '';
  let dismissedSnapshot: {
    queue: PlayableTrack[];
    originalQueue: PlayableTrack[];
    currentIndex: number;
    currentTime: number;
    trackDeleted?: boolean;
  } | null = null;

  const storageKey = () => {
    const uid = auth.user()?.id;
    return uid ? `${STORAGE_PREFIX}${uid}` : '';
  };

  const currentTrack = (): PlayableTrack | null => {
    const q = queue();
    const idx = currentIndex();
    if (idx < 0 || idx >= q.length) return null;
    return q[idx] ?? null;
  };

  const nextQueueIndex = () => {
    const q = queue();
    const idx = currentIndex();
    if (q.length === 0 || idx < 0) return -1;
    if (repeat() === 'one') return idx;
    if (idx + 1 < q.length) return idx + 1;
    return repeat() === 'all' ? 0 : -1;
  };
  const nextUpTrack = (): PlayableTrack | null => queue()[nextQueueIndex()] ?? null;

  const clearRetryTimer = () => {
    if (retryTimer !== undefined) {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  };

  const clearBufferTimer = () => {
    window.clearTimeout(bufferTimer);
    bufferTimer = undefined;
  };

  const clearRecovery = () => {
    clearRetryTimer();
    clearBufferTimer();
    setRecovery(null);
  };

  const warmup = createAudioWarmup(
    () => preloadUpcoming() && auth.status() === 'authenticated' && navigator.onLine && !isBuffering() &&
      (document.visibilityState !== 'hidden' || (network().compact && isPlaying())),
    () => currentTrack()?.id,
  );
  const clearPreloader = () => warmup.setNext();
  const maybePreloadNext = () => {
    if (!preloadUpcoming()) return;
    const compact = network().compact || dataSaver();
    if (isPlaying() && shouldWarmNext(duration() - currentTime(), bufferedTime() - currentTime(), compact)) {
      warmup.setNext(nextUpTrack()?.id, streamingQuality(), compact);
    }
  };

  createEffect(() => {
    if (auth.status() === 'authenticated' && !isBuffering()) untrack(warmup.pump);
  });

  const saveState = (force = false) => {
    const key = storageKey();
    if (!key || typeof localStorage === 'undefined') return;
    const now = Date.now();
    if (!force && now - lastSavedAt < 4500) return;
    lastSavedAt = now;
    try {
      const payload: PersistedPlayerState = {
        queue: queue(),
        originalQueue: originalQueue(),
        currentIndex: currentIndex(),
        currentTime: currentTime(),
        volume: volume(),
        muted: muted(),
        shuffle: shuffle(),
        repeat: repeat(),
        playbackRate: playbackRate(),
        eqPreset: eqPreset(),
        crossfadeSec: crossfadeSec(),
        autoplay: autoplay(),
        streamingPreference: streamingPreference(),
        normalizeAudio: normalizeAudio(),
        preloadUpcoming: preloadUpcoming(),
        saveListeningHistory: saveListeningHistory(),
        savedAt: now,
      };
      localStorage.setItem(key, JSON.stringify(payload));
    } catch {
      // Quota or private browsing restriction.
    }
  };

  const clearSleepTimer = (restoreVol = false) => {
    if (sleepInterval !== undefined) {
      window.clearInterval(sleepInterval);
      sleepInterval = undefined;
    }
    window.clearTimeout(sleepTimeout);
    sleepTimeout = undefined;
    sleepDeadline = 0;
    if (restoreVol) applyVolume(muted() ? 0 : volume());
    setSleepTimerMode('off');
    setSleepTimerRemainingSec(null);
  };

  let outgoing: HTMLAudioElement | undefined;
  let overlapTimer: number | undefined;
  let overlapDuration = 0;
  const stopOverlap = () => {
    window.clearInterval(overlapTimer);
    overlapTimer = undefined;
    if (outgoing) {
      disconnectAudioSource(outgoing);
      releaseAudio(outgoing);
    }
    outgoing = undefined;
  };

  const fadeOverlap = () => {
    if (!outgoing || !audio || overlapTimer !== undefined) return;
    const from = outgoing;
    const to = audio;
    const started = performance.now();
    overlapTimer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / overlapDuration);
      const level = muted() ? 0 : volume();
      from.volume = Math.cos(progress * Math.PI / 2) * level;
      to.volume = Math.sin(progress * Math.PI / 2) * level;
      if (progress >= 1 || from.ended) {
        to.volume = level;
        stopOverlap();
      }
    }, 30);
  };

  let offlineSource: string | undefined;
  const releaseOfflineSource = () => {
    if (offlineSource) URL.revokeObjectURL(offlineSource);
    offlineSource = undefined;
  };

  const resetPlayer = (persistReset = false) => {
    stopGapless();
    pausedBuffer = undefined;
    stopOverlap();
    releaseOfflineSource();
    playSeq++;
    pausedBySleep = false;
    setPlayRequested(false);
    pendingSeek = undefined;
    clearRecovery();
    warmup.clear();
    clearSleepTimer(false);
    clearAmbientTint();
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setQueue([]);
    setOriginalQueue([]);
    setCurrentIndex(-1);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setBufferedTime(0);
    setDuration(0);
    setPlaybackError(null);
    historyRecorded = false;
    activeHistoryTrackId = '';
    listenedSeconds = 0;
    lastListeningPosition = undefined;
    if (persistReset) saveState(true);
  };

  // Restore persisted player state per authenticated user (never auto-plays).
  createEffect(() => {
    const status = auth.status();
    const user = auth.user();
    if (status === 'unauthenticated') {
      restoredForUserId = '';
      updateAutoplay(false);
      updateStreamingPreference('auto');
      updateNormalizeAudio(false);
      updatePreloadUpcoming(true);
      updateSaveListeningHistory(true);
      setNormalization(undefined, false);
      maySyncPlayback = false;
      resumeSync.close();
      dismissedSnapshot = null;
      resetPlayer(false);
      return;
    }
    if (status === 'authenticated' && user && restoredForUserId !== user.id) {
      restoredForUserId = user.id;
      let localSavedAt = 0;
      const seqAtRestore = playSeq;
      void resumeSync.open(user.id).then((remote) => {
        if (!remote || auth.user()?.id !== user.id || playSeq !== seqAtRestore || playRequested()
          || Date.parse(remote.updated_at) <= localSavedAt) return;
        const track: PlayableTrack = { ...remote.track, id: remote.track.track_id };
        const existing = queue().findIndex((entry) => entry.id === track.id);
        if (existing < 0) {
          setQueue([track]);
          setOriginalQueue([track]);
        }
        setCurrentIndex(existing < 0 ? 0 : existing);
        setDuration(track.duration_sec || 0);
        setCurrentTime(Math.max(0, remote.position_sec));
      });
      if (typeof localStorage === 'undefined') return;
      try {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${user.id}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;
        localSavedAt = parsed.savedAt ?? 0;
        updateAutoplay(parsed.autoplay === true);
        updateStreamingPreference(parsed.streamingPreference === 'original' || parsed.streamingPreference === 'saver'
          ? parsed.streamingPreference : parsed.dataSaver === true ? 'saver' : 'auto');
        updateNormalizeAudio(parsed.normalizeAudio === true);
        updatePreloadUpcoming(parsed.preloadUpcoming !== false);
        updateSaveListeningHistory(parsed.saveListeningHistory !== false);
        if (typeof parsed.volume === 'number') setVolumeSignal(Math.max(0, Math.min(1, parsed.volume)));
        if (typeof parsed.muted === 'boolean') setMuted(parsed.muted);
        if (typeof parsed.shuffle === 'boolean') setShuffle(parsed.shuffle);
        if (parsed.repeat === 'off' || parsed.repeat === 'all' || parsed.repeat === 'one') {
          setRepeat(parsed.repeat);
        }
        if (typeof parsed.playbackRate === 'number') {
          setPlaybackRateSignal(Math.max(0.5, Math.min(2, parsed.playbackRate)));
        }
        if (
          parsed.eqPreset === 'flat' ||
          parsed.eqPreset === 'bass' ||
          parsed.eqPreset === 'vocal' ||
          parsed.eqPreset === 'acoustic' ||
          parsed.eqPreset === 'night'
        ) {
          setEqPresetSignal(parsed.eqPreset);
        }
        if (
          parsed.crossfadeSec === 0 ||
          parsed.crossfadeSec === 2 ||
          parsed.crossfadeSec === 4 ||
          parsed.crossfadeSec === 6
        ) {
          setCrossfadeSecSignal(parsed.crossfadeSec);
        }
        if (Array.isArray(parsed.queue) && parsed.queue.length > 0 && queue().length === 0) {
          const idx =
            typeof parsed.currentIndex === 'number' &&
            parsed.currentIndex >= 0 &&
            parsed.currentIndex < parsed.queue.length
              ? parsed.currentIndex
              : 0;
          setQueue(parsed.queue);
          setOriginalQueue(
            Array.isArray(parsed.originalQueue) && parsed.originalQueue.length > 0
              ? parsed.originalQueue
              : parsed.queue,
          );
          setCurrentIndex(idx);
          const restoredTrack = parsed.queue[idx];
          if (restoredTrack) {
            setDuration(restoredTrack.duration_sec || 0);
            setCurrentTime(Math.max(0, Number(parsed.currentTime ?? 0)));
            applyAmbientTintFromUrl(coverArtUrl(restoredTrack.cover_art_id, 128));
          }
        }
      } catch {
        // Ignore corrupt saved player state.
      }
    }
  });

  const updateMediaSession = (track: PlayableTrack | null) => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }
    const art = coverArtUrl(track.cover_art_id, 512);
    const artwork = art ? [{ src: art, sizes: '512x512' }] : [];
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork,
      });
    }
  };

  const stopOnPlaybackError = (message: string) => {
    stopOverlap();
    setPlayRequested(false);
    clearRecovery();
    setIsBuffering(false);
    setIsPlaying(false);
    setPlaybackError(message);
    saveState(true);
  };

  const waitForConnection = () => {
    clearRetryTimer();
    clearBufferTimer();
    setRecovery('offline');
    setIsPlaying(false);
    setIsBuffering(true);
    setPlaybackError(null);
    saveState(true);
  };

  const scheduleRetry = () => {
    if (!playRequested() || !currentTrack()) return;
    clearBufferTimer();
    if (network().compact || dataSaver()) clearPreloader();
    if (!navigator.onLine) {
      waitForConnection();
      return;
    }
    if (retryTimer !== undefined) return;
    const delay = RETRY_DELAYS_MS[retryCount];
    if (delay === undefined) {
      stopOnPlaybackError('Playback could not reconnect. Retry to continue from this position.');
      return;
    }
    setRecovery('retrying');
    setIsBuffering(true);
    setIsPlaying(false);
    saveState(true);
    const seq = playSeq;
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined;
      const track = currentTrack();
      if (!track || !playRequested() || seq !== playSeq) return;
      if (!navigator.onLine) {
        waitForConnection();
        return;
      }
      retryCount++;
      startTrack(track, currentTime(), true);
    }, delay);
  };

  const watchBuffer = () => {
    if (!playRequested() || retryTimer !== undefined) return;
    // Preserve an already-buffered next track across transient seeks/waiting blips;
    // warmup.canWarm() already blocks new background transfers while isBuffering() is true.
    setIsBuffering(true);
    setIsPlaying(false);
    if (!navigator.onLine && !offlineSource) {
      waitForConnection();
      return;
    }
    if (bufferTimer === undefined) {
      bufferTimer = window.setTimeout(scheduleRetry, BUFFER_TIMEOUT_MS);
    }
  };

  const applyPendingSeek = () => {
    if (!audio || audio.readyState < 1 || pendingSeek === undefined) return;
    const target = Number.isFinite(audio.duration) ? Math.min(pendingSeek, audio.duration) : pendingSeek;
    try {
      audio.currentTime = target;
      pendingSeek = undefined;
    } catch {
      // Retry the seek when the stream can play or the connection recovers.
    }
  };

  const requestPlay = () => {
    if (!audio) return;
    const seq = playSeq;
    watchBuffer();
    void audio.play()?.catch((error: unknown) => {
      if (seq !== playSeq || !playRequested()) return;
      if (error instanceof Error && error.name === 'NotAllowedError') {
        stopOnPlaybackError('Playback blocked by browser. Press Play to continue.');
      } else if (!(error instanceof Error && error.name === 'AbortError')) {
        scheduleRetry();
      }
    });
  };

  const syncPosition = (force = false) => {
    const user = auth.user();
    const token = auth.csrfToken();
    const track = currentTrack();
    if (maySyncPlayback && user && token && track && !recovery()) {
      void resumeSync.save(user.id, token, track, currentTime(), force);
    }
  };

  const showTrack = (track: PlayableTrack, position: number, newTrack: boolean) => {
    setCurrentTime(position);
    setBufferedTime(0);
    setDuration(track.duration_sec || 0);
    updateMediaSession(track);
    applyAmbientTintFromUrl(coverArtUrl(track.cover_art_id, 128));
    lastListeningPosition = undefined;
    if (newTrack && track.id !== activeHistoryTrackId) {
      activeHistoryTrackId = track.id;
      listenedSeconds = 0;
      historyRecorded = false;
    }
  };

  const startDecoded = (buffer: AudioBuffer, position: number) => {
    if (!gapless) return;
    const offset = Math.min(position, buffer.duration);
    pendingSeek = undefined;
    setCurrentTime(offset);
    setDuration(buffer.duration);
    setBufferedTime(buffer.duration);
    applyVolume(muted() ? 0 : volume());
    applyEqPreset(undefined, eqPreset());
    setNormalization(undefined, normalizeAudio());
    gapless.play(buffer, offset, playbackRate());
    setGaplessRevision((value) => value + 1);
    clearRecovery();
    setIsBuffering(false);
    setIsPlaying(true);
    saveState(true);
  };

  const tryGapless = (track: PlayableTrack, saved: AudioBuffer | undefined, fallback: () => void) => {
    if (crossfadeSec() || dataSaver() || !navigator.onLine || typeof window.AudioContext !== 'function') return false;
    const next = nextUpTrack();
    const compact = network().compact;
    if (!saved && (!next || !canDecodeGapless(track.duration_sec, 48_000, compact) ||
        !canDecodeGapless(next.duration_sec, 48_000, compact))) return false;
    const output = getDecodedAudioOutput();
    if (!output) return false;
    gapless ??= createGaplessPlayback(output.context, output.input, () => onDecodedEnd());
    const { context } = gapless;
    if (audio) {
      disconnectAudioSource(audio);
      releaseAudio(audio);
    }
    warmup.clear();
    const controller = new AbortController();
    gaplessStartup = controller;
    // Give the native streaming path priority if the first full decode takes too long.
    const timer = window.setTimeout(() => {
      if (gaplessStartup !== controller) return;
      gaplessStartup = undefined;
      controller.abort();
      fallback();
    }, 950);
    setIsBuffering(true);
    const resume = context.state === 'running' ? Promise.resolve() : context.resume();
    void Promise.all([resume, saved ?? decodeGapless(context, track.id, controller.signal, compact)]).then(([, buffer]) => {
      if (gaplessStartup !== controller) return;
      startDecoded(buffer, currentTime());
      gaplessStartup = undefined;
    }).catch(() => {
      if (gaplessStartup !== controller) return;
      gaplessStartup = undefined;
      controller.abort();
      fallback();
    }).finally(() => window.clearTimeout(timer));
    return true;
  };

  const prepareGaplessFromStream = () => {
    const track = nextUpTrack();
    if (!track || crossfadeSec() || dataSaver() || network().compact || !navigator.onLine ||
        sleepTimerMode() === 'track' || streamingDecode?.id === track.id ||
        !canDecodeGapless(track.duration_sec, 48_000) || typeof window.AudioContext !== 'function') return;
    const output = getDecodedAudioOutput();
    if (!output) return;
    streamingDecode?.controller.abort();
    decodedNext = undefined;
    const controller = new AbortController();
    streamingDecode = { id: track.id, controller };
    void decodeGapless(output.context, track.id, controller.signal).then((buffer) => {
      if (!controller.signal.aborted) decodedNext = { id: track.id, buffer };
    }).catch(() => {
      // The native warmup still has a chance to prepare this track.
    });
  };

  const startTrack = (track: PlayableTrack, resumeAtSec = 0, isRetry = false, overlap = 0, skipGapless = false) => {
    const seq = ++playSeq;
    const saved = pausedBuffer?.id === track.id ? pausedBuffer.buffer :
      decodedNext?.id === track.id ? decodedNext.buffer : undefined;
    pausedBuffer = undefined;
    stopGapless();
    stopOverlap();
    maySyncPlayback = true;
    if (!isRetry) {
      saverFallback = false;
      pausedBySleep = false;
      retryCount = 0;
      setRecovery(null);
    }
    clearRetryTimer();
    clearBufferTimer();
    setPlayRequested(true);
    showTrack(track, resumeAtSec, !isRetry);
    pendingSeek = resumeAtSec > 0 ? resumeAtSec : undefined;
    setPlaybackError(null);
    if (!audio) return;
    releaseOfflineSource();
    if (!navigator.onLine) {
      releaseAudio(audio);
      setIsBuffering(true);
      const user = auth.user()?.id;
      if (!user) {
        waitForConnection();
        return;
      }
      void offlineTrack(user, track.id).catch(() => undefined).then((blob) => {
        if (!audio || seq !== playSeq || !playRequested() || auth.user()?.id !== user) return;
        if (!blob) {
          if (navigator.onLine) startTrack(track, resumeAtSec, true);
          else waitForConnection();
          return;
        }
        offlineSource = URL.createObjectURL(blob);
        audio.src = offlineSource;
        audio.volume = muted() ? 0 : volume();
        audio.playbackRate = playbackRate();
        setRecovery(null);
        applyEqPreset(audio, eqPreset());
        setNormalization(audio, normalizeAudio());
        resumeEqContext();
        requestPlay();
        saveState(true);
      });
      return;
    }
    const startNative = () => {
      if (seq !== playSeq || !playRequested() || !audio) return;
      if (!navigator.onLine) {
        startTrack(track, currentTime(), true);
        return;
      }
      setIsBuffering(true);
      activeStreamQuality = saverFallback ? 'original' : streamingQuality();
      const prepared = !isRetry ? warmup.take(track.id, activeStreamQuality) : undefined;
      if (overlap > 0 && !audio.paused) {
        unbindAudioEvents?.();
        outgoing = audio;
        overlapDuration = overlap * 1000;
        audio = prepared ?? new Audio();
        unbindAudioEvents = bindAudioEvents(audio);
      } else if (prepared) {
        unbindAudioEvents?.();
        releaseAudio(audio);
        audio = prepared;
        unbindAudioEvents = bindAudioEvents(audio);
      }
      if (!prepared) audio.src = streamTrackUrl(track.id, activeStreamQuality);
      clearPreloader();
      audio.volume = outgoing ? 0 : muted() ? 0 : volume();
      audio.playbackRate = playbackRate();
      applyEqPreset(audio, eqPreset(), !!outgoing);
      setNormalization(audio, normalizeAudio());
      resumeEqContext();
      applyPendingSeek();
      requestPlay();
      saveState(true);
    };
    if (overlap || (skipGapless && !saved) || isRetry || !tryGapless(track, saved, startNative)) startNative();
  };

  const updateListeningHistory = (position: number) => {
    const track = currentTrack();
    const csrf = auth.csrfToken();
    if (!saveListeningHistory() || historyRecorded || !track || !csrf || !isPlaying()) return;
    const difference = lastListeningPosition === undefined ? 0 : position - lastListeningPosition;
    lastListeningPosition = position;
    if (difference > 0 && difference <= 2) listenedSeconds += difference;
    const minimum = Math.min(10, (duration() || track.duration_sec || 30) * 0.5);
    if (listenedSeconds < minimum) return;
    historyRecorded = true;
    void recordPlay({
      track_id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      album_id: track.album_id,
      cover_art_id: track.cover_art_id,
      duration_sec: track.duration_sec,
    }, csrf).catch(() => { /* History remains optional during playback. */ });
  };

  createEffect(() => {
    const revision = gaplessRevision();
    const index = nextQueueIndex();
    const track = queue()[index];
    const rate = playbackRate();
    const compact = network().compact;
    const saving = dataSaver();
    const canAdvance = sleepTimerMode() !== 'track' && playRequested();
    const engine = gapless;
    const current = engine?.buffer();
    if (!preloadUpcoming() || !revision || !engine || !current || !track || !canAdvance || saving) return;
    if (decodedNext?.id !== track.id) decodedNext = undefined;
    const controller = new AbortController();
    onCleanup(() => {
      controller.abort();
      engine.cancelNext();
    });
    const prepare = async () => {
      const source = track.id === untrack(currentTrack)?.id ? current : decodedNext?.buffer;
      const buffer = source ?? (canDecodeGapless(track.duration_sec, engine.context.sampleRate, compact)
        ? await decodeGapless(engine.context, track.id, controller.signal, compact) : undefined);
      if (!buffer || controller.signal.aborted) return;
      decodedNext = { id: track.id, buffer };
      engine.prepareNext(buffer, rate, () => batch(() => {
        decodedNext = undefined;
        syncPosition(true);
        setCurrentIndex(index);
        showTrack(track, engine.position(), true);
        setDuration(buffer.duration);
        setBufferedTime(buffer.duration);
        setGaplessRevision((value) => value + 1);
        saveState(true);
      }));
    };
    void prepare().catch(() => {
      // A slow, unsupported or oversized next track falls back to streaming at the boundary.
    });
  });

  const playTrack = (track: PlayableTrack, newQueue?: PlayableTrack[], fromSeconds = 0) => {
    if (newQueue && newQueue.length > 0) {
      const orig = [...newQueue];
      setOriginalQueue(orig);
      if (shuffle() && orig.length > 1) {
        const rest = orig.filter((t) => t.id !== track.id);
        const shuffled = [track, ...fisherYatesShuffle(rest)];
        setQueue(shuffled);
        setCurrentIndex(0);
        startTrack(track, fromSeconds);
        return;
      }
      const idx = orig.findIndex((t) => t.id === track.id);
      setQueue(orig);
      const targetIdx = idx >= 0 ? idx : 0;
      setCurrentIndex(targetIdx);
      startTrack(orig[targetIdx] ?? track, fromSeconds);
      return;
    }
    const existingIdx = queue().findIndex((t) => t.id === track.id);
    if (existingIdx >= 0) {
      setCurrentIndex(existingIdx);
      startTrack(track, fromSeconds);
      return;
    }
    setOriginalQueue([track]);
    setQueue([track]);
    setCurrentIndex(0);
    startTrack(track, fromSeconds);
  };

  const playQueueAt = (index: number, skipGapless = false) => {
    const q = queue();
    const target = q[index];
    if (!target) return;
    setCurrentIndex(index);
    startTrack(target, 0, false, 0, skipGapless);
  };

  const pauseGapless = () => {
    const buffer = gapless?.buffer();
    const track = currentTrack();
    if (buffer && track && gapless) {
      pausedBuffer = { id: track.id, buffer };
      setCurrentTime(gapless.position());
    }
    stopGapless();
  };

  const pausePlayback = () => {
    playSeq++;
    stopOverlap();
    if (audio) audio.volume = muted() ? 0 : volume();
    setPlayRequested(false);
    clearRecovery();
    if (network().compact || dataSaver()) clearPreloader();
    pauseGapless();
    audio?.pause();
    setIsPlaying(false);
    setIsBuffering(false);
    syncPosition(true);
    saveState(true);
  };

  const resumePlayback = () => {
    const track = currentTrack();
    if (!track || !audio || playRequested()) return;
    pausedBySleep = false;
    retryCount = 0;
    if (pausedBuffer?.id === track.id) {
      startTrack(track, currentTime());
      return;
    }
    if (!audio.getAttribute('src') || audio.error || playbackError() || pendingSeek !== undefined) {
      startTrack(track, currentTime(), Boolean(audio.error || playbackError()));
      return;
    }
    setPlayRequested(true);
    if (!navigator.onLine && !offlineSource && audio.readyState < 3) {
      waitForConnection();
      return;
    }
    resumeEqContext();
    requestPlay();
  };

  const togglePlayPause = () => {
    if (playRequested()) pausePlayback();
    else resumePlayback();
  };

  const retryPlayback = () => {
    const track = currentTrack();
    if (!track) return;
    pausedBySleep = false;
    retryCount = 0;
    setRecovery(null);
    startTrack(track, currentTime(), true);
  };

  const clearPlaybackError = () => setPlaybackError(null);

  const advanceQueue = (skipGapless = false) => {
    if (!queue().length) return;
    const index = nextQueueIndex();
    if (index >= 0) {
      playQueueAt(index, skipGapless);
      return;
    }
    setPlayRequested(false);
    clearRecovery();
    setIsBuffering(false);
    setIsPlaying(false);
    setCurrentTime(0);
    saveState(true);
  };
  const next = () => advanceQueue();

  const previous = () => {
    const q = queue();
    if (q.length === 0) return;
    if (currentTime() > 3) {
      seek(0);
      return;
    }
    const idx = currentIndex();
    if (idx > 0) {
      playQueueAt(idx - 1);
    } else if (repeat() === 'all') {
      playQueueAt(q.length - 1);
    } else {
      seek(0);
    }
  };

  const seek = (seconds: number) => {
    if (!audio) return;
    const clamped = Math.max(0, Math.min(seconds, duration() || seconds));
    lastListeningPosition = undefined;
    const buffer = gapless?.buffer();
    if (buffer) {
      startDecoded(buffer, clamped);
      syncPosition(true);
      return;
    }
    pendingSeek = clamped;
    if (!recovery() && audio.getAttribute('src')) applyPendingSeek();
    setCurrentTime(clamped);
    syncPosition(true);
    saveState(true);
  };

  const setVolume = (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeSignal(clamped);
    if (clamped > 0 && muted()) setMuted(false);
    applyVolume(clamped);
    saveState(true);
  };

  const toggleMute = () => {
    const nextMuted = !muted();
    setMuted(nextMuted);
    applyVolume(nextMuted ? 0 : volume());
    saveState(true);
  };

  const toggleShuffle = () => {
    const nextOn = !shuffle();
    setShuffle(nextOn);
    const cur = currentTrack();
    const q = queue();
    if (q.length > 1 && cur) {
      if (nextOn) {
        if (originalQueue().length === 0) setOriginalQueue([...q]);
        const rest = q.filter((_, i) => i !== currentIndex());
        setQueue([cur, ...fisherYatesShuffle(rest)]);
        setCurrentIndex(0);
      } else {
        const orig = originalQueue().length > 0 ? originalQueue() : q;
        const origIdx = orig.findIndex((t) => t.id === cur.id);
        setQueue([...orig]);
        setCurrentIndex(origIdx >= 0 ? origIdx : 0);
      }
      clearPreloader();
    }
    toast.showToast(nextOn ? translate('uiShuffleOn') : translate('uiShuffleOff'));
    saveState(true);
  };

  const cycleRepeat = () => {
    const nextMode: RepeatMode = repeat() === 'off' ? 'all' : repeat() === 'all' ? 'one' : 'off';
    setRepeat(nextMode);
    toast.showToast(
      nextMode === 'off'
        ? translate('uiRepeatOff')
        : nextMode === 'all'
          ? translate('uiRepeatQueue')
          : translate('uiRepeatCurrentTrack'),
    );
    saveState(true);
  };

  const setPlaybackRate = (rate: number) => {
    const clamped = Math.max(0.5, Math.min(2, rate));
    setPlaybackRateSignal(clamped);
    if (audio) audio.playbackRate = clamped;
    const buffer = gapless?.buffer();
    if (gapless && buffer) startDecoded(buffer, gapless.position());
    saveState(true);
  };

  const setEqPreset = (preset: EqPreset) => {
    setEqPresetSignal(preset);
    applyEqPreset(gapless?.buffer() || gaplessStartup ? undefined : audio, preset);
    saveState(true);
  };

  const switchToStreaming = () => {
    const track = currentTrack();
    if (track && (gaplessStartup || gapless?.buffer())) {
      decodedNext = undefined;
      startTrack(track, gapless?.buffer() ? gapless.position() : currentTime(), false, 0, true);
    } else if (streamingDecode) {
      streamingDecode.controller.abort();
      streamingDecode = undefined;
      decodedNext = undefined;
    }
  };

  createEffect((previous?: { quality: StreamQuality; compact: boolean }) => {
    const quality = streamingQuality();
    const compact = network().compact;
    if (previous && (previous.quality !== quality || previous.compact !== compact)) {
      untrack(() => {
        warmup.clear();
        if (quality === 'saver' && previous.quality !== quality) {
          const track = currentTrack();
          if (track && playRequested() && !recovery() && navigator.onLine && !offlineSource &&
              !saverFallback && !gapless?.buffer() && !gaplessStartup && activeStreamQuality === 'original') {
            startTrack(track, pendingSeek ?? audio?.currentTime ?? currentTime(), true);
          } else {
            switchToStreaming();
          }
        }
        maybePreloadNext();
      });
    }
    return { quality, compact };
  });

  const setCrossfadeSec = (sec: CrossfadeSeconds) => {
    if (sec === 0 && outgoing) {
      stopOverlap();
      if (audio) audio.volume = muted() ? 0 : volume();
    }
    setCrossfadeSecSignal(sec);
    if (sec > 0) switchToStreaming();
    saveState(true);
    toast.showToast(sec === 0 ? translate('uiCrossfadeOff') : translate('uiCrossfadeSetToS', [sec]));
  };

  const pauseForSleep = (message: string) => {
    pausedBySleep = true;
    playSeq++;
    setPlayRequested(false);
    clearRecovery();
    stopOverlap();
    pauseGapless();
    audio?.pause();
    clearSleepTimer(true);
    setIsPlaying(false);
    setIsBuffering(false);
    saveState(true);
    toast.showToast(message);
  };

  const updateSleepCountdown = () => {
    if (!sleepDeadline) return;
    const remainingMs = sleepDeadline - Date.now();
    if (remainingMs <= 0) {
      pauseForSleep('Sleep timer paused playback');
      return;
    }
    setSleepTimerRemainingSec(Math.ceil(remainingMs / 1000));
    if (remainingMs <= 5000 && !muted()) {
      applyVolume(volume() * (remainingMs / 5000));
    }
  };

  const setSleepTimer = (mode: SleepTimerMode) => {
    if (typeof mode === 'number' && (!Number.isInteger(mode) || mode < 1 || mode > MAX_SLEEP_MINUTES)) return;
    clearSleepTimer(true);
    setSleepTimerMode(mode);
    if (mode === 'off') {
      toast.showToast(translate('uiSleepTimerTurnedOff'));
    } else if (mode === 'track') {
      toast.showToast(translate('uiSleepTimerSetEndOfTrack'));
    } else {
      sleepDeadline = Date.now() + mode * 60_000;
      updateSleepCountdown();
      sleepInterval = window.setInterval(updateSleepCountdown, 1000);
      sleepTimeout = window.setTimeout(updateSleepCountdown, mode * 60_000);
      toast.showToast(translate('uiSleepTimerSetForMin', [mode]));
    }
  };

  const addToQueue = (track: PlayableTrack) => {
    const q = queue();
    if (q.length === 0) {
      playTrack(track);
      return;
    }
    setQueue([...q, track]);
    setOriginalQueue((prev) => [...prev, track]);
    maybePreloadNext();
    saveState(true);
  };

  const playNext = (track: PlayableTrack) => {
    const q = queue();
    if (q.length === 0) {
      playTrack(track);
      return;
    }
    const insertAt = currentIndex() + 1;
    const copy = [...q];
    copy.splice(insertAt, 0, track);
    setQueue(copy);
    setOriginalQueue((prev) => {
      const nextOrig = [...prev];
      nextOrig.splice(Math.min(insertAt, nextOrig.length), 0, track);
      return nextOrig;
    });
    clearPreloader();
    maybePreloadNext();
    saveState(true);
  };

  const removeFromQueue = (index: number) => {
    const q = queue();
    if (index < 0 || index >= q.length) return;
    const removed = q[index]!;
    const copy = q.filter((_, i) => i !== index);
    const cur = currentIndex();
    const original = originalQueue();
    if (copy.length === 0) {
      resetPlayer(true);
      return;
    }
    setQueue(copy);
    const originalIndex = original.indexOf(removed);
    const remainingOriginal = original.filter((_, i) => i !== originalIndex);
    setOriginalQueue(remainingOriginal);
    if (index < cur) {
      setCurrentIndex(cur - 1);
    } else if (index === cur) {
      const nextIdx = Math.min(cur, copy.length - 1);
      setCurrentIndex(nextIdx);
      const target = copy[nextIdx];
      if (target && playRequested()) startTrack(target);
      else {
        pausedBuffer = undefined;
        pendingSeek = undefined;
        if (audio) releaseAudio(audio);
        setCurrentTime(0);
        setBufferedTime(0);
        setDuration(target?.duration_sec ?? 0);
      }
    }
    clearPreloader();
    saveState(true);
    if (index > cur) {
      toast.showToast({
        message: t('removedFromQueue'),
        actionLabel: t('undo'),
        onAction: () => void (async () => {
          const problem = await checkUndoTrack(removed.id);
          if (problem) {
            notifyUndoProblem(problem);
            return;
          }
          if (queue() !== copy || originalQueue() !== remainingOriginal) {
            toast.showToast(t('queueChanged'));
            return;
          }
          const insertAt = Math.max(index, currentIndex() + 1);
          const restored = [...copy];
          restored.splice(insertAt, 0, removed);
          setQueue(restored);
          setOriginalQueue(original);
          clearPreloader();
          maybePreloadNext();
          saveState(true);
        })(),
      });
    }
  };

  const moveQueueItem = (fromIndex: number, toIndex: number) => {
    const q = queue();
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= q.length ||
      toIndex >= q.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const copy = [...q];
    const [item] = copy.splice(fromIndex, 1);
    if (!item) return;
    copy.splice(toIndex, 0, item);

    const cur = currentIndex();
    if (cur === fromIndex) {
      setCurrentIndex(toIndex);
    } else if (fromIndex < cur && toIndex >= cur) {
      setCurrentIndex(cur - 1);
    } else if (fromIndex > cur && toIndex <= cur) {
      setCurrentIndex(cur + 1);
    }
    setQueue(copy);
    clearPreloader();
    saveState(true);
  };

  const clearQueue = () => {
    resetPlayer(true);
    toast.showToast(translate('uiQueueCleared'));
  };

  const purgeTracks = (
    trackIds: readonly string[],
    albumIds: readonly string[] = [],
    artistIds: readonly string[] = [],
  ) => {
    const trSet = new Set(trackIds);
    const alSet = new Set(albumIds);
    const arSet = new Set(artistIds);
    const matches = (t: PlayableTrack) =>
      trSet.has(t.id) ||
      (!!t.album_id && alSet.has(t.album_id)) ||
      (!!t.artist_id && arSet.has(t.artist_id));

    if (dismissedSnapshot && !dismissedSnapshot.trackDeleted) {
      const playing = dismissedSnapshot.queue[dismissedSnapshot.currentIndex];
      if (playing && matches(playing)) {
        dismissedSnapshot.trackDeleted = true;
        dismissedSnapshot.queue = [];
        dismissedSnapshot.originalQueue = [];
      } else {
        dismissedSnapshot.queue = dismissedSnapshot.queue.filter((track) => !matches(track));
        dismissedSnapshot.originalQueue = dismissedSnapshot.originalQueue.filter((track) => !matches(track));
        dismissedSnapshot.currentIndex = playing ? dismissedSnapshot.queue.indexOf(playing) : -1;
      }
    }

    const q = queue();
    if (q.length === 0) return;
    const cur = currentTrack();
    const curRemoved = !!cur && matches(cur);
    const remaining = q.filter((t) => !matches(t));
    if (remaining.length === q.length) return;

    if (remaining.length === 0) {
      maySyncPlayback = false;
      resetPlayer(true);
      return;
    }

    setQueue(remaining);
    setOriginalQueue((prev) => prev.filter((t) => !matches(t)));
    clearPreloader();

    if (curRemoved) {
      maySyncPlayback = false;
      stopGapless();
      pausedBuffer = undefined;
      stopOverlap();
      releaseOfflineSource();
      playSeq++;
      setPlayRequested(false);
      pendingSeek = undefined;
      clearRecovery();
      historyRecorded = true;
      activeHistoryTrackId = '';
      listenedSeconds = 0;
      lastListeningPosition = undefined;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      const nextIdx = Math.min(Math.max(0, currentIndex()), remaining.length - 1);
      setCurrentIndex(nextIdx);
      setIsPlaying(false);
      setIsBuffering(false);
      setCurrentTime(0);
      setBufferedTime(0);
      setDuration(remaining[nextIdx]?.duration_sec ?? 0);
      setPlaybackError(null);
    } else if (cur) {
      const nextIdx = remaining.findIndex((t) => t.id === cur.id);
      if (nextIdx >= 0) setCurrentIndex(nextIdx);
    }
    saveState(true);
  };

  const notifyUndoProblem = (problem: 'deleted' | 'unavailable') => {
    toast.showToast({ message: t(problem === 'deleted' ? 'undoTrackDeleted' : 'undoTrackUnavailable'), tone: 'warn' });
  };

  const checkUndoTrack = async (trackId: string): Promise<'deleted' | 'unavailable' | null> => {
    const signal = AbortSignal.timeout(5000);
    try {
      const track = await fetchTrack(trackId, signal);
      if (track.id !== trackId) return 'unavailable';
      // The library index can still hold deleted files until the next scan.
      const stream = await fetch(streamTrackUrl(trackId), { method: 'HEAD', cache: 'no-store', signal });
      if (stream.status === 404 || stream.status === 410) return 'deleted';
      const contentType = stream.headers.get('Content-Type') ?? '';
      return stream.ok && !/\b(?:xml|json|html)\b/i.test(contentType) ? null : 'unavailable';
    } catch (error) {
      const deleted = error instanceof ApiError && (error.status === 404 || error.status === 410);
      return deleted ? 'deleted' : 'unavailable';
    }
  };

  const dismissPlayer = (allowUndo = true) => {
    if (!allowUndo) {
      if (dismissedSnapshot) {
        dismissedSnapshot.trackDeleted = true;
        dismissedSnapshot.queue = [];
        dismissedSnapshot.originalQueue = [];
      }
      resetPlayer(true);
      return;
    }
    if (queue().length === 0) return;
    dismissedSnapshot = {
      queue: [...queue()],
      originalQueue: [...originalQueue()],
      currentIndex: currentIndex(),
      currentTime: currentTime(),
    };
    resetPlayer(true);
    toast.showToast({
      message: 'Player dismissed',
      actionLabel: 'Undo',
      onAction: () => void restoreDismissed(),
    });
  };

  const restoreDismissed = async () => {
    const snap = dismissedSnapshot;
    if (!snap) return;
    const trackId = snap.queue[snap.currentIndex]?.id;
    const revision = playSeq;
    const problem = snap.trackDeleted ? 'deleted' : trackId ? await checkUndoTrack(trackId) : 'unavailable';
    if (dismissedSnapshot !== snap) return;
    dismissedSnapshot = null;
    const warning = snap.trackDeleted ? 'deleted' : problem;
    if (warning) {
      notifyUndoProblem(warning);
      return;
    }
    if (revision !== playSeq || queue().length > 0) return;
    setQueue(snap.queue);
    setOriginalQueue(snap.originalQueue);
    setCurrentIndex(snap.currentIndex);
    setCurrentTime(snap.currentTime);
    const track = snap.queue[snap.currentIndex];
    if (track) {
      setDuration(track.duration_sec || 0);
      applyAmbientTintFromUrl(coverArtUrl(track.cover_art_id, 128));
    }
    saveState(true);
  };

  const remote = createRemoteReceiver(auth, currentTrack, playRequested, (action, signal) => {
    switch (action.command) {
      case 'play': resumePlayback(); break;
      case 'pause': pausePlayback(); break;
      case 'next': next(); break;
      case 'previous': previous(); break;
      case 'handoff': {
        const { track_id, position_sec } = action;
        void fetchTrack(track_id, signal).then((track) => {
          if (signal.aborted) return;
          toast.showToast({
            message: `${t('remoteHandoffReady')} · ${track.title}`,
            actionLabel: t('playTrack'),
            onAction: () => {
              if (!signal.aborted) playTrack(track, [track], position_sec);
            },
          });
        }).catch(() => {
          if (!signal.aborted) toast.showToast({ message: t('remoteError'), tone: 'error' });
        });
        break;
      }
    }
  });

  const cast = async () => {
    switchToStreaming();
    const client = (audio as (HTMLAudioElement & { remote?: { prompt(): Promise<void> } }) | undefined)?.remote;
    if (!client || !audio?.getAttribute('src')) throw new Error('CAST_UNAVAILABLE');
    await client.prompt();
  };

  const toggleNowPlaying = () => setNowPlayingOpen((prev) => !prev);

  onMount(() => {
    const mobile = window.matchMedia?.('(pointer: coarse)');
    const standalone = window.matchMedia?.('(display-mode: standalone)');
    const connection = playbackConnection();
    const updateNetwork = () => setNetwork(playbackNetwork(connection, mobile?.matches ?? false,
      Boolean(standalone?.matches || (navigator as Navigator & { standalone?: boolean }).standalone)));
    updateNetwork();
    connection?.addEventListener?.('change', updateNetwork);
    mobile?.addEventListener?.('change', updateNetwork);
    standalone?.addEventListener?.('change', updateNetwork);
    audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volume();

    const updateBuffered = () => {
      if (!audio) return;
      const position = audio.currentTime;
      const ranges = audio.buffered;
      for (let index = 0; index < ranges.length; index++) {
        if (ranges.start(index) <= position && position <= ranges.end(index)) {
          setBufferedTime(ranges.end(index));
          return;
        }
      }
      setBufferedTime(position);
    };

    const onPlaying = () => {
      if (gaplessStartup || gapless?.buffer()) return;
      updateSleepCountdown();
      if (!playRequested()) {
        audio?.pause();
        return;
      }
      fadeOverlap();
      retryCount = 0;
      clearRecovery();
      setPlaybackError(null);
      setIsPlaying(true);
      setIsBuffering(false);
      updateBuffered();
      maybePreloadNext();
    };
    const onPause = () => {
      if (!gapless?.buffer()) setIsPlaying(false);
    };
    const onWaiting = () => {
      if (!gaplessStartup && !gapless?.buffer()) watchBuffer();
    };
    const onStalled = () => {
      if (audio && audio.readyState < 3) onWaiting();
    };
    const onCanPlay = () => {
      applyPendingSeek();
      updateBuffered();
    };
    const onProgress = () => {
      updateBuffered();
      if (network().compact || dataSaver()) maybePreloadNext();
    };
    const onTimeUpdate = () => {
      updateSleepCountdown();
      if (!audio || gaplessStartup || gapless?.buffer() || pausedBySleep ||
          pendingSeek !== undefined || recovery() || audio.seeking) return;
      if (!Number.isFinite(audio.currentTime)) return;
      setCurrentTime(audio.currentTime);
      updateListeningHistory(audio.currentTime);
      updateBuffered();
      syncPosition();
      updateNormalization();
      saveState(false);
      const rem = (duration() || 0) - audio.currentTime;
      maybePreloadNext();
      if (rem > 0 && rem <= 15) prepareGaplessFromStream();
      const fadeSec = crossfadeSec();
      const nextTrack = nextUpTrack();
      if (!outgoing && !offlineSource && navigator.onLine && isPlaying() && nextTrack && nextQueueIndex() !== currentIndex()
        && fadeSec > 0 && rem > 0 && rem <= fadeSec && duration() > fadeSec + 4 && sleepTimerMode() === 'off') {
        const index = currentIndex() + 1;
        syncPosition(true);
        setCurrentIndex(index < queue().length ? index : 0);
        startTrack(nextTrack, 0, false, rem);
      }
    };
    const onLoadedMeta = () => {
      if (gaplessStartup || gapless?.buffer()) return;
      applyPendingSeek();
      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const handleEnded = (decoded = false) => {
      updateSleepCountdown();
      if (!playRequested() || recovery()) return;
      if (sleepTimerMode() === 'track') {
        pauseForSleep('Sleep timer paused after track');
        return;
      }
      const track = currentTrack();
      if (autoplay() && track && repeat() === 'off' && currentIndex() === queue().length - 1) {
        const endedQueue = queue();
        const seq = playSeq;
        setIsPlaying(false);
        void relatedTracks(track, endedQueue.map((entry) => entry.id)).catch(() => []).then((suggestions) => {
          if (seq !== playSeq || currentTrack() !== track || queue() !== endedQueue || !playRequested()) return;
          if (!decoded && !audio?.ended) return;
          const first = suggestions[0];
          if (autoplay() && first && sleepTimerMode() !== 'track') playTrack(first, suggestions);
          else advanceQueue(true);
        });
        return;
      }
      advanceQueue(true);
    };
    const onEnded = () => handleEnded();
    onDecodedEnd = () => {
      setGaplessRevision(0);
      setCurrentTime(duration());
      syncPosition(true);
      handleEnded(true);
    };
    const decodedTicker = window.setInterval(() => {
      if (!gapless?.buffer()) return;
      updateSleepCountdown();
      if (!gapless.buffer()) return;
      const position = gapless.position();
      setCurrentTime(position);
      updateListeningHistory(position);
      syncPosition();
      updateNormalization();
      saveState();
    }, 200);
    const onError = () => {
      const track = currentTrack();
      if (track && activeStreamQuality === 'saver' && !saverFallback && !offlineSource && playRequested()) {
        saverFallback = true;
        startTrack(track, currentTime(), true);
      } else if (audio?.getAttribute('src')) scheduleRetry();
    };
    const onOffline = () => {
      if (playRequested() && (isBuffering() || recovery())) waitForConnection();
    };
    const onOnline = () => {
      const track = currentTrack();
      if (!track || !playRequested() || !recovery()) return;
      retryCount = 0;
      setRecovery('retrying');
      startTrack(track, currentTime(), true);
    };

    bindAudioEvents = (element) => {
      element.addEventListener('playing', onPlaying);
      element.addEventListener('pause', onPause);
      element.addEventListener('waiting', onWaiting);
      element.addEventListener('canplay', onCanPlay);
      element.addEventListener('stalled', onStalled);
      element.addEventListener('progress', onProgress);
      element.addEventListener('timeupdate', onTimeUpdate);
      element.addEventListener('loadedmetadata', onLoadedMeta);
      element.addEventListener('ended', onEnded);
      element.addEventListener('error', onError);
      return () => {
        element.removeEventListener('playing', onPlaying);
        element.removeEventListener('pause', onPause);
        element.removeEventListener('waiting', onWaiting);
        element.removeEventListener('canplay', onCanPlay);
        element.removeEventListener('stalled', onStalled);
        element.removeEventListener('progress', onProgress);
        element.removeEventListener('timeupdate', onTimeUpdate);
        element.removeEventListener('loadedmetadata', onLoadedMeta);
        element.removeEventListener('ended', onEnded);
        element.removeEventListener('error', onError);
      };
    };
    unbindAudioEvents = bindAudioEvents(audio);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', warmup.pump);
    document.addEventListener('visibilitychange', updateSleepCountdown);
    window.addEventListener('pageshow', updateSleepCountdown);

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', resumePlayback);
        navigator.mediaSession.setActionHandler('pause', pausePlayback);
        navigator.mediaSession.setActionHandler('nexttrack', () => next());
        navigator.mediaSession.setActionHandler('previoustrack', () => previous());
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') seek(details.seekTime);
        });
      } catch {
        // Older browsers may omit certain Media Session handlers.
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;

      // Ctrl+K / Cmd+K opens Command Palette from anywhere.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      const track = currentTrack();
      if (!track) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        previous();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seek(currentTime() + 5);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seek(currentTime() - 5);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume(volume() + 0.05);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume(volume() - 0.05);
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute();
      } else if (e.key.toLowerCase() === 's') {
        toggleShuffle();
      } else if (e.key.toLowerCase() === 'r') {
        cycleRepeat();
      } else if (e.key.toLowerCase() === 'l') {
        void musicData.toggleFavorite({
          track_id: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album,
          album_id: track.album_id,
          cover_art_id: track.cover_art_id,
          duration_sec: track.duration_sec,
        });
      } else if (e.key.toLowerCase() === 'q') {
        toggleNowPlaying();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    onCleanup(() => {
      connection?.removeEventListener?.('change', updateNetwork);
      mobile?.removeEventListener?.('change', updateNetwork);
      standalone?.removeEventListener?.('change', updateNetwork);
      window.clearInterval(decodedTicker);
      stopGapless();
      pausedBuffer = undefined;
      stopOverlap();
      releaseOfflineSource();
      window.removeEventListener('keydown', onKeyDown);
      setPlayRequested(false);
      clearRecovery();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearSleepTimer(false);
      warmup.clear();
      document.removeEventListener('visibilitychange', warmup.pump);
      document.removeEventListener('visibilitychange', updateSleepCountdown);
      window.removeEventListener('pageshow', updateSleepCountdown);
      clearAmbientTint();
      unbindAudioEvents?.();
      if (audio) releaseAudio(audio);
    });
  });

  return (
    <PlayerContext.Provider
      value={{
        queue,
        currentIndex,
        currentTrack,
        isPlaying,
        isBuffering,
        playRequested,
        playbackStatus,
        currentTime,
        bufferedTime,
        duration,
        volume,
        muted,
        shuffle,
        repeat,
        playbackRate,
        eqPreset,
        crossfadeSec,
        sleepTimerMode,
        sleepTimerRemainingSec,
        playbackError,
        nowPlayingOpen,
        rightSidebarTab,
        commandPaletteOpen,
        shortcutsOpen,
        setNowPlayingOpen,
        toggleNowPlaying,
        setRightSidebarTab,
        setCommandPaletteOpen,
        setShortcutsOpen,
        warmCollection: (ids) => untrack(() => !preloadUpcoming() || network().compact || dataSaver() ? () => {} : warmup.prepare(ids)),
        playTrack,
        playQueueAt,
        togglePlayPause,
        next,
        previous,
        seek,
        setVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeat,
        setPlaybackRate,
        setEqPreset,
        setCrossfadeSec,
        autoplay,
        remoteEnabled: remote.enabled,
        setRemoteEnabled: remote.setEnabled,
        remoteId: remote.id,
        remoteError: remote.error,
        cast,
        streamingPreference,
        streamingQuality,
        normalizeAudio,
        preloadUpcoming,
        saveListeningHistory,
        setPreloadUpcoming: (enabled) => {
          updatePreloadUpcoming(enabled);
          if (enabled) maybePreloadNext();
          else {
            warmup.clear();
            decodedNext = undefined;
          }
          saveState(true);
        },
        setSaveListeningHistory: (enabled) => {
          updateSaveListeningHistory(enabled);
          lastListeningPosition = undefined;
          listenedSeconds = 0;
          saveState(true);
        },
        setStreamingPreference: (preference) => {
          updateStreamingPreference(preference);
          saveState(true);
        },
        setNormalizeAudio: (enabled) => {
          updateNormalizeAudio(enabled);
          setNormalization(gapless?.buffer() || gaplessStartup ? undefined : audio, enabled);
          saveState(true);
        },
        setAutoplay: (enabled) => { updateAutoplay(enabled); saveState(true); },
        setSleepTimer,
        retryPlayback,
        clearPlaybackError,
        addToQueue,
        playNext,
        removeFromQueue,
        moveQueueItem,
        purgeTracks,
        clearQueue,
        dismissPlayer,
        restoreDismissed,
      }}
    >
      {props.children}
    </PlayerContext.Provider>
  );
}

export function usePlayer(): PlayerContextValue {
  const ctx = useOptionalPlayer();
  if (!ctx) {
    throw new Error('usePlayer must be used inside <PlayerProvider>.');
  }
  return ctx;
}

export function useOptionalPlayer(): PlayerContextValue | undefined {
  return useContext(PlayerContext);
}
