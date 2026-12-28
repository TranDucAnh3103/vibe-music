import {
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { useToast } from '../../components/ToastContext';
import { applyAmbientTintFromUrl, clearAmbientTint } from '../../lib/ambientTint';
import { applyEqPreset, resumeEqContext, type EqPreset } from '../../lib/audioEq';
import { useAuth } from '../auth/authContext';
import { coverArtUrl, streamTrackUrl } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';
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
  currentTime: Accessor<number>;
  bufferedTime: Accessor<number>;
  duration: Accessor<number>;
  volume: Accessor<number>;
  muted: Accessor<boolean>;
  shuffle: Accessor<boolean>;
  repeat: Accessor<RepeatMode>;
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
  playTrack: (track: PlayableTrack, newQueue?: PlayableTrack[]) => void;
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
  clearQueue: () => void;
  dismissPlayer: () => void;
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
}

const STORAGE_PREFIX = 'vibe-player-state:';
const MAX_RETRY_ATTEMPTS = 2;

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

  const [queue, setQueue] = createSignal<PlayableTrack[]>([]);
  const [originalQueue, setOriginalQueue] = createSignal<PlayableTrack[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(-1);
  const [isPlaying, setIsPlaying] = createSignal(false);
  const [isBuffering, setIsBuffering] = createSignal(false);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [bufferedTime, setBufferedTime] = createSignal(0);
  const [duration, setDuration] = createSignal(0);
  const [volume, setVolumeSignal] = createSignal(0.85);
  const [muted, setMuted] = createSignal(false);
  const [shuffle, setShuffle] = createSignal(false);
  const [repeat, setRepeat] = createSignal<RepeatMode>('off');
  const [playbackRate, setPlaybackRateSignal] = createSignal(1);
  const [eqPreset, setEqPresetSignal] = createSignal<EqPreset>('flat');
  const [crossfadeSec, setCrossfadeSecSignal] = createSignal<CrossfadeSeconds>(0);
  const [sleepTimerMode, setSleepTimerMode] = createSignal<SleepTimerMode>('off');
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = createSignal<number | null>(null);
  const [playbackError, setPlaybackError] = createSignal<string | null>(null);

  const [nowPlayingOpen, setNowPlayingOpen] = createSignal(true);
  const [rightSidebarTab, setRightSidebarTab] = createSignal<RightSidebarTab>('now');
  const [commandPaletteOpen, setCommandPaletteOpen] = createSignal(false);
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);

  let audio: HTMLAudioElement | undefined;
  let preloadAudio: HTMLAudioElement | undefined;
  let preloadedTrackId = '';
  let playSeq = 0;
  let retryCount = 0;
  let retryTimer: number | undefined;
  let fadeInTimer: number | undefined;
  let sleepInterval: number | undefined;
  let sleepPreFadeVolume = 0.85;
  let lastSavedAt = 0;
  let lastRecordedTrackKey = '';
  let restoredForUserId = '';
  let dismissedSnapshot: {
    queue: PlayableTrack[];
    originalQueue: PlayableTrack[];
    currentIndex: number;
    currentTime: number;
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

  const nextUpTrack = (): PlayableTrack | null => {
    const q = queue();
    const idx = currentIndex();
    if (q.length === 0 || idx < 0) return null;
    if (idx + 1 < q.length) return q[idx + 1] ?? null;
    if (repeat() === 'all' && q.length > 1) return q[0] ?? null;
    return null;
  };

  const clearRetryTimer = () => {
    if (retryTimer !== undefined) {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  };

  const clearPreloader = () => {
    if (preloadAudio) {
      preloadAudio.removeAttribute('src');
      try {
        preloadAudio.load();
      } catch {
        // Ignore jsdom quirks.
      }
    }
    preloadedTrackId = '';
  };

  const maybePreloadNext = () => {
    const nxt = nextUpTrack();
    if (!nxt || !preloadAudio || auth.status() !== 'authenticated') return;
    if (preloadedTrackId === nxt.id) return;
    preloadedTrackId = nxt.id;
    preloadAudio.src = streamTrackUrl(nxt.id);
    try {
      preloadAudio.load();
    } catch {
      // Non-fatal preloading failure.
    }
  };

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
    if (restoreVol && audio) {
      audio.volume = muted() ? 0 : sleepPreFadeVolume;
    }
    setSleepTimerMode('off');
    setSleepTimerRemainingSec(null);
  };

  const resetPlayer = (clearStorage = false) => {
    playSeq++;
    clearRetryTimer();
    clearPreloader();
    clearSleepTimer(false);
    clearAmbientTint();
    if (clearStorage) {
      const key = storageKey();
      if (key && typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(key);
        } catch {
          // Ignore storage restrictions.
        }
      }
    }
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
    lastRecordedTrackKey = '';
  };

  // Restore persisted player state per authenticated user (never auto-plays).
  createEffect(() => {
    const status = auth.status();
    const user = auth.user();
    if (status === 'unauthenticated') {
      restoredForUserId = '';
      dismissedSnapshot = null;
      resetPlayer(false);
      return;
    }
    if (status === 'authenticated' && user && restoredForUserId !== user.id) {
      restoredForUserId = user.id;
      if (typeof localStorage === 'undefined') return;
      try {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${user.id}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;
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

  const startTrack = (track: PlayableTrack, resumeAtSec = 0, isRetry = false) => {
    const seq = ++playSeq;
    clearRetryTimer();
    if (!isRetry) {
      retryCount = 0;
      setCurrentTime(resumeAtSec);
      setBufferedTime(0);
    }
    setPlaybackError(null);
    setDuration(track.duration_sec || 0);
    updateMediaSession(track);
    applyAmbientTintFromUrl(coverArtUrl(track.cover_art_id, 128));
    clearPreloader();

    if (!audio) return;
    audio.src = streamTrackUrl(track.id);
    if (fadeInTimer !== undefined) {
      window.clearInterval(fadeInTimer);
      fadeInTimer = undefined;
    }
    const targetVol = muted() ? 0 : volume();
    const fadeSec = crossfadeSec();
    if (!isRetry && fadeSec > 0 && targetVol > 0 && resumeAtSec === 0) {
      audio.volume = 0.05 * targetVol;
      let step = 0;
      const steps = 12;
      fadeInTimer = window.setInterval(() => {
        step += 1;
        if (!audio || seq !== playSeq) {
          if (fadeInTimer !== undefined) window.clearInterval(fadeInTimer);
          fadeInTimer = undefined;
          return;
        }
        audio.volume = Math.min(targetVol, targetVol * (step / steps));
        if (step >= steps) {
          if (fadeInTimer !== undefined) window.clearInterval(fadeInTimer);
          fadeInTimer = undefined;
        }
      }, Math.max(40, Math.round((fadeSec * 450) / steps)));
    } else {
      audio.volume = targetVol;
    }
    audio.playbackRate = playbackRate();
    applyEqPreset(audio, eqPreset());
    resumeEqContext();

    if (resumeAtSec > 0) {
      const seekOnReady = () => {
        if (seq !== playSeq || !audio) return;
        try {
          audio.currentTime = resumeAtSec;
        } catch {
          // Ignore seek before metadata ready.
        }
      };
      audio.addEventListener('loadedmetadata', seekOnReady, { once: true });
    }

    setIsBuffering(true);
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        if (seq !== playSeq) return;
        setIsBuffering(false);
        setIsPlaying(false);
        if (err instanceof Error && err.name === 'NotAllowedError') {
          setPlaybackError('Playback blocked by browser. Press Play to continue.');
        } else if (err instanceof Error && err.name !== 'AbortError') {
          setPlaybackError('Unable to play this track right now.');
        }
      });
    }

    saveState(true);

    if (!isRetry) {
      const csrf = auth.csrfToken();
      const recordKey = `${track.id}-${Date.now()}`;
      if (csrf && lastRecordedTrackKey !== recordKey) {
        lastRecordedTrackKey = recordKey;
        void recordPlay(
          {
            track_id: track.id,
            title: track.title,
            artist: track.artist,
            album: track.album,
            album_id: track.album_id,
            cover_art_id: track.cover_art_id,
            duration_sec: track.duration_sec,
          },
          csrf,
        ).catch(() => {
          // Non-fatal history tracking failure.
        });
      }
    }
  };

  const playTrack = (track: PlayableTrack, newQueue?: PlayableTrack[]) => {
    if (newQueue && newQueue.length > 0) {
      const orig = [...newQueue];
      setOriginalQueue(orig);
      if (shuffle() && orig.length > 1) {
        const rest = orig.filter((t) => t.id !== track.id);
        const shuffled = [track, ...fisherYatesShuffle(rest)];
        setQueue(shuffled);
        setCurrentIndex(0);
        startTrack(track);
        return;
      }
      const idx = orig.findIndex((t) => t.id === track.id);
      setQueue(orig);
      const targetIdx = idx >= 0 ? idx : 0;
      setCurrentIndex(targetIdx);
      startTrack(orig[targetIdx] ?? track);
      return;
    }
    const existingIdx = queue().findIndex((t) => t.id === track.id);
    if (existingIdx >= 0) {
      setCurrentIndex(existingIdx);
      startTrack(track);
      return;
    }
    setOriginalQueue([track]);
    setQueue([track]);
    setCurrentIndex(0);
    startTrack(track);
  };

  const playQueueAt = (index: number) => {
    const q = queue();
    const target = q[index];
    if (!target) return;
    setCurrentIndex(index);
    startTrack(target);
  };

  const togglePlayPause = () => {
    const track = currentTrack();
    if (!track || !audio) return;
    if (audio.paused) {
      if (!audio.src) {
        startTrack(track, currentTime());
        return;
      }
      setPlaybackError(null);
      resumeEqContext();
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setPlaybackError('Unable to resume playback.');
        });
      }
    } else {
      audio.pause();
      saveState(true);
    }
  };

  const retryPlayback = () => {
    const track = currentTrack();
    if (!track) return;
    startTrack(track, currentTime(), false);
  };

  const clearPlaybackError = () => setPlaybackError(null);

  const next = () => {
    const q = queue();
    if (q.length === 0) return;
    if (sleepTimerMode() === 'track') {
      clearSleepTimer(true);
      if (audio) audio.pause();
      setIsPlaying(false);
      toast.showToast('Sleep timer paused after track');
      return;
    }
    const idx = currentIndex();
    if (repeat() === 'one') {
      playQueueAt(idx >= 0 ? idx : 0);
      return;
    }
    if (idx + 1 < q.length) {
      playQueueAt(idx + 1);
      return;
    }
    if (repeat() === 'all') {
      playQueueAt(0);
      return;
    }
    setIsPlaying(false);
    setCurrentTime(0);
    saveState(true);
  };

  const previous = () => {
    const q = queue();
    if (q.length === 0) return;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const idx = currentIndex();
    if (idx > 0) {
      playQueueAt(idx - 1);
    } else if (repeat() === 'all') {
      playQueueAt(q.length - 1);
    } else if (audio) {
      audio.currentTime = 0;
      setCurrentTime(0);
    }
  };

  const seek = (seconds: number) => {
    if (!audio) return;
    const clamped = Math.max(0, Math.min(seconds, duration() || seconds));
    if (audio.src) {
      try {
        audio.currentTime = clamped;
      } catch {
        // Ignore seek on unloaded element.
      }
    }
    setCurrentTime(clamped);
    saveState(true);
  };

  const setVolume = (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeSignal(clamped);
    sleepPreFadeVolume = clamped;
    if (clamped > 0 && muted()) setMuted(false);
    if (audio) audio.volume = clamped;
    saveState(true);
  };

  const toggleMute = () => {
    const nextMuted = !muted();
    setMuted(nextMuted);
    if (audio) audio.volume = nextMuted ? 0 : volume();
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
    toast.showToast(nextOn ? 'Shuffle on' : 'Shuffle off');
    saveState(true);
  };

  const cycleRepeat = () => {
    const nextMode: RepeatMode = repeat() === 'off' ? 'all' : repeat() === 'all' ? 'one' : 'off';
    setRepeat(nextMode);
    toast.showToast(
      nextMode === 'off'
        ? 'Repeat off'
        : nextMode === 'all'
          ? 'Repeat queue'
          : 'Repeat current track',
    );
    saveState(true);
  };

  const setPlaybackRate = (rate: number) => {
    const clamped = Math.max(0.5, Math.min(2, rate));
    setPlaybackRateSignal(clamped);
    if (audio) audio.playbackRate = clamped;
    saveState(true);
  };

  const setEqPreset = (preset: EqPreset) => {
    setEqPresetSignal(preset);
    applyEqPreset(audio, preset);
    saveState(true);
  };

  const setCrossfadeSec = (sec: CrossfadeSeconds) => {
    setCrossfadeSecSignal(sec);
    saveState(true);
    toast.showToast(sec === 0 ? 'Crossfade off' : `Crossfade set to ${sec}s`);
  };

  const setSleepTimer = (mode: SleepTimerMode) => {
    clearSleepTimer(true);
    setSleepTimerMode(mode);
    if (mode === 'off') {
      toast.showToast('Sleep timer turned off');
      return;
    }
    if (mode === 'track') {
      toast.showToast('Sleep timer set: end of track');
      return;
    }
    sleepPreFadeVolume = volume();
    let remaining = Math.max(1, Math.round(mode * 60));
    setSleepTimerRemainingSec(remaining);
    toast.showToast(`Sleep timer set for ${mode} min`);

    sleepInterval = window.setInterval(() => {
      remaining -= 1;
      setSleepTimerRemainingSec(Math.max(0, remaining));
      if (remaining > 0 && remaining <= 5 && audio && !muted()) {
        audio.volume = sleepPreFadeVolume * (remaining / 5);
      }
      if (remaining <= 0) {
        clearSleepTimer(true);
        if (audio) audio.pause();
        setIsPlaying(false);
        toast.showToast('Sleep timer paused playback');
      }
    }, 1000);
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
    const removed = q[index];
    const copy = q.filter((_, i) => i !== index);
    const cur = currentIndex();
    if (copy.length === 0) {
      resetPlayer(true);
      return;
    }
    setQueue(copy);
    if (removed) {
      setOriginalQueue((prev) => prev.filter((t) => t.id !== removed.id || prev.indexOf(t) !== index));
    }
    if (index < cur) {
      setCurrentIndex(cur - 1);
    } else if (index === cur) {
      const nextIdx = Math.min(cur, copy.length - 1);
      setCurrentIndex(nextIdx);
      const target = copy[nextIdx];
      if (target && isPlaying()) startTrack(target);
    }
    clearPreloader();
    saveState(true);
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
    toast.showToast('Queue cleared');
  };

  const dismissPlayer = () => {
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
      onAction: () => restoreDismissed(),
      durationMs: 6500,
    });
  };

  const restoreDismissed = () => {
    if (!dismissedSnapshot) return;
    const snap = dismissedSnapshot;
    dismissedSnapshot = null;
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

  const toggleNowPlaying = () => setNowPlayingOpen((prev) => !prev);

  onMount(() => {
    audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volume();

    preloadAudio = new Audio();
    preloadAudio.preload = 'auto';
    preloadAudio.muted = true;

    const updateBuffered = () => {
      if (!audio || audio.buffered.length === 0) return;
      try {
        const end = audio.buffered.end(audio.buffered.length - 1);
        if (Number.isFinite(end)) setBufferedTime(end);
      } catch {
        // Ignore empty range error.
      }
    };

    const onPlay = () => {
      setIsPlaying(true);
      setIsBuffering(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsBuffering(true);
    const onCanPlay = () => {
      setIsBuffering(false);
      updateBuffered();
    };
    const onCanPlayThrough = () => {
      setIsBuffering(false);
      updateBuffered();
      maybePreloadNext();
    };
    const onProgress = () => updateBuffered();
    const onTimeUpdate = () => {
      if (!audio) return;
      setCurrentTime(audio.currentTime);
      updateBuffered();
      saveState(false);
      const rem = (duration() || 0) - audio.currentTime;
      if (rem > 0 && rem <= 15) {
        maybePreloadNext();
      }
      // Gentle crossfade volume ramp-down over final crossfadeSec seconds when another track follows
      const fadeSec = crossfadeSec();
      if (
        fadeSec > 0 &&
        sleepTimerMode() === 'off' &&
        !muted() &&
        nextUpTrack() &&
        duration() > fadeSec + 4 &&
        rem > 0 &&
        rem <= fadeSec
      ) {
        audio.volume = Math.max(0.05 * volume(), volume() * (rem / fadeSec));
      }
    };
    const onLoadedMeta = () => {
      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onEnded = () => next();
    const onError = () => {
      const seq = playSeq;
      const track = currentTrack();
      if (!audio || !audio.getAttribute('src') || !track) return;
      if (retryCount < MAX_RETRY_ATTEMPTS) {
        retryCount += 1;
        const delayMs = retryCount === 1 ? 800 : 2000;
        const resumeAt = currentTime();
        setIsBuffering(true);
        clearRetryTimer();
        retryTimer = window.setTimeout(() => {
          if (seq !== playSeq || !currentTrack()) return;
          startTrack(track, resumeAt, true);
        }, delayMs);
        return;
      }
      setIsBuffering(false);
      setIsPlaying(false);
      setPlaybackError('Audio stream failed to load. Check connection and retry.');
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('canplaythrough', onCanPlayThrough);
    audio.addEventListener('progress', onProgress);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMeta);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
        navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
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
      window.removeEventListener('keydown', onKeyDown);
      clearRetryTimer();
      if (fadeInTimer !== undefined) window.clearInterval(fadeInTimer);
      clearSleepTimer(false);
      clearPreloader();
      clearAmbientTint();
      if (audio) {
        audio.removeEventListener('play', onPlay);
        audio.removeEventListener('pause', onPause);
        audio.removeEventListener('waiting', onWaiting);
        audio.removeEventListener('canplay', onCanPlay);
        audio.removeEventListener('canplaythrough', onCanPlayThrough);
        audio.removeEventListener('progress', onProgress);
        audio.removeEventListener('timeupdate', onTimeUpdate);
        audio.removeEventListener('loadedmetadata', onLoadedMeta);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
        audio.pause();
        audio.removeAttribute('src');
      }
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
        setSleepTimer,
        retryPlayback,
        clearPlaybackError,
        addToQueue,
        playNext,
        removeFromQueue,
        moveQueueItem,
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
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error('usePlayer must be used inside <PlayerProvider>.');
  }
  return ctx;
}
