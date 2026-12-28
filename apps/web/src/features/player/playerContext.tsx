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
import { useAuth } from '../auth/authContext';
import { coverArtUrl, streamTrackUrl } from '../library/libraryApi';
import { recordPlay } from '../playlists/playlistsApi';
import type { PlayableTrack, RepeatMode } from './playerTypes';

export interface PlayerContextValue {
  queue: Accessor<PlayableTrack[]>;
  currentIndex: Accessor<number>;
  currentTrack: Accessor<PlayableTrack | null>;
  isPlaying: Accessor<boolean>;
  isBuffering: Accessor<boolean>;
  currentTime: Accessor<number>;
  duration: Accessor<number>;
  volume: Accessor<number>;
  muted: Accessor<boolean>;
  shuffle: Accessor<boolean>;
  repeat: Accessor<RepeatMode>;
  playbackError: Accessor<string | null>;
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
  addToQueue: (track: PlayableTrack) => void;
  playNext: (track: PlayableTrack) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;
}

const PlayerContext = createContext<PlayerContextValue>();

export function PlayerProvider(props: { children: JSX.Element }) {
  const auth = useAuth();
  const [queue, setQueue] = createSignal<PlayableTrack[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(-1);
  const [isPlaying, setIsPlaying] = createSignal(false);
  const [isBuffering, setIsBuffering] = createSignal(false);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [duration, setDuration] = createSignal(0);
  const [volume, setVolumeSignal] = createSignal(0.85);
  const [muted, setMuted] = createSignal(false);
  const [shuffle, setShuffle] = createSignal(false);
  const [repeat, setRepeat] = createSignal<RepeatMode>('off');
  const [playbackError, setPlaybackError] = createSignal<string | null>(null);

  let audio: HTMLAudioElement | undefined;
  let lastRecordedTrackKey = '';

  const currentTrack = (): PlayableTrack | null => {
    const q = queue();
    const idx = currentIndex();
    if (idx < 0 || idx >= q.length) return null;
    return q[idx] ?? null;
  };

  const resetPlayer = () => {
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setQueue([]);
    setCurrentIndex(-1);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setPlaybackError(null);
    lastRecordedTrackKey = '';
  };

  // Always stop audio and clear private queue on sign-out (shared-device hygiene).
  createEffect(() => {
    if (auth.status() === 'unauthenticated') {
      resetPlayer();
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

  const startTrack = (track: PlayableTrack) => {
    setPlaybackError(null);
    setCurrentTime(0);
    setDuration(track.duration_sec || 0);
    updateMediaSession(track);

    if (!audio) return;
    audio.src = streamTrackUrl(track.id);
    audio.volume = muted() ? 0 : volume();
    setIsBuffering(true);
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        setIsBuffering(false);
        setIsPlaying(false);
        if (err instanceof Error && err.name === 'NotAllowedError') {
          setPlaybackError('Playback blocked by browser. Press Play to continue.');
        } else if (err instanceof Error && err.name !== 'AbortError') {
          setPlaybackError('Unable to play this track right now.');
        }
      });
    }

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
        // Non-fatal: history tracking must never interrupt audio playback.
      });
    }
  };

  const playTrack = (track: PlayableTrack, newQueue?: PlayableTrack[]) => {
    if (newQueue && newQueue.length > 0) {
      const idx = newQueue.findIndex((t) => t.id === track.id);
      setQueue([...newQueue]);
      const targetIdx = idx >= 0 ? idx : 0;
      setCurrentIndex(targetIdx);
      startTrack(newQueue[targetIdx] ?? track);
      return;
    }
    const existingIdx = queue().findIndex((t) => t.id === track.id);
    if (existingIdx >= 0) {
      setCurrentIndex(existingIdx);
      startTrack(track);
      return;
    }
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
        startTrack(track);
        return;
      }
      setPlaybackError(null);
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setPlaybackError('Unable to resume playback.');
        });
      }
    } else {
      audio.pause();
    }
  };

  const next = () => {
    const q = queue();
    if (q.length === 0) return;
    const idx = currentIndex();
    if (repeat() === 'one') {
      playQueueAt(idx >= 0 ? idx : 0);
      return;
    }
    if (shuffle() && q.length > 1) {
      let randIdx = Math.floor(Math.random() * q.length);
      if (randIdx === idx) randIdx = (idx + 1) % q.length;
      playQueueAt(randIdx);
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
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const setVolume = (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeSignal(clamped);
    if (clamped > 0 && muted()) setMuted(false);
    if (audio) audio.volume = clamped;
  };

  const toggleMute = () => {
    const nextMuted = !muted();
    setMuted(nextMuted);
    if (audio) audio.volume = nextMuted ? 0 : volume();
  };

  const toggleShuffle = () => setShuffle((prev) => !prev);

  const cycleRepeat = () => {
    setRepeat((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  };

  const addToQueue = (track: PlayableTrack) => {
    const q = queue();
    if (q.length === 0) {
      playTrack(track);
      return;
    }
    setQueue([...q, track]);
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
  };

  const removeFromQueue = (index: number) => {
    const q = queue();
    if (index < 0 || index >= q.length) return;
    const copy = q.filter((_, i) => i !== index);
    const cur = currentIndex();
    if (copy.length === 0) {
      resetPlayer();
      return;
    }
    setQueue(copy);
    if (index < cur) {
      setCurrentIndex(cur - 1);
    } else if (index === cur) {
      const nextIdx = Math.min(cur, copy.length - 1);
      setCurrentIndex(nextIdx);
      const target = copy[nextIdx];
      if (target && isPlaying()) startTrack(target);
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
  };

  const clearQueue = () => resetPlayer();

  onMount(() => {
    audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volume();

    const onPlay = () => {
      setIsPlaying(true);
      setIsBuffering(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsBuffering(true);
    const onCanPlay = () => setIsBuffering(false);
    const onTimeUpdate = () => {
      if (audio) setCurrentTime(audio.currentTime);
    };
    const onLoadedMeta = () => {
      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onEnded = () => next();
    const onError = () => {
      setIsBuffering(false);
      setIsPlaying(false);
      setPlaybackError('Audio stream failed to load. Check connection or try again.');
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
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
      if (!currentTrack()) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        seek(currentTime() + 10);
      } else if (e.key === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        seek(currentTime() - 10);
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown);
      if (audio) {
        audio.removeEventListener('play', onPlay);
        audio.removeEventListener('pause', onPause);
        audio.removeEventListener('waiting', onWaiting);
        audio.removeEventListener('canplay', onCanPlay);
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
        duration,
        volume,
        muted,
        shuffle,
        repeat,
        playbackError,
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
        addToQueue,
        playNext,
        removeFromQueue,
        moveQueueItem,
        clearQueue,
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
