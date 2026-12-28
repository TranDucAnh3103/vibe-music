import { Show, createEffect, onCleanup, onMount, type JSX } from 'solid-js';
import { A, useLocation, useNavigate } from '@solidjs/router';
import { bindThemeListeners } from '../lib/theme';
import { usePwaUpdate } from '../lib/pwa';
import { useAuth } from '../features/auth/authContext';
import { PlayerBar } from '../features/player/PlayerBar';
import { usePlayer } from '../features/player/playerContext';
import { BrandMark } from '../components/BrandMark';
import { Button } from '../components/Button';
import { StateView } from '../components/StateView';
import {
  ActivityIcon,
  HeartIcon,
  HomeIcon,
  LibraryIcon,
  ListMusicIcon,
  LogOutIcon,
  QueueIcon,
  SearchIcon,
  SettingsIcon,
  UserIcon,
} from '../components/Icons';
import { ThemeToggle } from '../components/ThemeToggle';

export interface LayoutProps {
  children?: JSX.Element;
}

const navItems = [
  { href: '/', label: 'Home', end: true, icon: HomeIcon },
  { href: '/search', label: 'Search', end: false, icon: SearchIcon },
  { href: '/library', label: 'Library', end: false, icon: LibraryIcon },
  { href: '/favorites', label: 'Favorites', end: false, icon: HeartIcon },
  { href: '/playlists', label: 'Playlists', end: false, icon: ListMusicIcon },
] as const;

