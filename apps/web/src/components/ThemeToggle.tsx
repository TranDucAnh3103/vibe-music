import { Show } from 'solid-js';
import { effectiveScheme, schemeOverride, toggleTheme } from '../lib/theme';
import { Button } from './Button';
import { MoonIcon, SunIcon } from './Icons';

export function ThemeToggle() {
  const isDark = () => effectiveScheme() === 'dark';
  const nextLabel = () => (isDark() ? 'Switch to light theme' : 'Switch to dark theme');
  const pinnedLabel = () => (schemeOverride() === null ? 'System' : 'Pinned');

  return (
    <Button
      variant="ghost"
      onClick={() => toggleTheme()}
      aria-label={`${nextLabel()} (${pinnedLabel()})`}
      class="gap-2 px-3 text-[var(--color-text)]"
    >
      <Show when={isDark()} fallback={<MoonIcon class="h-4 w-4" />}>
        <SunIcon class="h-4 w-4" />
      </Show>
      <span class="hidden text-xs font-medium sm:inline">
        {isDark() ? 'Light' : 'Dark'}
      </span>
    </Button>
  );
}
