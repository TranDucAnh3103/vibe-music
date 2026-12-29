import { Show, createEffect, createMemo, createSignal } from 'solid-js';

export interface CoverArtProps {
  src?: string | undefined;
  alt: string;
  size?: number | undefined;
  class?: string | undefined;
  priority?: 'high' | 'normal' | undefined;
  zoomOnHover?: boolean | undefined;
}

interface SleevePalette {
  bgA: string;
  bgB: string;
  ring: string;
  label: string;
  hole: string;
}

// Coastal lagoon / seafoam / sky / sand / amber palettes aligned with Vibe Music tokens.
const SLEEVE_PALETTES: readonly SleevePalette[] = [
  { bgA: 'oklch(82% 0.085 192)', bgB: 'oklch(62% 0.115 215)', ring: 'oklch(24% 0.05 215 / 0.22)', label: 'oklch(96% 0.02 185)', hole: 'oklch(50% 0.10 205)' },
  { bgA: 'oklch(86% 0.075 158)', bgB: 'oklch(64% 0.095 188)', ring: 'oklch(22% 0.05 178 / 0.22)', label: 'oklch(97% 0.025 145)', hole: 'oklch(48% 0.095 182)' },
  { bgA: 'oklch(87% 0.082 78)', bgB: 'oklch(69% 0.112 48)', ring: 'oklch(28% 0.055 50 / 0.22)', label: 'oklch(98% 0.02 86)', hole: 'oklch(54% 0.105 42)' },
  { bgA: 'oklch(83% 0.070 226)', bgB: 'oklch(60% 0.102 242)', ring: 'oklch(20% 0.045 240 / 0.22)', label: 'oklch(96% 0.018 220)', hole: 'oklch(46% 0.090 238)' },
  { bgA: 'oklch(88% 0.068 38)', bgB: 'oklch(70% 0.118 28)', ring: 'oklch(26% 0.05 26 / 0.22)', label: 'oklch(98% 0.018 52)', hole: 'oklch(54% 0.115 28)' },
  { bgA: 'oklch(85% 0.055 198)', bgB: 'oklch(66% 0.085 168)', ring: 'oklch(24% 0.045 188 / 0.20)', label: 'oklch(97% 0.015 190)', hole: 'oklch(49% 0.085 178)' },
];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Fixed-aspect frosted cover art frame with deterministic vinyl-sleeve SVG
 * artwork fallback when tracks or albums lack embedded images.
 * Uses overflow-clip and never pairs fetchpriority="high" with loading="lazy".
 */
export function CoverArt(props: CoverArtProps) {
  const [failed, setFailed] = createSignal(false);

  createEffect(() => {
    void props.src;
    setFailed(false);
  });

  const dim = () => props.size ?? 300;
  const isHero = () => props.priority === 'high';
  const hasCustomRadius = () => /\brounded(?:-|$)/.test(props.class ?? '');

  const artwork = createMemo(() => {
    const h = hashSeed(props.alt || 'vibe');
    const palette = SLEEVE_PALETTES[h % SLEEVE_PALETTES.length]!;
    const cx = 56 + ((h >>> 4) % 10);
    const cy = 56 + ((h >>> 8) % 10);
    return { id: `va-${h.toString(36)}`, palette, cx, cy };
  });

  return (
    <div
      class={`relative flex aspect-square shrink-0 items-center justify-center overflow-clip border border-[var(--color-glass-border)]/70 bg-[var(--color-glass-subtle)] shadow-[inset_0_1px_0_var(--color-glass-specular)] ${
        hasCustomRadius() ? '' : 'rounded-xl'
      } ${props.zoomOnHover ? 'cover-zoom' : ''} ${props.class ?? 'h-12 w-12'}`}
    >
      <Show
        when={!failed() ? props.src : undefined}
        fallback={
          <svg
            viewBox="0 0 120 120"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
            class="block h-full w-full"
          >
            <defs>
              <linearGradient id={artwork().id} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color={artwork().palette.bgA} />
                <stop offset="100%" stop-color={artwork().palette.bgB} />
              </linearGradient>
            </defs>
            <rect width="120" height="120" fill={`url(#${artwork().id})`} />
            <circle cx={artwork().cx} cy={artwork().cy} r="44" fill="oklch(16% 0.025 230 / 0.16)" />
            <circle cx={artwork().cx} cy={artwork().cy} r="36" fill="none" stroke={artwork().palette.ring} stroke-width="1.5" />
            <circle cx={artwork().cx} cy={artwork().cy} r="28" fill="none" stroke={artwork().palette.ring} stroke-width="1.25" />
            <circle cx={artwork().cx} cy={artwork().cy} r="20" fill="none" stroke={artwork().palette.ring} stroke-width="1.25" />
            <circle cx={artwork().cx} cy={artwork().cy} r="14" fill={artwork().palette.label} opacity="0.9" />
            <circle cx={artwork().cx} cy={artwork().cy} r="4.5" fill={artwork().palette.hole} />
            <path d="M0 0 L120 0 L120 26 Q60 44 0 22 Z" fill="oklch(100% 0 0 / 0.16)" />
          </svg>
        }
      >
        {(url) => (
          <img
            src={url()}
            alt={props.alt}
            width={dim()}
            height={dim()}
            loading={isHero() ? undefined : 'lazy'}
            fetchpriority={isHero() ? 'high' : undefined}
            decoding="async"
            onError={() => setFailed(true)}
            class="block h-full w-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}