export function Layout(props: LayoutProps) {
  const pwa = usePwaUpdate();
  const auth = useAuth();
  const player = usePlayer();
  const location = useLocation();
  const navigate = useNavigate();

  const isAuthPage = () => location.pathname === '/login';
  const isStandalone = () =>
    isAuthPage() || (location.pathname === '/health' && auth.status() !== 'authenticated');
  const showShell = () => !isAuthPage() && auth.status() === 'authenticated';

  createEffect(() => {
    if (
      auth.status() === 'unauthenticated' &&
      location.pathname !== '/login' &&
      location.pathname !== '/health'
    ) {
      navigate('/login', { replace: true });
    }
  });

  onMount(() => {
    const unbind = bindThemeListeners();
    onCleanup(unbind);
  });

  const handleLogout = async () => {
    try {
      await auth.logout();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  return (
    <div class="flex min-h-screen flex-col bg-[var(--color-canvas)] text-[var(--color-text)]">
      <a href="#main-heading" class="skip-link visually-hidden">
        Skip to main content
      </a>

      <Show
        when={showShell()}
        fallback={
          <>
            <header class="surface-glass sticky top-0 z-30 border-b border-[var(--color-border)]">
              <div class="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <A
                  href="/"
                  class="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold tracking-tight text-[var(--color-text)]"
                >
                  <BrandMark withWordmark class="h-7 w-7 shrink-0" />
                </A>
                <div class="flex items-center gap-2">
                  <A
                    href="/health"
                    class="inline-flex min-h-10 items-center rounded-lg px-3 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]"
                  >
                    System Health
                  </A>
                  <ThemeToggle />
                </div>
              </div>
            </header>
            <main class="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
              <Show
                when={isStandalone()}
                fallback={
                  <div>
                    <h1 id="main-heading" tabindex="-1" class="visually-hidden">
                      Checking session
                    </h1>
                    <StateView
                      kind="loading"
                      title="Verifying session"
                      description="Checking your active Vibe Music session cookie with the backend."
                    />
                  </div>
                }
              >
                {props.children}
              </Show>
            </main>
          </>
        }
      >
        <div class="flex min-h-screen">
          {/* Desktop persistent sidebar */}
          <aside class="sticky top-0 hidden h-screen w-60 shrink-0 flex-col justify-between border-r border-[var(--color-border)] bg-[var(--color-surface)] p-4 md:flex">
            <div class="flex flex-col gap-6">
              <A
                href="/"
                class="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold tracking-tight text-[var(--color-text)]"
              >
                <BrandMark withWordmark class="h-7 w-7 shrink-0" />
              </A>

              <nav aria-label="Primary" class="flex flex-col gap-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <A
                      href={item.href}
                      end={item.end}
                      activeClass="bg-[var(--color-surface-subtle)] text-[var(--color-text)] font-medium"
                      inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]/60"
                      class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150"
                    >
                      <Icon class="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </A>
                  );
                })}
                <A
                  href="/queue"
                  activeClass="bg-[var(--color-surface-subtle)] text-[var(--color-text)] font-medium"
                  inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]/60"
                  class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150"
                >
                  <QueueIcon class="h-4 w-4 shrink-0" />
                  <span>Queue</span>
                </A>
              </nav>

              <nav aria-label="System" class="flex flex-col gap-1 border-t border-[var(--color-border)] pt-4">
                <A
                  href="/settings"
                  activeClass="bg-[var(--color-surface-subtle)] text-[var(--color-text)] font-medium"
                  inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]/60"
                  class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150"
                >
                  <SettingsIcon class="h-4 w-4 shrink-0" />
                  <span>Settings</span>
                </A>
                <A
                  href="/health"
                  activeClass="bg-[var(--color-surface-subtle)] text-[var(--color-text)] font-medium"
                  inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]/60"
                  class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150"
                >
                  <ActivityIcon class="h-4 w-4 shrink-0" />
                  <span>System Health</span>
                </A>
              </nav>
            </div>

            <div class={`flex flex-col gap-2 border-t border-[var(--color-border)] pt-3 ${player.currentTrack() ? 'pb-24' : ''}`}>
              <Show when={auth.user()}>
                {(u) => (
                  <div class="flex items-center justify-between gap-2 px-2 py-1 text-xs">
                    <span class="flex min-w-0 items-center gap-2 font-medium text-[var(--color-text)]">
                      <UserIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                      <span class="truncate">{u().username}</span>
                    </span>
                    <ThemeToggle />
                  </div>
                )}
              </Show>
              <Button
                variant="ghost"
                aria-label="Sign out"
                onClick={() => void handleLogout()}
                class="w-full justify-start px-3 text-xs"
              >
                <LogOutIcon class="h-4 w-4" />
                <span>Sign out</span>
              </Button>
            </div>
          </aside>

          {/* Main content column */}
          <div class="flex min-w-0 flex-1 flex-col">
            {/* Mobile compact top bar */}
            <header class="surface-glass sticky top-0 z-20 flex items-center justify-between border-b border-[var(--color-border)] px-4 py-2.5 md:hidden">
              <A href="/" class="inline-flex min-h-10 items-center">
                <BrandMark withWordmark class="h-6 w-6 shrink-0" />
              </A>
              <div class="flex items-center gap-1">
                <A
                  href="/settings"
                  aria-label="Settings"
                  class="touch-target inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <SettingsIcon class="h-4 w-4" />
                </A>
                <Button
                  variant="ghost"
                  aria-label="Sign out"
                  onClick={() => void handleLogout()}
                  class="px-2.5"
                >
                  <LogOutIcon class="h-4 w-4" />
                </Button>
              </div>
            </header>

            <main
              class={`mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8 ${
                player.currentTrack() ? 'pb-44 md:pb-28' : 'pb-28 md:pb-10'
              }`}
            >
              {props.children}
            </main>
          </div>
        </div>

        {/* Persistent audio player bar */}
        <PlayerBar />

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Mobile navigation"
          class="surface-glass safe-pb fixed right-0 bottom-0 left-0 z-30 border-t border-[var(--color-border)] md:hidden"
        >
          <ul class="grid h-16 grid-cols-5">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <li>
                  <A
                    href={item.href}
                    end={item.end}
                    activeClass="text-[var(--color-accent)] font-medium"
                    inactiveClass="text-[var(--color-text-muted)]"
                    class="flex h-full flex-col items-center justify-center gap-1 text-[11px]"
                  >
                    <Icon class="h-5 w-5" />
                    <span>{item.label}</span>
                  </A>
                </li>
              );
            })}
          </ul>
        </nav>
      </Show>

      <Show when={pwa.needRefresh()}>
        <div
          role="status"
          aria-live="polite"
          class={`surface-glass fixed right-4 left-4 z-40 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] px-4 py-3 shadow-lg ${
            showShell() && player.currentTrack()
              ? 'bottom-36 md:bottom-24'
              : showShell()
                ? 'bottom-20 md:bottom-4'
                : 'bottom-4'
          }`}
        >
          <p class="text-sm text-[var(--color-text)]">
            A new application shell update is ready.
          </p>
          <div class="flex items-center gap-2">
            <Button variant="ghost" onClick={pwa.dismissUpdate}>
              Dismiss
            </Button>
            <Button variant="primary" onClick={() => void pwa.updateServiceWorker()}>
              Reload
            </Button>
          </div>
        </div>
      </Show>
    </div>
  );
}
