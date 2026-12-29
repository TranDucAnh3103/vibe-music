import { createEffect, createSignal, onCleanup, untrack, type Accessor } from 'solid-js';

// Allow one frame for the 160 ms CSS transition to start before removing the element.
export const exitMotionMs = 180;

export function createExitPresence<T>(source: Accessor<T | null | undefined | false>) {
  const [value, setValue] = createSignal<T | null>(null);

  createEffect(() => {
    const current = source();
    if (current != null && current !== false) {
      setValue(() => current);
    } else if (untrack(value) !== null) {
      const timer = window.setTimeout(() => setValue(null), exitMotionMs);
      onCleanup(() => window.clearTimeout(timer));
    }
  });

  const leaving = () => {
    const current = source();
    return current == null || current === false;
  };

  return { value, leaving };
}
