import { Show, onCleanup, onMount, type JSX } from 'solid-js';
import { A } from '@solidjs/router';
import { bindThemeListeners } from '../lib/theme';
import { usePwaUpdate } from '../lib/pwa';
import { Button } from '../components/Button';
import { ThemeToggle } from '../components/ThemeToggle';

export interface LayoutProps {
  children?: JSX.Element;
}

export function Layout(props: LayoutProps) {
  const pwa = usePwaUpdate();

  onMount(() => {
    const unbind = bindThemeListeners();
    onCleanup(unbind);
  });

  return (
    <div class="flex min-h-screen flex-col bg-[var(--color-canvas)] text-[var(--color-text)]">
      <a href="#main-heading" class="skip-link visually-hidden">
        Skip to main content
      </a>

      <header class="surface-glass sticky top-0 z-30 border-b border-[var(--color-border)]">
        <div class="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div class="flex items-center gap-6">
            <A
              href="/"
              class="inline-flex min-h-11 items-center gap-2.5 rounded-lg text-sm font-semibold tracking-tight text-[var(--color-text)]"
            >
              <img src="/icon.svg" alt="" width="24" height="24" class="h-6 w-6 rounded-md" />
              <span>MyPop-music</span>
            </A>

            <nav aria-label="Primary">
              <ul class="flex items-center gap-1">
                <li>
                  <A
                    href="/"
                    end
                    activeClass="bg-[var(--color-surface-subtle)] text-[var(--color-text)] font-medium"
                    inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]/60"
                    class="inline-flex min-h-11 items-center rounded-lg px-3 text-sm transition-colors duration-150"
                  >
                    Overview
                  </A>
                </li>
                <li>
                  <A
                    href="/health"
                    activeClass="bg-[var(--color-surface-subtle)] text-[var(--color-text)] font-medium"
                    inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]/60"
                    class="inline-flex min-h-11 items-center rounded-lg px-3 text-sm transition-colors duration-150"
                  >
                    System Health
                  </A>
                </li>
              </ul>
            </nav>
          </div>

          <ThemeToggle />
        </div>
      </header>

      <main class="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {props.children}
      </main>

      <footer class="border-t border-[var(--color-border)] bg-[var(--color-canvas)]">
        <div class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-[var(--color-text-muted)] sm:px-6">
          <span>MyPop-music BaseCore Foundation</span>
          <span>Single-origin Go facade &middot; No client-side media caching</span>
        </div>
      </footer>

      <Show when={pwa.needRefresh()}>
        <div
          role="status"
          aria-live="polite"
          class="surface-glass fixed right-4 bottom-4 left-4 z-40 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] px-4 py-3 shadow-lg"
        >
          <p class="text-sm text-[var(--color-text)]">
            A new application shell update is ready.
          </p>
          <div class="flex items-center gap-2">
            <Button variant="ghost" onClick={pwa.dismissUpdate}>
              Dismiss
            </Button>
            <Button variant="primary" onClick={() => void pwa.updateServiceWorker()}>
              Reload
            </Button>
          </div>
        </div>
      </Show>
    </div>
  );
}
