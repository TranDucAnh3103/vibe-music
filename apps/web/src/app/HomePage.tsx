import { onMount } from 'solid-js';
import { A } from '@solidjs/router';
import { appEnv } from '../config/env';
import { effectiveScheme, schemeOverride } from '../lib/theme';
import { StatusBadge } from '../components/StatusBadge';
import { ActivityIcon } from '../components/Icons';

export function HomePage() {
  onMount(() => {
    document.title = 'BaseCore | MyPop-music';
  });

  const themeSummary = () => {
    const mode = schemeOverride();
    const current = effectiveScheme();
    return mode === null ? `System (${current})` : `Pinned (${mode})`;
  };

  return (
    <div class="motion-fade-in flex flex-col gap-8">
      <div class="flex flex-col gap-3 border-b border-[var(--color-border)] pb-6">
        <div class="flex flex-wrap items-center gap-3">
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            MyPop-music BaseCore
          </h1>
          <StatusBadge tone="neutral" label="Phase 2 Foundation" />
        </div>
        <p class="max-w-2xl text-sm leading-relaxed text-[var(--color-text-muted)] sm:text-base">
          Operational shell verifying the single-origin Go backend facade, strict
          light/dark theming, and app-shell-only service worker boundaries before
          authentication and audio playback arrive in Phase 3+.
        </p>
      </div>

      <section class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="text-lg font-semibold text-[var(--color-text)]">
            Runtime Boundaries
          </h2>
          <A
            href="/health"
            class="touch-target inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-accent-contrast)] transition-opacity duration-150 hover:opacity-92"
          >
            <ActivityIcon class="h-4 w-4" />
            <span>Open System Health</span>
          </A>
        </div>

        <dl class="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
          <div class="flex flex-col justify-between gap-1 px-5 py-3.5 sm:flex-row sm:items-center">
            <dt class="text-sm font-medium text-[var(--color-text)]">API Facade Base</dt>
            <dd class="font-mono text-sm text-[var(--color-text-muted)]">
              {appEnv.apiBaseUrl}
            </dd>
          </div>
          <div class="flex flex-col justify-between gap-1 px-5 py-3.5 sm:flex-row sm:items-center">
            <dt class="text-sm font-medium text-[var(--color-text)]">Active Theme</dt>
            <dd class="text-sm text-[var(--color-text-muted)]">{themeSummary()}</dd>
          </div>
          <div class="flex flex-col justify-between gap-1 px-5 py-3.5 sm:flex-row sm:items-center">
            <dt class="text-sm font-medium text-[var(--color-text)]">
              Service Worker Policy
            </dt>
            <dd class="text-sm text-[var(--color-text-muted)]">
              App shell only; <code class="font-mono text-xs">/api/*</code>,{' '}
              <code class="font-mono text-xs">audio</code>, and{' '}
              <code class="font-mono text-xs">Range</code> bypass cache
            </dd>
          </div>
          <div class="flex flex-col justify-between gap-1 px-5 py-3.5 sm:flex-row sm:items-center">
            <dt class="text-sm font-medium text-[var(--color-text)]">
              Upstream Media Engine
            </dt>
            <dd class="text-sm text-[var(--color-text-muted)]">
              Hidden behind Go backend internal network
            </dd>
          </div>
        </dl>
      </section>

      <section class="flex flex-col gap-2">
        <h2 class="text-base font-semibold text-[var(--color-text)]">Scope Boundary</h2>
        <p class="max-w-2xl text-sm leading-relaxed text-[var(--color-text-muted)]">
          User login, session management, library browsing, playback controls, playlists,
          and search are intentionally deferred to Phase 3 and beyond so the BaseCore
          security and streaming foundation can be verified independently.
        </p>
      </section>
    </div>
  );
}
