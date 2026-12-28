import { onMount } from 'solid-js';
import { A } from '@solidjs/router';

export function NotFoundPage() {
  onMount(() => {
    document.title = 'Not Found | Vibe Music';
  });

  return (
    <div class="glass-panel motion-fade-in flex max-w-lg flex-col items-start gap-4 rounded-3xl p-7">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold text-[var(--color-text)]">
        Page not found
      </h1>
      <p class="text-sm text-[var(--color-text-muted)]">
        The requested route does not exist in Vibe Music.
      </p>
      <A
        href="/"
        class="touch-target inline-flex min-h-11 items-center rounded-full bg-[var(--color-accent)] px-5 py-2 text-sm font-semibold text-[var(--color-accent-contrast)] shadow-sm hover:opacity-92"
      >
        Return to Overview
      </A>
    </div>
  );
}
