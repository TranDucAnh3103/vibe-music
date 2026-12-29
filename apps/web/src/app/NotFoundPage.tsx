import { t } from '../lib/i18n';
import { createEffect } from 'solid-js';
import { A } from '@solidjs/router';

export function NotFoundPage() {
  createEffect(() => { document.title = `${t('uiPageNotFound')} | Vibe Music`; });

  return (
    <div class="glass-panel motion-fade-in flex max-w-lg flex-col items-start gap-4 rounded-3xl p-7">
      <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold text-[var(--color-text)]">
        {t('uiPageNotFound')}
      </h1>
      <p class="text-sm text-[var(--color-text-muted)]">
        {t('uiTheRequestedRouteDoesNotExistIn')}
      </p>
      <A
        href="/"
        class="touch-target inline-flex min-h-11 items-center rounded-full bg-[var(--color-accent)] px-5 py-2 text-sm font-semibold text-[var(--color-accent-contrast)] shadow-sm hover:opacity-92"
      >
        {t('uiReturnToOverview')}
      </A>
    </div>
  );
}
