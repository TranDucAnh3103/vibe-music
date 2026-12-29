import { useOptionalPlayer } from '../player/playerContext';
import { LanguageControl } from '../../components/LanguageControl';
import { t, translateText, type Message } from '../../lib/i18n';
import { A } from '@solidjs/router';
import { For, Show, createEffect } from 'solid-js';
import {
  ActivityIcon,
  FolderIcon,
  LibraryIcon,
  MoonIcon,
  ShieldIcon,
  SunIcon,
  UsersIcon,
} from '../../components/Icons';
import { schemeOverride, setTheme, type SchemeOverride } from '../../lib/theme';
import { useAuth } from '../auth/authContext';
import { AccountSettings } from './AccountSettings';
import { AdminSettings } from './AdminSettings';
import { SettingsPanel } from './SettingsPanel';
import { StorageSettingsPanel } from './StorageSettingsPanel';

const personalLinks = [
  { id: 'settings-account', label: 'Account & Security', icon: ShieldIcon },
  { id: 'settings-sessions', label: 'Active Sessions', icon: ActivityIcon },
  { id: 'settings-appearance', label: 'Appearance', icon: SunIcon },
];

const adminLinks = [
  { id: 'settings-users', label: 'Accounts & Access', icon: UsersIcon },
  { id: 'settings-library', label: 'Library scan', icon: LibraryIcon },
  { id: 'settings-storage', label: 'Storage', icon: FolderIcon },
];

const themeOptions: readonly { value: SchemeOverride; label: Message }[] = [
  { value: 'light', label: 'light' },
  { value: 'dark', label: 'dark' },
  { value: null, label: 'system' },
];

function SettingsLinks(props: { links: typeof personalLinks; label: string }) {
  return (
    <div class="min-w-0">
      <p class="mb-1.5 px-1 text-xs font-semibold text-[var(--color-text-muted)]">{props.label}</p>
      <ul class="mobile-control-row flex flex-wrap gap-1.5 @min-[52rem]:flex-col @min-[52rem]:gap-1">
        <For each={props.links}>
          {(link) => (
            <li>
              <a
                href={`#${link.id}`}
                class="inline-flex min-h-9 min-w-0 items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-accent-soft)] max-md:w-36 @min-[52rem]:w-full @min-[52rem]:text-sm"
              >
                <link.icon class="size-4 shrink-0 text-[var(--color-accent)]" />
                <span class="min-w-0 max-md:truncate">{translateText(link.label)}</span>
              </a>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

export function SettingsPage() {
  const auth = useAuth();
  const playback = useOptionalPlayer();
  const isAdmin = () => auth.user()?.role === 'admin';

  createEffect(() => {
    document.title = `${t('settings')} | Vibe Music`;
  });

  return (
    <div class="motion-fade-in @container mx-auto flex w-full max-w-6xl flex-col gap-4 sm:gap-5">
      <header class="hero-wash glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 sm:p-6">
        <h1 id="main-heading" tabindex={-1} class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl">
          {t('settings')}
        </h1>
        <A
          href="/health"
          class="glass-pill touch-target inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
        >
          <ActivityIcon class="size-4" /> {t('uiSystemHealth')}
        </A>
      </header>

      <div class="grid min-w-0 grid-cols-1 items-start gap-4 @min-[52rem]:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label={t('uiSettingsSections')}
          class="glass-panel grid min-w-0 grid-cols-1 gap-3 rounded-2xl p-3 @min-[52rem]:sticky @min-[52rem]:top-3 @min-[52rem]:gap-4"
        >
          <SettingsLinks label={t('uiPersonal')} links={personalLinks} />
          <Show when={isAdmin()}>
            <div class="border-t border-[var(--color-glass-border)] pt-3">
              <SettingsLinks label={t('uiAdministration')} links={adminLinks} />
            </div>
          </Show>
        </nav>

        <div class="grid min-w-0 grid-cols-1 gap-4 sm:gap-5">
          <AccountSettings />
          <SettingsPanel
            id="settings-appearance" title={t('appearance')}
            description={t('appearanceDescription')}
            icon={<SunIcon class="size-5" />}
          >
            <div class="grid grid-cols-3 gap-2 sm:gap-3" role="group" aria-label={t('uiColorTheme')}>
              <For each={themeOptions}>
                {(option) => {
                  const active = () => schemeOverride() === option.value;
                  return (
                    <button
                      type="button"
                      aria-pressed={active()}
                      onClick={() => setTheme(option.value)}
                      class={`grid min-w-0 cursor-pointer justify-items-center gap-2 rounded-xl border p-2 text-xs font-semibold sm:p-3 sm:text-sm ${
                        active()
                          ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/40 text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]'
                      }`}
                    >
                      <span aria-hidden="true" class={`grid h-10 w-full place-items-center rounded-lg ${
                        option.value === 'light' ? 'bg-slate-100 text-slate-800'
                          : option.value === 'dark' ? 'bg-slate-800 text-slate-100'
                          : 'bg-linear-to-r from-slate-100 from-50% to-slate-800 to-50%'
                      }`}>
                        <Show when={option.value === 'light'}><SunIcon class="size-4" /></Show>
                        <Show when={option.value === 'dark'}><MoonIcon class="size-4" /></Show>
                      </span>
                      {t(option.label)}
                    </button>
                  );
                }}
              </For>
            </div>
            <div class="mt-3"><LanguageControl /></div>
          </SettingsPanel>
          <Show when={playback} keyed>{(player) => (
          <SettingsPanel id="settings-playback" title={t('playback')} description={t('autoplayHint')}
            icon={<ActivityIcon class="size-5" />}>
            <label class="inline-flex min-h-10 items-center gap-3 text-sm font-medium">
              <input type="checkbox" checked={player.autoplay()} onChange={(event) => player.setAutoplay(event.currentTarget.checked)} />
              {t('autoplay')}
            </label>
            <div class="grid min-w-0 gap-1.5 py-2">
              <label for="streaming-quality" class="text-sm font-medium">{t('streamingQuality')}</label>
              <select id="streaming-quality" class="form-input w-full max-w-64" value={player.streamingPreference()}
                aria-describedby="streaming-quality-description"
                onChange={(event) => {
                  const mode = event.currentTarget.value;
                  if (mode === 'auto' || mode === 'saver' || mode === 'original') player.setStreamingPreference(mode);
                }}>
                <option value="auto">{t('streamingAuto')}</option>
                <option value="saver">{t('streamingSaver')}</option>
                <option value="original">{t('streamingOriginal')}</option>
              </select>
              <p id="streaming-quality-description" role="status" class="text-xs text-[var(--color-text-muted)]">
                {t(player.streamingQuality() === 'saver' ? 'streamingSaverActive' : 'streamingOriginalActive')}
              </p>
            </div>
            <label class="flex min-h-10 items-center gap-3 text-sm font-medium">
              <input type="checkbox" checked={player.normalizeAudio()} onChange={(event) => player.setNormalizeAudio(event.currentTarget.checked)} />
              {t('normalizeAudio')}
            </label>
            <A href="/devices" class="inline-flex min-h-10 items-center text-sm text-[var(--color-accent)]">{t('remotePlayback')}</A>
          </SettingsPanel>
          )}</Show>
          <Show when={isAdmin()}>
            <AdminSettings />
            <StorageSettingsPanel />
          </Show>
        </div>
      </div>
    </div>
  );
}
