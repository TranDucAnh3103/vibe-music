import { t } from '../../lib/i18n';
import { For, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { usePlayer } from './playerContext';
import { MAX_SLEEP_MINUTES, type SleepTimerMode } from './playerTypes';

const presets: readonly SleepTimerMode[] = ['off', 'track', 5, 15, 30, 45, 60, 90];

export function SleepTimerControls(props: { onSet: () => void; leaving?: boolean }) {
  const player = usePlayer();
  const [minutes, setMinutes] = createSignal('');
  const value = () => Number(minutes());
  const valid = () => Number.isInteger(value()) && value() >= 1 && value() <= MAX_SLEEP_MINUTES;
  const choose = (mode: SleepTimerMode) => {
    player.setSleepTimer(mode);
    props.onSet();
  };

  return (
    <div
      class={`flex flex-col gap-2 rounded-2xl bg-[var(--color-glass-subtle)]/70 p-2.5 ${props.leaving === undefined ? '' : 'motion-inline-panel'}`}
      inert={props.leaving}
      aria-hidden={props.leaving ? 'true' : undefined}
      data-leaving={props.leaving ? 'true' : undefined}
    >
      <div class="mobile-control-row flex flex-wrap justify-center gap-1" role="group" aria-label={t('uiSleepTimerPresets')}>
        <For each={presets}>
          {(mode) => (
            <Button
              size="sm"
              aria-pressed={player.sleepTimerMode() === mode}
              variant={player.sleepTimerMode() === mode ? 'primary' : 'ghost'}
              onClick={() => choose(mode)}
            >
              {mode === 'off' ? t('repeatModeOff') : mode === 'track' ? t('uiEndOfTrack') : t('uiMin', [mode])}
            </Button>
          )}
        </For>
      </div>
      <form class="mobile-control-row flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (valid()) choose(value());
      }}>
        <label class="flex min-w-[7rem] flex-1 flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t('uiCustomMinutes')}
          <input
            type="number"
            required
            min={1}
            max={MAX_SLEEP_MINUTES}
            step={1}
            value={minutes()}
            onInput={(event) => setMinutes(event.currentTarget.value)}
            placeholder={`1–${MAX_SLEEP_MINUTES}`}
            class="form-input min-h-9"
          />
        </label>
        <Button type="submit" size="sm" variant="secondary" disabled={!valid()}>{t('uiSetTimer')}</Button>
      </form>
    </div>
  );
}
