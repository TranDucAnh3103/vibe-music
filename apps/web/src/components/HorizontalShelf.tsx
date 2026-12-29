import { t } from '../lib/i18n';
import { Show, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { A } from '@solidjs/router';
import { ChevronLeftIcon, ChevronRightIcon } from './Icons';

export interface HorizontalShelfProps {
  title: string;
  seeAllHref?: string | undefined;
  seeAllLabel?: string | undefined;
  children: JSX.Element;
}

/**
 * Spotify-style horizontal native scroll-snap shelf with accessible Prev/Next buttons.
 * Uses overflow-x scrolling + scroll-snap-type: x proximity + focus handoff when disabled
 * (modern-web-guidance: carousel).
 */
export function HorizontalShelf(props: HorizontalShelfProps) {
  let trackRef: HTMLDivElement | undefined;
  let prevRef: HTMLButtonElement | undefined;
  let nextRef: HTMLButtonElement | undefined;
  const [canPrev, setCanPrev] = createSignal(false);
  const [canNext, setCanNext] = createSignal(false);

  const syncButtons = () => {
    if (!trackRef) return;
    const { scrollLeft, scrollWidth, clientWidth } = trackRef;
    const prev = scrollLeft > 6;
    const next = scrollLeft + clientWidth < scrollWidth - 6;
    const prevFocused = document.activeElement === prevRef;
    const nextFocused = document.activeElement === nextRef;
    setCanPrev(prev);
    setCanNext(next);
    if (!prev && prevFocused && next) nextRef?.focus();
    if (!next && nextFocused && prev) prevRef?.focus();
  };

  onMount(() => {
    syncButtons();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncButtons) : undefined;
    if (trackRef && ro) ro.observe(trackRef);
    const timer = window.setTimeout(syncButtons, 250);
    onCleanup(() => {
      window.clearTimeout(timer);
      ro?.disconnect();
    });
  });

  const scrollStep = (dir: -1 | 1) => {
    if (!trackRef) return;
    const step = Math.max(220, Math.round(trackRef.clientWidth * 0.72));
    trackRef.scrollBy({ left: dir * step });
  };

  return (
    <section aria-label={props.title} class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-lg font-semibold tracking-tight text-[var(--color-text)] sm:text-xl">
          {props.title}
        </h2>

        <div class="flex items-center gap-2">
          <Show when={canPrev() || canNext()}>
            <div class="hidden items-center gap-1 sm:flex">
              <button
                ref={prevRef}
                type="button"
                disabled={!canPrev()}
                aria-label={t('uiScrollLeft', [props.title])}
                onClick={() => scrollStep(-1)}
                class="glass-pill pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronLeftIcon class="h-4 w-4" />
              </button>
              <button
                ref={nextRef}
                type="button"
                disabled={!canNext()}
                aria-label={t('uiScrollRight', [props.title])}
                onClick={() => scrollStep(1)}
                class="glass-pill pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronRightIcon class="h-4 w-4" />
              </button>
            </div>
          </Show>

          <Show when={props.seeAllHref}>
            {(href) => (
              <A
                href={href()}
                class="shrink-0 rounded-full px-3 py-1 text-xs font-semibold text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)] sm:text-sm"
              >
                {props.seeAllLabel ?? t('uiSeeAll')}
              </A>
            )}
          </Show>
        </div>
      </div>

      <div
        ref={trackRef}
        role="region"
        aria-label={t('uiCarousel', [props.title])}
        onScroll={syncButtons}
        class="shelf-track pb-1"
      >
        {props.children}
      </div>
    </section>
  );
}
