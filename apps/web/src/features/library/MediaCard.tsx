import { t } from '../../lib/i18n';
import { Show } from 'solid-js';
import { A } from '@solidjs/router';
import { CoverArt } from '../../components/CoverArt';
import { PauseIcon, PlayIcon } from '../../components/Icons';
import { coverArtUrl } from './libraryApi';

export interface MediaCardProps {
  href: string;
  title: string;
  subtitle: string;
  coverArtId?: string | undefined;
  variant?: 'album' | 'playlist' | 'artist' | undefined;
  isPlaying?: boolean | undefined;
  onPlay?: (() => void) | undefined;
  class?: string | undefined;
}

/**
 * Spotify-style Liquid Glass media card with direct-play FAB (fine-pointer hover
 * reveal + keyboard focus parity + touch-friendly fallback).
 */
export function MediaCard(props: MediaCardProps) {
  const isArtist = () => props.variant === 'artist';

  const handlePlayClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    props.onPlay?.();
  };

  return (
    <div
      class={`glass-card pressable-card group relative flex flex-col gap-3 rounded-2xl p-3 ${
        props.class ?? ''
      }`}
    >
      <A href={props.href} class="flex min-w-0 flex-1 flex-col gap-3 rounded-xl">
        <div class="relative">
          <CoverArt
            src={coverArtUrl(props.coverArtId, 300)}
            alt={isArtist() ? props.title : t('uiCover', [props.title])}
            size={300}
            zoomOnHover
            class={`w-full shadow-[var(--color-shadow-sm)] ${
              isArtist() ? 'rounded-full' : 'rounded-xl'
            }`}
          />
        </div>

        <div class="min-w-0 px-0.5 pb-0.5">
          <p
            class={`truncate text-sm font-semibold text-[var(--color-text)] ${
              isArtist() ? 'text-center' : ''
            }`}
          >
            {props.title}
          </p>
          <p
            class={`mt-0.5 truncate text-xs text-[var(--color-text-muted)] ${
              isArtist() ? 'text-center' : ''
            }`}
          >
            {props.subtitle}
          </p>
        </div>
      </A>

      <Show when={props.onPlay}>
        <button
          type="button"
          data-playing={props.isPlaying ? 'true' : 'false'}
          aria-label={props.isPlaying ? t('uiPause', [props.title]) : t('uiPlay', [props.title])}
          onClick={handlePlayClick}
          class="fab-reveal pressable absolute right-5 bottom-[4.75rem] inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[inset_0_1px_0_oklch(100%_0_0/0.3),0_8px_20px_oklch(12%_0.04_215/0.32)]"
        >
          <Show
            when={props.isPlaying}
            fallback={<PlayIcon class="h-4.5 w-4.5 translate-x-[1px]" />}
          >
            <PauseIcon class="h-4.5 w-4.5" />
          </Show>
        </button>
      </Show>
    </div>
  );
}
