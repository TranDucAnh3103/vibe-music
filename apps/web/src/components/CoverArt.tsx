import { Show, createEffect, createSignal } from 'solid-js';
import { DiscIcon } from './Icons';

export interface CoverArtProps {
  src?: string | undefined;
  alt: string;
  size?: number | undefined;
  class?: string | undefined;
  priority?: 'high' | 'normal' | undefined;
}

/**
 * Fixed-aspect cover art image with graceful SVG fallback and proper fetch priority.
 * Never pairs fetchpriority="high" with loading="lazy" (modern-web-guidance: optimize-image-priority).
 */
export function CoverArt(props: CoverArtProps) {
  const [failed, setFailed] = createSignal(false);

  createEffect(() => {
    void props.src;
    setFailed(false);
  });

  const dim = () => props.size ?? 300;
  const isHero = () => props.priority === 'high';

  return (
    <div
      class={`relative flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] ${props.class ?? 'h-12 w-12'}`}
    >
      <Show
        when={!failed() ? props.src : undefined}
        fallback={<DiscIcon class="h-[46%] w-[46%] text-[var(--color-text-muted)]" />}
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
            class="h-full w-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}
