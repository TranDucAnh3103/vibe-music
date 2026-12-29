import { streamTrackUrl } from '../library/libraryApi';
import type { StreamQuality } from './playbackNetwork';

const MAX_WARM_TRACKS = 10;
const STARTUP_TIMEOUT_MS = 4000;
const RETAIN_MS = 30_000;

export function warmTrackCount(total: number): number {
  return total > 0 ? Math.min(MAX_WARM_TRACKS, Math.max(1, Math.round(total * 0.3))) : 0;
}

export function releaseAudio(audio: HTMLAudioElement): void {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

/** Retain only temporary native buffers so playback can take over the same element. */
export function createAudioWarmup(canWarm: () => boolean, activeId: () => string | undefined) {
  const prepared = new Map<string, HTMLAudioElement>();
  let collection = new Set<string>();
  let candidates: string[] = [];
  let nextId: string | undefined;
  let nextQuality: StreamQuality = 'original';
  let nextConstrained = false;
  let nextExpires: number | undefined;
  let pending: { id: string; finish: (keep: boolean) => void } | undefined;
  let expires: number | undefined;

  const discard = (id: string) => {
    if (pending?.id === id) pending.finish(false);
    const element = prepared.get(id);
    if (element) releaseAudio(element);
    prepared.delete(id);
  };

  const clearNext = () => {
    if (nextId && (!collection.has(nextId) || nextConstrained)) discard(nextId);
    nextId = undefined;
    window.clearTimeout(nextExpires);
    nextExpires = undefined;
  };

  const clear = () => {
    collection.clear();
    candidates = [];
    clearNext();
    window.clearTimeout(expires);
    expires = undefined;
    for (const id of prepared.keys()) discard(id);
  };

  const pump = () => {
    if (pending || !canWarm()) return;
    if (nextId && nextId !== activeId() && !prepared.has(nextId)) {
      if (prepared.size >= MAX_WARM_TRACKS) {
        const evict = prepared.keys().next().value;
        if (evict) discard(evict);
      }
      start(nextId);
      return;
    }
    while (candidates.length) {
      const id = candidates.shift()!;
      if (id !== activeId() && !prepared.has(id)) {
        start(id);
        return;
      }
    }
  };

  const start = (id: string) => {
    const element = new Audio();
    const upcoming = id === nextId;
    const constrained = upcoming && nextConstrained;
    element.preload = upcoming ? 'auto' : 'metadata';
    prepared.set(id, element);
    let suspended = false;
    const finish = (keep: boolean) => {
      window.clearTimeout(timeout);
      element.removeEventListener('suspend', onSuspend);
      element.removeEventListener('loadedmetadata', onMetadata);
      element.removeEventListener('canplay', onCanPlay);
      element.removeEventListener('error', onError);
      pending = undefined;
      if (!keep) {
        prepared.delete(id);
        releaseAudio(element);
      }
    };
    const complete = (keep: boolean) => {
      finish(keep);
      // A failed next-track warmup can fall back to normal streaming at the boundary.
      if (keep || !upcoming) pump();
    };
    const onMetadata = () => {
      if (suspended) complete(true);
    };
    const onSuspend = () => {
      suspended = true;
      if (element.readyState >= 1) complete(true);
    };
    const onError = () => complete(false);
    const onCanPlay = () => { if (upcoming) complete(true); };
    const timeout = window.setTimeout(() => complete(constrained && element.readyState >= 1),
      constrained ? 18_000 : STARTUP_TIMEOUT_MS);

    // Wait for the browser to suspend transfer before preparing another track.
    element.addEventListener('suspend', onSuspend);
    element.addEventListener('loadedmetadata', onMetadata);
    element.addEventListener('canplay', onCanPlay);
    element.addEventListener('error', onError);
    pending = { id, finish };
    element.src = streamTrackUrl(id, upcoming ? nextQuality : 'original');
    element.load();
  };

  return {
    clear,
    pump,
    prepare(ids: readonly string[]) {
      clear();
      candidates = [...new Set(ids)].slice(0, MAX_WARM_TRACKS);
      collection = new Set(candidates);
      expires = window.setTimeout(clear, RETAIN_MS);
      pump();
      const timer = expires;
      return () => {
        if (expires === timer) clear();
      };
    },
    setNext(id?: string, quality: StreamQuality = 'original', constrained = false) {
      if (nextId === id && nextQuality === quality && nextConstrained === constrained) return;
      clearNext();
      if (constrained) clear();
      nextId = id;
      nextQuality = quality;
      nextConstrained = constrained;
      const element = id ? prepared.get(id) : undefined;
      if (id && element) {
        if (element.getAttribute('src') === streamTrackUrl(id, quality)) element.preload = 'auto';
        else discard(id);
      }
      if (id) nextExpires = window.setTimeout(clearNext, constrained ? 75_000 : RETAIN_MS);
      pump();
    },
    take(id: string, quality: StreamQuality = 'original') {
      const element = prepared.get(id);
      if (element && element.getAttribute('src') !== streamTrackUrl(id, quality)) {
        discard(id);
        return undefined;
      }
      if (pending?.id === id) pending.finish(true);
      prepared.delete(id);
      if (nextId === id) clearNext();
      return element;
    },
  };
}
