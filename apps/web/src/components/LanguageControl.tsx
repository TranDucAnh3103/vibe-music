import { For, Show } from 'solid-js';
import { language, setLanguage, t } from '../lib/i18n';

const languages = [
  { code: 'en', label: 'English' },
  { code: 'vi', label: 'Tiếng Việt' },
] as const;

export function LanguageControl(props: { compact?: boolean }) {
  return (
    <Show when={props.compact} fallback={
      <label class="mobile-control-row flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
        <span>{t('language')}</span>
        <span class="language-select">
          <span class="language-flag language-select-current" data-language={language()} aria-hidden="true" />
          <select
            value={language()}
            onChange={(event) => setLanguage(event.currentTarget.value === 'vi' ? 'vi' : 'en')}
            class="form-input"
          >
            <For each={languages}>{(item) => (
              <option value={item.code} lang={item.code} data-language={item.code}>{item.label}</option>
            )}</For>
          </select>
        </span>
      </label>
    }>
      <div role="group" aria-label={t('language')} class="glass-pill inline-flex shrink-0 rounded-full p-1">
        <For each={languages}>{(item) => (
          <button
            type="button" lang={item.code} aria-label={item.label} aria-pressed={language() === item.code}
            onClick={() => setLanguage(item.code)}
            class={`inline-flex min-h-9 w-16 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap transition-colors ${language() === item.code
              ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'}`}
          >
            <span class="language-flag" data-language={item.code} aria-hidden="true" />
            {item.code.toUpperCase()}
          </button>
        )}</For>
      </div>
    </Show>
  );
}
