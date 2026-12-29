import { For, Show, type JSX } from 'solid-js';
import { ActivityIcon } from '../../components/Icons';
import { EQ_PRESETS, EQ_PRESET_LABELS, type EqPreset } from '../../lib/audioEq';
import { t, translateText } from '../../lib/i18n';
import type { PlayerContextValue } from '../player/playerContext';
import { MAX_SLEEP_MINUTES, type CrossfadeSeconds } from '../player/playerTypes';
import { SettingsPanel } from './SettingsPanel';

const crossfadeOptions: readonly CrossfadeSeconds[] = [0, 2, 4, 6];
const speedOptions = [0.5, 0.75, 1, 1.25, 1.5, 2];
const sleepOptions = [15, 30, 45, 60, 90, MAX_SLEEP_MINUTES];

export function SettingToggle(props: { label: string; description?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl bg-[var(--color-glass-subtle)]/45 px-3 py-2.5">
      <span class="min-w-0">
        <span class="block text-sm font-medium">{props.label}</span>
        <Show when={props.description}>
          <span class="mt-0.5 block text-xs text-[var(--color-text-muted)]">{props.description}</span>
        </Show>
      </span>
      <input type="checkbox" class="size-5 shrink-0 cursor-pointer accent-[var(--color-accent)]" checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)} />
    </label>
  );
}

function SettingSelect(props: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  children: JSX.Element;
}) {
  return (
    <label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
      {props.label}
      <select class="form-input single-line-select" value={props.value} onChange={(event) => props.onChange(event.currentTarget.value)}>
        {props.children}
      </select>
    </label>
  );
}

export function PlaybackSettings(props: { player: PlayerContextValue }) {
  const player = props.player;
  const activeSleep = () => player.sleepTimerMode();
  return (
    <SettingsPanel id="settings-playback" title={t('playback')} description={t('settingsPlaybackDescription')}
      icon={<ActivityIcon class="size-5" />}>
      <div class="grid min-w-0 gap-5">
        <fieldset class="grid min-w-0 gap-3">
          <legend class="mb-2 text-sm font-semibold">{t('settingsPlaybackQualityGroup')}</legend>
          <div class="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2">
            <SettingSelect label={t('streamingQuality')} value={player.streamingPreference()} onChange={(value) => {
              if (value === 'auto' || value === 'saver' || value === 'original') player.setStreamingPreference(value);
            }}>
              <option value="auto">{t('streamingAuto')}</option>
              <option value="saver">{t('streamingSaver')}</option>
              <option value="original">{t('streamingOriginal')}</option>
            </SettingSelect>
            <SettingSelect label={t('settingsEqualizer')} value={player.eqPreset()} onChange={(value) => {
              if (EQ_PRESETS.includes(value as EqPreset)) player.setEqPreset(value as EqPreset);
            }}>
              <For each={EQ_PRESETS}>{(preset) => <option value={preset}>{translateText(EQ_PRESET_LABELS[preset])}</option>}</For>
            </SettingSelect>
          </div>
          <p role="status" class="text-xs text-[var(--color-text-muted)]">
            {t(player.streamingQuality() === 'saver' ? 'streamingSaverActive' : 'streamingOriginalActive')}
          </p>
          <label class="flex min-w-0 flex-col gap-2 text-sm font-medium">
            <span class="flex items-center justify-between gap-2">
              {t('settingsPlaybackVolume')} <span class="tabular-nums">{Math.round(player.volume() * 100)}%</span>
            </span>
            <input class="min-h-10 w-full accent-[var(--color-accent)]" type="range" min="0" max="100"
              value={Math.round(player.volume() * 100)} onInput={(event) => player.setVolume(event.currentTarget.valueAsNumber / 100)} />
          </label>
          <SettingToggle label={t('normalizeAudio')} checked={player.normalizeAudio()} onChange={player.setNormalizeAudio} />
        </fieldset>

        <fieldset class="grid min-w-0 gap-3">
          <legend class="mb-2 text-sm font-semibold">{t('settingsPlaybackBehaviorGroup')}</legend>
          <div class="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2">
            <SettingSelect label={t('settingsPlaybackSpeed')} value={player.playbackRate()} onChange={(value) => {
              const rate = Number(value);
              if (speedOptions.includes(rate)) player.setPlaybackRate(rate);
            }}>
              <For each={speedOptions}>{(value) => <option value={value}>{value}×</option>}</For>
            </SettingSelect>
            <SettingSelect label={t('settingsPlaybackCrossfade')} value={player.crossfadeSec()} onChange={(value) => {
              const seconds = Number(value) as CrossfadeSeconds;
              if (crossfadeOptions.includes(seconds)) player.setCrossfadeSec(seconds);
            }}>
              <For each={crossfadeOptions}>{(value) => (
                <option value={value}>{value ? t('settingsPlaybackCrossfadeSeconds', [value]) : t('settingsPlaybackGapless')}</option>
              )}</For>
            </SettingSelect>
            <SettingSelect label={t('settingsPlaybackSleep')} value={activeSleep()} onChange={(value) => {
              if (value === 'off' || value === 'track') player.setSleepTimer(value);
              else {
                const minutes = Number(value);
                if (sleepOptions.includes(minutes)) player.setSleepTimer(minutes);
              }
            }}>
              <option value="off">{t('settingsPlaybackSleepOff')}</option>
              <option value="track">{t('settingsPlaybackSleepTrack')}</option>
              <For each={sleepOptions}>{(value) => <option value={value}>{t('settingsPlaybackSleepMinutes', [value])}</option>}</For>
              <Show when={typeof activeSleep() === 'number' && !sleepOptions.includes(Number(activeSleep()))}>
                <option value={activeSleep()}>{t('settingsPlaybackSleepCustom', [Number(activeSleep())])}</option>
              </Show>
            </SettingSelect>
          </div>
          <SettingToggle label={t('autoplay')} description={t('autoplayHint')} checked={player.autoplay()} onChange={player.setAutoplay} />
          <SettingToggle label={t('settingsPlaybackPrefetch')} description={t('settingsPlaybackPrefetchHint')}
            checked={player.preloadUpcoming()} onChange={player.setPreloadUpcoming} />
        </fieldset>
      </div>
    </SettingsPanel>
  );
}
