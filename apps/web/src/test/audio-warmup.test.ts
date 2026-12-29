import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudioWarmup, warmTrackCount } from '../features/player/audioWarmup';
import { playbackNetwork, shouldWarmNext, streamQuality } from '../features/player/playbackNetwork';
import { canDecodeGapless } from '../features/player/gaplessPlayback';

describe('collection audio warmup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('prepares about 30% of the collection with a maximum of ten', () => {
    expect([0, 1, 7, 10, 25, 100].map(warmTrackCount)).toEqual([0, 1, 2, 3, 8, 10]);
  });

  it('prepares tracks one at a time and hands the same element to playback', () => {
    const elements: HTMLAudioElement[] = [];
    vi.stubGlobal('Audio', function () {
      const element = document.createElement('audio');
      Object.defineProperty(element, 'readyState', { value: 1 });
      elements.push(element);
      return element;
    });
    let allowed = true;
    const warmup = createAudioWarmup(() => allowed, () => undefined);
    const release = warmup.prepare(['one', 'two', 'three']);
    try {
      expect(elements.map((element) => element.getAttribute('src'))).toEqual(['/api/v1/stream/one']);
      elements[0]!.dispatchEvent(new Event('suspend'));
      expect(elements.map((element) => element.getAttribute('src'))).toEqual([
        '/api/v1/stream/one', '/api/v1/stream/two',
      ]);
      allowed = false;
      const active = warmup.take('one');
      expect(active).toBe(elements[0]);
      elements[1]!.dispatchEvent(new Event('suspend'));
      expect(elements).toHaveLength(2);
      allowed = true;
      warmup.pump();
      expect(elements).toHaveLength(3);
      release();
      expect(active?.getAttribute('src')).toBe('/api/v1/stream/one');
      expect(elements.slice(1).every((element) => !element.hasAttribute('src'))).toBe(true);
    } finally {
      release();
    }
  });

  it('releases stalled media before attempting the next warmup', () => {
    vi.useFakeTimers();
    const elements: HTMLAudioElement[] = [];
    vi.stubGlobal('Audio', function () {
      const element = document.createElement('audio');
      elements.push(element);
      return element;
    });
    const warmup = createAudioWarmup(() => true, () => undefined);
    const release = warmup.prepare(['stalled', 'next']);
    try {
      vi.advanceTimersByTime(4000);
      expect(elements[0]).not.toHaveAttribute('src');
      expect(elements[1]).toHaveAttribute('src', '/api/v1/stream/next');
    } finally {
      release();
    }
  });

  it('keeps one compressed next track on constrained playback and reuses it without another load', () => {
    const elements: HTMLAudioElement[] = [];
    vi.stubGlobal('Audio', function () {
      const element = document.createElement('audio');
      Object.defineProperty(element, 'readyState', { value: 3 });
      elements.push(element);
      return element;
    });
    const warmup = createAudioWarmup(() => true, () => 'current');
    try {
      warmup.prepare(['browse-one', 'browse-two']);
      warmup.setNext('next', 'saver', true);
      const first = elements.at(-1)!;
      first.dispatchEvent(new Event('canplay'));
      expect(first.getAttribute('src')).toBe('/api/v1/stream/next?quality=saver');
      expect(elements.filter((element) => element.hasAttribute('src'))).toEqual([first]);
      warmup.setNext('replacement', 'saver', true);
      const replacement = elements.at(-1)!;
      expect(first.hasAttribute('src')).toBe(false);
      expect(warmup.take('replacement', 'saver')).toBe(replacement);
      expect(replacement.getAttribute('src')).toBe('/api/v1/stream/replacement?quality=saver');
    } finally {
      warmup.clear();
    }
  });
});

describe('mobile playback policy', () => {
  it('uses data saver on cellular, slow Wi-Fi and mobile PWA with unknown connection type', () => {
    expect(streamQuality('auto', playbackNetwork({ type: 'cellular', effectiveType: '4g' }, true, true).metered)).toBe('saver');
    expect(streamQuality('auto', playbackNetwork({ type: 'wifi', effectiveType: '3g' }, true, true).metered)).toBe('saver');
    expect(streamQuality('auto', playbackNetwork(undefined, true, true).metered)).toBe('saver');
    expect(streamQuality('auto', playbackNetwork({ type: 'wifi', effectiveType: '4g' }, true, true).metered)).toBe('original');
    expect(streamQuality('original', true)).toBe('original');
  });

  it('prefetches earlier only with playback buffered and applies a smaller decoded-memory limit', () => {
    expect(shouldWarmNext(45, 12, true)).toBe(true);
    expect(shouldWarmNext(45, 4, true)).toBe(false);
    expect(shouldWarmNext(45, 45, false)).toBe(false);
    expect(canDecodeGapless(180, 48_000, true)).toBe(false);
    expect(canDecodeGapless(180, 48_000)).toBe(true);
  });
});
