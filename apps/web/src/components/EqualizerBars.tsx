export interface EqualizerBarsProps {
  playing: boolean;
  class?: string | undefined;
}

/**
 * Compact 3-bar compositor-only equalizer indicator (scaleY transform).
 * Freezes cleanly under prefers-reduced-motion: reduce.
 */
export function EqualizerBars(props: EqualizerBarsProps) {
  return (
    <span
      aria-hidden="true"
      class={`eq-bars ${props.playing ? 'is-playing' : ''} ${props.class ?? ''}`}
    >
      <span class="eq-bar" />
      <span class="eq-bar" />
      <span class="eq-bar" />
    </span>
  );
}
