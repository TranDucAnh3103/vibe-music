import { useOptionalPlayer } from '../player/playerContext';
import { LanguageControl } from '../../components/LanguageControl';
import { t, type Message } from '../../lib/i18n';
import { A } from '@solidjs/router';
import { For, Show, createEffect } from 'solid-js';
import {
  ActivityIcon,
  FolderIcon,
  LibraryIcon,
  MoonIcon,
  MusicNoteIcon,
  ShieldIcon,
  SunIcon,
  UploadIcon,
  UsersIcon,
} from '../../components/Icons';
import { schemeOverride, setTheme, type SchemeOverride } from '../../lib/theme';
import { mobileNavigationPinned, setMobileNavigationPinned } from '../../lib/mobileNavigationPreference';
import { useAuth } from '../auth/authContext';
import { AccountSettings } from './AccountSettings';
import { AdminSettings } from './AdminSettings';
import { ImportQueueSettings } from './ImportQueueSettings';
import { PlaybackSettings, SettingToggle } from './PlaybackSettings';
import { SettingsPanel } from './SettingsPanel';
import { StorageSettingsPanel } from './StorageSettingsPanel';

const personalLinks = [
  { id: 'settings-account', label: 'settingsNavAccount', icon: ShieldIcon },
  { id: 'settings-sessions', label: 'settingsNavSessions', icon: ActivityIcon },
  { id: 'settings-appearance', label: 'appearance', icon: SunIcon },
  { id: 'settings-playback', label: 'playback', icon: MusicNoteIcon },
  { id: 'settings-your-media', label: 'settingsNavMedia', icon: FolderIcon },
] satisfies { id: string; label: Message; icon: typeof SunIcon }[];

const adminLinks = [
  { id: 'settings-users', label: 'settingsNavAccess', icon: UsersIcon },
  { id: 'settings-library', label: 'uiLibraryScan', icon: LibraryIcon },
  { id: 'settings-imports', label: 'settingsNavImports', icon: UploadIcon },
  { id: 'settings-storage', label: 'uiStorage', icon: FolderIcon },
] satisfies { id: string; label: Message; icon: typeof SunIcon }[];

const themeOptions: readonly { value: SchemeOverride; label: Message }[] = [
  { value: 'light', label: 'light' },
  { value: 'dark', label: 'dark' },
  { value: null, label: 'system' },
];

function SettingsLinks(props: { links: readonly { id: string; label: Message; icon: typeof SunIcon }[]; label: string }) {
  return (
    <div class="min-w-0">
      <p class="mb-1.5 px-1 text-xs font-semibold text-[var(--color-text-muted)]">{props.label}</p>
      <ul class="no-scrollbar flex min-w-0 flex-nowrap gap-1.5 overflow-x-auto overscroll-x-contain p-0.5 @min-[52rem]:grid @min-[52rem]:gap-1 @min-[52rem]:overflow-visible">
        <For each={props.links}>
          {(link) => (
            <li class="min-w-0 shrink-0">
              <a
                href={`#${link.id}`}
                title={t(link.label)}
                class="inline-flex h-11 min-w-0 items-center gap-2 rounded-xl px-2.5 text-xs font-medium whitespace-nowrap text-[var(--color-text)] hover:bg-[var(--color-accent-soft)] focus-visible:outline-offset-[-2px] @min-[52rem]:w-full @min-[52rem]:text-sm"
              >
                <link.icon class="size-4 shrink-0 text-[var(--color-accent)]" />
                <span class="min-w-0 truncate">{t(link.label)}</span>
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
          <SettingsLinks label={t('uiPersonal')} links={playback ? personalLinks : personalLinks.filter((link) => link.id !== 'settings-playback')} />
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
            <div class="mt-3 grid gap-3">
              <LanguageControl />
              <SettingToggle label={t('settingsMobileNav')} description={t('settingsMobileNavHint')}
                checked={mobileNavigationPinned()} onChange={setMobileNavigationPinned} />
            </div>
          </SettingsPanel>
          <Show when={playback} keyed>{(player) => <PlaybackSettings player={player} />}</Show>
          <SettingsPanel id="settings-your-media" title={t('settingsMediaManagement')} description={t('settingsMediaManagementDescription')}
            icon={<FolderIcon class="size-5" />}>
            <div class="grid gap-3">
              <Show when={playback} keyed>{(player) => (
                <SettingToggle label={t('settingsPlaybackHistory')} description={t('settingsPlaybackHistoryHint')}
                  checked={player.saveListeningHistory()} onChange={player.setSaveListeningHistory} />
              )}</Show>
              <div class="mobile-control-row flex flex-wrap items-center gap-2">
                <For each={[
                  { href: '/downloads', label: 'settingsOpenDownloads' },
                  { href: '/history', label: 'settingsOpenHistory' },
                  { href: '/queue', label: 'settingsOpenQueue' },
                  { href: '/devices', label: 'remotePlayback' },
                ] as const}>
                  {(item) => <A href={item.href} class="glass-pill inline-flex min-h-11 items-center rounded-full px-3 text-sm">{t(item.label)}</A>}
                </For>
              </div>
            </div>
          </SettingsPanel>
          <Show when={isAdmin()}>
            <AdminSettings />
            <ImportQueueSettings />
            <StorageSettingsPanel />
          </Show>
        </div>
      </div>
    </div>
  );
}
