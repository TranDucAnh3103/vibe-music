import { Show, createEffect, createSignal } from 'solid-js';
import { DiscIcon } from './Icons';

export interface CoverArtProps {
  src?: string | undefined;
  alt: string;
  size?: number | undefined;
  class?: string | undefined;
  priority?: 'high' | 'normal' | undefined;
  zoomOnHover?: boolean | undefined;
}

/**
 * Fixed-aspect frosted cover art frame with graceful SVG disc fallback.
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

  return (
    <div
      class={`relative flex aspect-square shrink-0 items-center justify-center overflow-clip rounded-xl border border-[var(--color-glass-border)]/70 bg-[var(--color-glass-subtle)] shadow-[inset_0_1px_0_var(--color-glass-specular)] ${
        props.zoomOnHover ? 'cover-zoom' : ''
      } ${props.class ?? 'h-12 w-12'}`}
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
            class="block h-full w-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}
