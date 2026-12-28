import { onMount } from 'solid-js';
import { A } from '@solidjs/router';

export function NotFoundPage() {
  onMount(() => {
    document.title = 'Not Found | MyPop-music';
  });

  return (
    <div class="motion-fade-in flex flex-col items-start gap-4">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold text-[var(--color-text)]">
        Page not found
      </h1>
      <p class="text-sm text-[var(--color-text-muted)]">
        The requested route does not exist in the MyPop-music BaseCore shell.
      </p>
      <A
        href="/"
        class="touch-target inline-flex min-h-11 items-center rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-accent-contrast)] hover:opacity-92"
      >
        Return to Overview
      </A>
    </div>
  );
}
