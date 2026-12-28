import { createUniqueId } from 'solid-js';

export interface BrandMarkProps {
  class?: string;
  withWordmark?: boolean;
}

const WAVE_PATH =
  'M10 34 C13 34 14 25 16.5 25 C19 25 20.5 40 23 40 C25.5 40 28 19 30.5 19 C33 19 35.5 39 38.5 39 C41 39 43.5 30.5 47.5 21.5 C49.5 17 55 19.5 52.5 24.5 L42 43';
const PLAY_PATH =
  'M21.5 15.5 C21.5 12.6 24.7 10.9 27.2 12.4 L51.8 27.9 C54.1 29.3 54.1 32.7 51.8 34.1 L27.2 49.6 C24.7 51.1 21.5 49.4 21.5 46.5 Z';

/**
 * Reconstructed Vibe Music geometric mark (centered 64x64 viewBox, zero blur filter,
 * unique per-instance gradient/mask IDs). Preserves the woven Play Triangle + pulse motif.
 */
export function BrandMark(props: BrandMarkProps) {
  const uid = createUniqueId();
  const playId = `vm-play-${uid}`;
  const waveId = `vm-wave-${uid}`;
  const maskId = `vm-cut-${uid}`;

  return (
    <span class="inline-flex items-center gap-2.5">
      <svg
        aria-hidden="true"
        viewBox="0 0 64 64"
        class={props.class ?? 'h-7 w-7 shrink-0'}
      >
        <defs>
          <linearGradient id={playId} x1="18" y1="14" x2="52" y2="50" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#00FFAB" />
            <stop offset="0.52" stop-color="#6500FF" />
            <stop offset="1" stop-color="#FF007A" />
          </linearGradient>
          <linearGradient id={waveId} x1="10" y1="32" x2="54" y2="32" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#00F5D4" />
            <stop offset="0.48" stop-color="#6500FF" />
            <stop offset="1" stop-color="#FF007A" />
          </linearGradient>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
            <rect width="64" height="64" fill="#FFFFFF" />
            <path
              d={WAVE_PATH}
              fill="none"
              stroke="#000000"
              stroke-width="6.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </mask>
        </defs>
        <rect width="64" height="64" rx="14" fill="#0B1020" />
        <g mask={`url(#${maskId})`}>
          <path
            d={PLAY_PATH}
            fill="none"
            stroke={`url(#${playId})`}
            stroke-width="4.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </g>
        <path
          d={WAVE_PATH}
          fill="none"
          stroke={`url(#${waveId})`}
          stroke-width="3.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      {props.withWordmark ? (
        <span class="flex flex-col leading-none">
          <span class="text-sm font-bold tracking-tight text-[var(--color-text)]">
            Vibe Music
          </span>
        </span>
      ) : null}
    </span>
  );
}
