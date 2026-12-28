import { For, Show, createMemo } from 'solid-js';
import { CoverArt } from './CoverArt';

export interface CoverCollageProps {
  urls: readonly string[];
  alt: string;
  size?: number | undefined;
  priority?: 'high' | 'normal' | undefined;
  class?: string | undefined;
}

/**
 * Renders a crisp 2×2 Spotify-style mosaic when >= 4 distinct cover URLs exist,
 * otherwise gracefully falls back to a single CoverArt frame.
 */
export function CoverCollage(props: CoverCollageProps) {
  const uniqueUrls = createMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const u of props.urls) {
      if (!u || seen.has(u)) continue;
      seen.add(u);
      out.push(u);
      if (out.length === 4) break;
    }
    return out;
  });

  return (
    <Show
      when={uniqueUrls().length >= 4}
      fallback={
        <CoverArt
          src={uniqueUrls()[0]}
          alt={props.alt}
          size={props.size}
          priority={props.priority}
          class={props.class}
        />
      }
    >
      <div
        role="img"
        aria-label={props.alt}
        class={`grid aspect-square shrink-0 grid-cols-2 grid-rows-2 overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-subtle)] ${
          props.class ?? ''
        }`}
      >
        <For each={uniqueUrls()}>
          {(url) => (
            <img
              src={url}
              alt=""
              loading={props.priority === 'high' ? 'eager' : 'lazy'}
              decoding="async"
              class="h-full w-full object-cover"
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.style.opacity = '0';
              }}
            />
          )}
        </For>
      </div>
    </Show>
  );
}
