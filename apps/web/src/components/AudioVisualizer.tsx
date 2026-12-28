import { For, createEffect, createSignal, onCleanup } from 'solid-js';
import { sampleFrequencyBins } from '../lib/audioEq';

export interface AudioVisualizerProps {
  playing: boolean;
  bars?: number | undefined;
  class?: string | undefined;
}

/**
 * Compact compositor-only spectrum bar visualizer (`scaleY`).
 * Reads live Web Audio FFT bins when active; otherwise renders gentle CSS wave bars.
 * Strictly obeys prefers-reduced-motion (A1).
 */
export function AudioVisualizer(props: AudioVisualizerProps) {
  const count = () => props.bars ?? 16;
  const [liveMode, setLiveMode] = createSignal(false);
  const [levels, setLevels] = createSignal<number[]>([]);

  createEffect(() => {
    const barCount = count();
    const isPlaying = props.playing;
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!isPlaying || reduced) {
      setLiveMode(false);
      return;
    }

    const buf = new Float32Array(barCount);
    let rafId = 0;
    const tick = () => {
      if (sampleFrequencyBins(buf)) {
        setLiveMode(true);
        setLevels(Array.from(buf));
      } else {
        setLiveMode(false);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    onCleanup(() => window.cancelAnimationFrame(rafId));
  });

  const barIndexes = () => Array.from({ length: count() }, (_, i) => i);

  return (
    <div
      aria-hidden="true"
      class={`viz-bars flex h-6 items-end justify-center gap-[3px] text-[var(--color-accent)] ${
        props.playing && !liveMode() ? 'is-playing' : ''
      } ${props.class ?? ''}`}
    >
      <For each={barIndexes()}>
        {(idx) => (
          <span
            class="viz-bar"
            style={
              liveMode()
                ? { transform: `scaleY(${(levels()[idx] ?? 0.18).toFixed(3)})` }
                : { 'animation-delay': `${-((idx * 97) % 720)}ms` }
            }
          />
        )}
      </For>
    </div>
  );
}
