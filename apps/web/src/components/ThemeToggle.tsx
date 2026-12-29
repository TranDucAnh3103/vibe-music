import { t } from '../lib/i18n';
import { Show } from 'solid-js';
import { effectiveScheme, schemeOverride, toggleTheme } from '../lib/theme';
import { Button } from './Button';
import { MoonIcon, SunIcon } from './Icons';

export interface ThemeToggleProps {
  compact?: boolean | undefined;
}

export function ThemeToggle(props: ThemeToggleProps) {
  const isDark = () => effectiveScheme() === 'dark';
  const nextLabel = () => (isDark() ? t('uiSwitchToLightTheme') : t('uiSwitchToDarkTheme'));
  const pinnedLabel = () => (schemeOverride() === null ? t('system') : t('uiPinned'));

  return (
    <Show
      when={props.compact}
      fallback={
        <Button
          variant="secondary"
          size="sm"
          onClick={() => toggleTheme()}
          aria-label={`${nextLabel()} (${pinnedLabel()})`}
          class="text-[var(--color-text)]"
        >
          <Show when={isDark()} fallback={<MoonIcon class="h-4 w-4" />}>
            <SunIcon class="h-4 w-4" />
          </Show>
          <span class="hidden text-xs font-medium sm:inline">
            {isDark() ? t('light') : t('dark')}
          </span>
        </Button>
      }
    >
      <Button
        variant="ghost"
        size="icon"
        onClick={() => toggleTheme()}
        aria-label={`${nextLabel()} (${pinnedLabel()})`}
        class="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
      >
        <Show when={isDark()} fallback={<MoonIcon class="h-4 w-4" />}>
          <SunIcon class="h-4 w-4" />
        </Show>
      </Button>
    </Show>
  );
}
