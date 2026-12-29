import { createRoot, createSignal } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import { createExitPresence, exitMotionMs } from '../lib/motion';

afterEach(() => vi.useRealTimers());

it('retains closing content, then removes it after the exit', () => {
  vi.useFakeTimers();
  const mounted = createRoot((dispose) => {
    const [item, update] = createSignal<string | null>('first');
    return { dispose, update, presence: createExitPresence(item) };
  });

  try {
    expect(mounted.presence.value()).toBe('first');
    mounted.update(null);
    expect(mounted.presence.leaving()).toBe(true);
    expect(mounted.presence.value()).toBe('first');
    vi.advanceTimersByTime(exitMotionMs);
    expect(mounted.presence.value()).toBeNull();
  } finally {
    mounted.dispose();
  }
});

it('cancels the previous exit when content reopens and clears pending timers on cleanup', () => {
  vi.useFakeTimers();
  const mounted = createRoot((dispose) => {
    const [item, update] = createSignal<string | null>('first');
    return { dispose, update, presence: createExitPresence(item) };
  });

  try {
    mounted.update(null);
    vi.advanceTimersByTime(exitMotionMs / 2);
    mounted.update('second');
    vi.advanceTimersByTime(exitMotionMs);
    expect(mounted.presence.value()).toBe('second');
    expect(mounted.presence.leaving()).toBe(false);

    mounted.update(null);
    expect(vi.getTimerCount()).toBe(1);
  } finally {
    mounted.dispose();
  }
  expect(vi.getTimerCount()).toBe(0);
});
