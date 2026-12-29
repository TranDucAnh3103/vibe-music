import { localizeError, translateText } from '../../lib/i18n';
import type { JSX } from 'solid-js';

export interface SettingsNotice {
  tone: 'ok' | 'error';
  text: string;
}

export function SettingsFeedback(props: SettingsNotice) {
  return (
    <p
      role={props.tone === 'error' ? 'alert' : 'status'}
      class={`rounded-xl px-3.5 py-2.5 text-sm ${
        props.tone === 'error'
          ? 'bg-[var(--color-status-error-bg)] text-[var(--color-status-error-fg)]'
          : 'bg-[var(--color-status-ok-bg)] text-[var(--color-status-ok-fg)]'
      }`}
    >
      {props.tone === 'error' ? localizeError(props.text) : translateText(props.text)}
    </p>
  );
}

export function SettingsPanel(props: {
  id: string;
  title: string;
  description?: string;
  icon: JSX.Element;
  action?: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <section
      id={props.id}
      aria-labelledby={`${props.id}-title`}
      tabindex={-1}
      class="glass-panel @container min-w-0 scroll-mt-24 rounded-2xl p-4 sm:p-6 md:scroll-mt-5"
    >
      <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent)]">
            {props.icon}
          </span>
          <div class="min-w-0">
            <h2 id={`${props.id}-title`} class="text-base font-semibold text-[var(--color-text)]">
              {props.title}
            </h2>
            {props.description && (
              <p class="mt-0.5 text-sm text-[var(--color-text-muted)]">{props.description}</p>
            )}
          </div>
        </div>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}
