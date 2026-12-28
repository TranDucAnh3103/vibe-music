import { For, Show, createEffect, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { A, useLocation, useNavigate } from '@solidjs/router';
import { bindThemeListeners } from '../lib/theme';
import {
  createScrollChromeMachine,
  onChromeTouchStart,
  resetScrollChrome,
  stepScrollChrome,
  type ChromeStage,
} from '../lib/scrollChrome';
import { usePwaUpdate } from '../lib/pwa';
import { useAuth } from '../features/auth/authContext';
import { CommandPalette } from '../features/library/CommandPalette';
import { coverArtUrl } from '../features/library/libraryApi';
import { useMusicData } from '../features/library/musicDataContext';
import { TrackMenuProvider } from '../features/library/TrackContextMenu';
import { NowPlayingSidebar } from '../features/player/NowPlayingSidebar';
import { PlayerBar } from '../features/player/PlayerBar';
import { usePlayer } from '../features/player/playerContext';
import { ShortcutsDialog } from '../features/player/ShortcutsDialog';
import { BrandMark } from '../components/BrandMark';
import { Button } from '../components/Button';
import { CoverArt } from '../components/CoverArt';
import { ModalDialog } from '../components/ModalDialog';
import { StateView } from '../components/StateView';
import { ThemeToggle } from '../components/ThemeToggle';
import { useToast } from '../components/ToastContext';
import {
  ActivityIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HeartFilledIcon,
  HeartIcon,
  HomeIcon,
  KeyboardIcon,
  LibraryIcon,
  ListMusicIcon,
  LogOutIcon,
  PlusIcon,
  QueueIcon,
  SearchIcon,
  SettingsIcon,
  UploadIcon,
  UserIcon,
} from '../components/Icons';

export interface LayoutProps {
  children?: JSX.Element;
}

const primaryNav = [
  { href: '/', label: 'Home', end: true, icon: HomeIcon },
  { href: '/search', label: 'Search', end: false, icon: SearchIcon },
  { href: '/library', label: 'Library', end: false, icon: LibraryIcon },
  { href: '/import', label: 'Import', end: false, icon: UploadIcon },
] as const;

const mobileNav = [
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
  const musicData = useMusicData();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [libFilter, setLibFilter] = createSignal<'all' | 'playlists' | 'favorites'>('all');
  const [globalQuery, setGlobalQuery] = createSignal('');
  const [newPlOpen, setNewPlOpen] = createSignal(false);
  const [newPlName, setNewPlName] = createSignal('');
  const [newPlBusy, setNewPlBusy] = createSignal(false);
  const [chromeStage, setChromeStage] = createSignal<ChromeStage>(0);
  const chromeMachine = createScrollChromeMachine(0);

  const resetChrome = () => {
    const y = typeof window !== 'undefined' ? window.scrollY : 0;
    setChromeStage(resetScrollChrome(chromeMachine, y));
  };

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

  createEffect(() => {
    if (location.pathname === '/search') {
      const q = new URLSearchParams(location.search).get('q') ?? '';
      setGlobalQuery(q);
    }
    // Always restore mobile header & bottom nav when navigating to a new route.
    void location.pathname;
    resetChrome();
  });

  onMount(() => {
    const unbind = bindThemeListeners();

    let touchActive = false;
    const onTouchStart = () => {
      if (window.innerWidth >= 768) return;
      touchActive = true;
      onChromeTouchStart(chromeMachine);
    };
    const onTouchEnd = () => {
      touchActive = false;
    };
    const onScroll = () => {
      if (window.innerWidth >= 768) {
        if (chromeStage() !== 0) resetChrome();
        return;
      }
      const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const next = stepScrollChrome(chromeMachine, {
        scrollY: window.scrollY,
        maxScrollY,
        nowMs: performance.now(),
        isTouchActive: touchActive,
      });
      if (next !== chromeStage()) setChromeStage(next);
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    onCleanup(() => {
      unbind();
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('scroll', onScroll);
    });
  });

  const handleScrollToTop = () => {
    resetChrome();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  };

  const handleLogout = async () => {
    try {
      await auth.logout();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  const handleGlobalSearchSubmit = (e: SubmitEvent) => {
    e.preventDefault();
    const q = globalQuery().trim();
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  const handleGlobalSearchKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) {
      e.preventDefault();
    }
  };

  const handleCreatePlaylistInline = async (e: SubmitEvent) => {
    e.preventDefault();
    const name = newPlName().trim();
    if (!name) return;
    setNewPlBusy(true);
    try {
      const created = await musicData.quickCreatePlaylist(name);
      setNewPlName('');
      setNewPlOpen(false);
      toast.showToast(`Created "${created.name}"`);
      navigate(`/playlists/${encodeURIComponent(created.id)}`);
    } catch {
      toast.showToast({ message: 'Failed to create playlist.', tone: 'error' });
    } finally {
      setNewPlBusy(false);
    }
  };

  return (
    <TrackMenuProvider>
      <div class="relative flex min-h-screen flex-col text-[var(--color-text)] md:h-[100dvh] md:overflow-hidden">
        {/* Non-interactive sunlit / twilight wash + dynamic cover tint */}
        <div class="app-backdrop" aria-hidden="true" />

        <a href="#main-heading" class="skip-link visually-hidden">
          Skip to main content
        </a>

        <div class="relative z-10 flex min-h-screen flex-col md:h-[100dvh] md:min-h-0">
          <Show
            when={showShell()}
            fallback={
              <>
                <header class="glass-floating sticky top-3 z-30 mx-3 mt-3 rounded-2xl sm:mx-6">
                  <div class="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
                    <A
                      href="/"
                      class="inline-flex min-h-10 items-center rounded-full px-1 text-sm font-semibold tracking-tight text-[var(--color-text)]"
                    >
                      <BrandMark withWordmark class="h-7 w-7 shrink-0" />
                    </A>
                    <div class="flex items-center gap-2">
                      <A
                        href="/health"
                        class="inline-flex min-h-9 items-center rounded-full px-3 text-sm font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        System Health
                      </A>
                      <ThemeToggle />
                    </div>
                  </div>
                </header>
                <main class="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-8 sm:px-6 sm:py-12 md:overflow-y-auto">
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
            {/* Spotify-inspired 3-pane Liquid Glass Bento Shell */}
            <div class="flex min-h-screen flex-col md:h-[100dvh] md:min-h-0 md:gap-2.5 md:p-2.5">
              <div class="flex flex-1 flex-col md:min-h-0 md:flex-row md:gap-2.5">
                {/* LEFT RAIL: Compact Nav + Your Library */}
                <aside class="hidden shrink-0 flex-col gap-2.5 md:flex md:w-64 lg:w-[272px]">
                  <div class="glass-pane flex flex-col gap-3 rounded-2xl p-3">
                    <A
                      href="/"
                      class="inline-flex min-h-10 items-center rounded-full px-2 text-sm font-semibold tracking-tight text-[var(--color-text)]"
                    >
                      <BrandMark withWordmark class="h-7 w-7 shrink-0" />
                    </A>
                    <nav aria-label="Primary" class="flex flex-col gap-0.5">
                      <For each={primaryNav}>
                        {(item) => {
                          const Icon = item.icon;
                          return (
                            <A
                              href={item.href}
                              end={item.end}
                              activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold shadow-[inset_0_1px_0_var(--color-glass-specular)]"
                              inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                              class="pressable flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm"
                            >
                              <Icon class="h-4.5 w-4.5 shrink-0" />
                              <span>{item.label}</span>
                            </A>
                          );
                        }}
                      </For>
                    </nav>
                  </div>

                  <div class="glass-pane flex min-h-0 flex-1 flex-col gap-3 rounded-2xl p-3">
                    <div class="flex items-center justify-between gap-2 px-1">
                      <span class="text-sm font-semibold text-[var(--color-text)]">Your Library</span>
                      <button
                        type="button"
                        aria-label="Create playlist"
                        title="Create playlist"
                        onClick={() => setNewPlOpen(true)}
                        class="pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        <PlusIcon class="h-4 w-4" />
                      </button>
                    </div>

                    <div class="flex items-center gap-1.5">
                      <For
                        each={[
                          { id: 'all', label: 'All' },
                          { id: 'playlists', label: 'Playlists' },
                          { id: 'favorites', label: 'Liked' },
                        ] as const}
                      >
                        {(chip) => (
                          <button
                            type="button"
                            aria-pressed={libFilter() === chip.id}
                            onClick={() => setLibFilter(chip.id)}
                            class={`pressable cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium ${
                              libFilter() === chip.id
                                ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                                : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            {chip.label}
                          </button>
                        )}
                      </For>
                    </div>

                    <nav aria-label="Your library" class="app-shell-scroll -mx-1 flex flex-1 flex-col gap-1 px-1">
                      <Show when={libFilter() !== 'playlists'}>
                        <A
                          href="/favorites"
                          activeClass="bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                          inactiveClass="hover:bg-[var(--color-glass-subtle)] text-[var(--color-text)]"
                          class="pressable flex items-center gap-3 rounded-xl p-2"
                        >
                          <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-warm)]/18 text-[var(--color-accent-warm)]">
                            <HeartFilledIcon class="h-4.5 w-4.5" />
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm font-semibold">Favorites</span>
                            <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                              {musicData.favorites().length}{' '}
                              {musicData.favorites().length === 1 ? 'track' : 'tracks'}
                            </span>
                          </span>
                        </A>
                      </Show>

                      <Show when={libFilter() !== 'favorites'}>
                        <A
                          href="/playlists"
                          end
                          activeClass="bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                          inactiveClass="hover:bg-[var(--color-glass-subtle)] text-[var(--color-text)]"
                          class="pressable flex items-center gap-3 rounded-xl p-2"
                        >
                          <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent)]">
                            <ListMusicIcon class="h-4.5 w-4.5" />
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm font-semibold">Playlists</span>
                            <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                              {musicData.playlists().length}{' '}
                              {musicData.playlists().length === 1 ? 'playlist' : 'playlists'}
                            </span>
                          </span>
                        </A>

                        <For each={musicData.playlists()}>
                          {(pl) => (
                            <A
                              href={`/playlists/${encodeURIComponent(pl.id)}`}
                              activeClass="bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                              inactiveClass="hover:bg-[var(--color-glass-subtle)] text-[var(--color-text)]"
                              class="pressable flex items-center gap-3 rounded-xl p-2"
                            >
                              <CoverArt
                                src={coverArtUrl(pl.cover_art_id, 128)}
                                alt={pl.name}
                                size={40}
                                class="h-10 w-10 rounded-lg"
                              />
                              <span class="min-w-0 flex-1">
                                <span class="block truncate text-sm font-medium">{pl.name}</span>
                                <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                                  {pl.track_count} {pl.track_count === 1 ? 'track' : 'tracks'}
                                </span>
                              </span>
                            </A>
                          )}
                        </For>
                      </Show>

                      <Show when={libFilter() === 'all'}>
                        <A
                          href="/queue"
                          activeClass="bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                          inactiveClass="hover:bg-[var(--color-glass-subtle)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                          class="pressable mt-1 flex items-center gap-3 rounded-xl p-2"
                        >
                          <span class="glass-pill inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-muted)]">
                            <QueueIcon class="h-4.5 w-4.5" />
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm font-medium text-[var(--color-text)]">
                              Queue
                            </span>
                            <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                              {player.queue().length} queued
                            </span>
                          </span>
                        </A>
                      </Show>
                    </nav>

                    {/* Footer links + Keyboard shortcuts trigger */}
                    <div class="flex items-center gap-1 border-t border-[var(--color-glass-border)]/60 pt-2.5">
                      <A
                        href="/settings"
                        activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                        inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                        class="pressable flex min-h-9 flex-1 items-center gap-1.5 rounded-xl px-2 text-xs font-medium"
                      >
                        <SettingsIcon class="h-4 w-4 shrink-0" />
                        <span>Settings</span>
                      </A>
                      <A
                        href="/health"
                        activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                        inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                        class="pressable flex min-h-9 items-center gap-1.5 rounded-xl px-2 text-xs font-medium"
                      >
                        <ActivityIcon class="h-4 w-4 shrink-0" />
                        <span>Health</span>
                      </A>
                      <button
                        type="button"
                        aria-label="Keyboard shortcuts"
                        title="Keyboard shortcuts (?)"
                        onClick={() => player.setShortcutsOpen(true)}
                        class="pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        <KeyboardIcon class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </aside>

                {/* CENTER MAIN STAGE */}
                <div class="flex min-w-0 flex-1 flex-col md:glass-pane md:overflow-hidden md:rounded-2xl">
                  {/* Mobile Floating Glass Top Bar — uniform 36px icon buttons & hides on 2nd swipe up */}
                  <header
                    data-hidden={chromeStage() === 2 ? 'true' : 'false'}
                    class="glass-floating chrome-header sticky top-2.5 z-20 mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-2xl px-3 py-1.5 md:hidden"
                  >
                    <A href="/" class="inline-flex min-h-9 min-w-0 shrink items-center">
                      <BrandMark withWordmark class="h-6 w-6 shrink-0" />
                    </A>
                    <div class="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label="Quick command"
                        onClick={() => player.setCommandPaletteOpen(true)}
                        class="pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        <SearchIcon class="h-4 w-4" />
                      </button>
                      <A
                        href="/import"
                        aria-label="Import music"
                        class="pressable inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        <UploadIcon class="h-4 w-4" />
                      </A>
                      <ThemeToggle compact />
                      <A
                        href="/settings"
                        aria-label="Settings"
                        class="pressable inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
                      >
                        <SettingsIcon class="h-4 w-4" />
                      </A>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Sign out"
                        onClick={() => void handleLogout()}
                        class="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                      >
                        <LogOutIcon class="h-4 w-4" />
                      </Button>
                    </div>
                  </header>

                  {/* Desktop Sticky Global Top Bar */}
                  <header class="hidden items-center justify-between gap-4 border-b border-[var(--color-glass-border)]/55 px-5 py-2.5 md:flex">
                    <div class="flex min-w-0 flex-1 items-center gap-3">
                      <div class="hidden shrink-0 items-center gap-1.5 lg:flex">
                        <button
                          type="button"
                          aria-label="Go back"
                          onClick={() => window.history.back()}
                          class="glass-pill pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                        >
                          <ChevronLeftIcon class="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Go forward"
                          onClick={() => window.history.forward()}
                          class="glass-pill pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                        >
                          <ChevronRightIcon class="h-4 w-4" />
                        </button>
                      </div>

                      <form
                        role="search"
                        onSubmit={handleGlobalSearchSubmit}
                        class="relative min-w-[140px] max-w-md flex-1"
                      >
                        <label for="global-search-input" class="visually-hidden">
                          Quick search music library
                        </label>
                        <SearchIcon class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                        <input
                          id="global-search-input"
                          type="search"
                          value={globalQuery()}
                          onInput={(e) => setGlobalQuery(e.currentTarget.value)}
                          onKeyDown={handleGlobalSearchKeyDown}
                          placeholder="What do you want to play?"
                          class="glass-pill h-9 w-full rounded-full pr-16 pl-10 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus-visible:bg-[var(--color-glass-floating)] focus-visible:outline-[var(--color-accent)]"
                        />
                        <button
                          type="button"
                          aria-label="Open command palette"
                          onClick={() => player.setCommandPaletteOpen(true)}
                          class="kbd-pill pressable absolute top-1/2 right-2 hidden -translate-y-1/2 cursor-pointer lg:inline-flex"
                        >
                          Ctrl K
                        </button>
                      </form>
                    </div>

                    <div class="flex shrink-0 items-center gap-2">
                      <ThemeToggle />
                      <Show when={auth.user()}>
                        {(u) => (
                          <A
                            href="/settings"
                            class="glass-pill pressable inline-flex h-9 items-center gap-2 rounded-full px-3 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                          >
                            <UserIcon class="h-3.5 w-3.5 text-[var(--color-accent)]" />
                            <span class="hidden max-w-28 truncate lg:inline">{u().username}</span>
                          </A>
                        )}
                      </Show>
                      <Button
                        variant="ghost"
                        aria-label="Sign out"
                        onClick={() => void handleLogout()}
                        class="min-h-9 px-2.5 text-xs"
                      >
                        <LogOutIcon class="h-4 w-4" />
                        <span class="hidden xl:inline">Sign out</span>
                      </Button>
                    </div>
                  </header>

                  <main
                    class={`flex-1 px-4 py-5 sm:px-6 md:overflow-y-auto md:overscroll-y-contain md:[scrollbar-gutter:stable] md:py-5 ${
                      player.currentTrack() ? 'pb-48 md:pb-6' : 'pb-28 md:pb-6'
                    }`}
                  >
                    {props.children}
                  </main>
                </div>

                {/* RIGHT PANEL: 3-Tab Now Playing / Queue / Recent */}
                <NowPlayingSidebar />
              </div>

              <PlayerBar navHidden={chromeStage() >= 1} />
            </div>

            {/* Mobile floating glass bottom navigation dock — hides on 1st swipe up */}
            <nav
              aria-label="Mobile navigation"
              data-hidden={chromeStage() >= 1 ? 'true' : 'false'}
              class="glass-floating chrome-nav safe-pb fixed right-3 bottom-2.5 left-3 z-30 rounded-2xl md:hidden"
            >
              <ul class="grid h-16 grid-cols-5 px-1">
                <For each={mobileNav}>
                  {(item) => {
                    const Icon = item.icon;
                    return (
                      <li class="flex items-center justify-center">
                        <A
                          href={item.href}
                          end={item.end}
                          activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                          inactiveClass="text-[var(--color-text-muted)]"
                          class="pressable flex h-12 w-full max-w-16 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px]"
                        >
                          <Icon class="h-[18px] w-[18px]" />
                          <span>{item.label}</span>
                        </A>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </nav>

            {/* Mobile Scroll-to-Top FAB — visible only when BOTH header & nav are hidden */}
            <Show when={chromeStage() === 2}>
              <button
                type="button"
                aria-label="Scroll to top and show navigation"
                title="Back to top"
                onClick={handleScrollToTop}
                class={`glass-floating chrome-fab pressable fixed right-3.5 z-40 inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-[var(--color-shadow-lg)] md:hidden ${
                  player.currentTrack()
                    ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))]'
                    : 'bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]'
                }`}
              >
                <ArrowUpIcon class="h-5 w-5" />
              </button>
            </Show>

            <CommandPalette />
            <ShortcutsDialog />

            <ModalDialog
              open={newPlOpen()}
              title="Create playlist"
              onClose={() => {
                setNewPlName('');
                setNewPlOpen(false);
              }}
            >
              <form onSubmit={(e) => void handleCreatePlaylistInline(e)} class="flex flex-col gap-4">
                <div class="flex flex-col gap-1.5">
                  <label for="sidebar-pl-name" class="text-sm font-medium text-[var(--color-text)]">
                    Playlist name
                  </label>
                  <input
                    id="sidebar-pl-name"
                    type="text"
                    required
                    autofocus
                    maxlength={120}
                    value={newPlName()}
                    onInput={(e) => setNewPlName(e.currentTarget.value)}
                    placeholder="My mix"
                    class="form-input"
                  />
                </div>
                <div class="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setNewPlOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={newPlBusy() || !newPlName().trim()}>
                    Create playlist
                  </Button>
                </div>
              </form>
            </ModalDialog>
          </Show>

          <Show when={pwa.needRefresh()}>
            <div
              role="status"
              aria-live="polite"
              class={`glass-floating fixed right-4 left-4 z-40 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 ${
                showShell() && player.currentTrack()
                  ? 'bottom-44 md:bottom-24'
                  : showShell()
                    ? 'bottom-24 md:bottom-4'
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
      </div>
    </TrackMenuProvider>
  );
}
