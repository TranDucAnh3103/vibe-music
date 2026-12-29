import { translateText, t } from '../../lib/i18n';
import { For } from 'solid-js';
import { ModalDialog } from '../../components/ModalDialog';
import { usePlayer } from './playerContext';

const SHORTCUTS: readonly { keys: string[]; action: string }[] = [
  { keys: ['Ctrl', 'K'], action: 'Open Quick Command Palette' },
  { keys: ['/'], action: 'Quick search & jump' },
  { keys: ['Space'], action: 'Play / Pause' },
  { keys: ['Shift', '→'], action: 'Next track' },
  { keys: ['Shift', '←'], action: 'Previous track' },
  { keys: ['→ / ←'], action: 'Seek forward / back 5 seconds' },
  { keys: ['↑ / ↓'], action: 'Volume up / down 5%' },
  { keys: ['M'], action: 'Mute / Unmute' },
  { keys: ['S'], action: 'Toggle Shuffle' },
  { keys: ['R'], action: 'Cycle Repeat mode' },
  { keys: ['L'], action: 'Save / Remove current track from Favorites' },
  { keys: ['Q'], action: 'Toggle Now Playing right panel' },
  { keys: ['?'], action: 'Open this shortcuts sheet' },
];

export function ShortcutsDialog() {
  const player = usePlayer();

  return (
    <ModalDialog
      open={player.shortcutsOpen()}
      title={t('uiKeyboardShortcuts2')}
      onClose={() => player.setShortcutsOpen(false)}
    >
      <ul class="flex flex-col divide-y divide-[var(--color-glass-border)]/50">
        <For each={SHORTCUTS}>
          {(row) => (
            <li class="flex items-center justify-between gap-4 py-2.5 text-sm">
              <span class="text-[var(--color-text)]">{translateText(row.action)}</span>
              <span class="flex shrink-0 items-center gap-1">
                <For each={row.keys}>{(k) => <kbd class="kbd-pill">{k === 'Space' ? t('spaceKey') : k}</kbd>}</For>
              </span>
            </li>
          )}
        </For>
      </ul>
    </ModalDialog>
  );
}
