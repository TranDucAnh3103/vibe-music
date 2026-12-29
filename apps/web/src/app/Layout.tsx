import { t, translateText } from '../lib/i18n';
import { For, Show, createEffect, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { A, useLocation, useNavigate } from '@solidjs/router';
import { bindThemeListeners } from '../lib/theme';
import { mobileNavigationPinned } from '../lib/mobileNavigationPreference';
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
import { SkeletonShell } from '../components/Skeleton';
import { ThemeToggle } from '../components/ThemeToggle';
import { useToast } from '../components/ToastContext';
import {
  ActivityIcon,
  DownloadIcon,
  HistoryIcon,
  ListIcon,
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
  UsersIcon,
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

const collectionLinks = [
  { href: '/saved', label: 'savedCollections', icon: HeartIcon },
  { href: '/history', label: 'history', icon: HistoryIcon },
  { href: '/downloads', label: 'downloads', icon: DownloadIcon },
  { href: '/shared-playlists', label: 'sharedPlaylists', icon: UsersIcon },
  { href: '/spoken', label: 'spokenLibrary', icon: ListMusicIcon },
] as const;

function CollectionLinks(props: { onNavigate?: () => void }) {
  return (
    <For each={collectionLinks}>{(item) => (
      <A
        href={item.href}
        onClick={() => props.onNavigate?.()}
        activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)]"
        inactiveClass="text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
        class="flex min-h-10 items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium"
      >
        <item.icon class="size-[18px] shrink-0" />
        <span>{t(item.label)}</span>
      </A>
    )}</For>
  );
}

export function Layout(props: LayoutProps) {
  const pwa = usePwaUpdate();
  const auth = useAuth();
  const player = usePlayer();
  const musicData = useMusicData();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [libraryMenuOpen, setLibraryMenuOpen] = createSignal(false);
  const [libFilter, setLibFilter] = createSignal<'all' | 'playlists' | 'favorites'>('all');
  const [globalQuery, setGlobalQuery] = createSignal('');
  const [newPlOpen, setNewPlOpen] = createSignal(false);
  const [newPlName, setNewPlName] = createSignal('');
  const [newPlBusy, setNewPlBusy] = createSignal(false);
  const [chromeStage, setChromeStage] = createSignal<ChromeStage>(0);
  const [mobileDock, setMobileDock] = createSignal<HTMLDivElement>();
  const [mobileDockHeight, setMobileDockHeight] = createSignal(0);
  const [edgeBackProgress, setEdgeBackProgress] = createSignal(0);
  const chromeMachine = createScrollChromeMachine(0);

  const resetChrome = () => {
    const y = typeof window !== 'undefined' ? window.scrollY : 0;
    setChromeStage(resetScrollChrome(chromeMachine, y));
  };

  createEffect(() => {
    if (mobileNavigationPinned()) resetChrome();
  });

  const isAuthPage = () => location.pathname === '/login' || location.pathname === '/register';
  const isStandalone = () =>
    isAuthPage() || (location.pathname === '/health' && auth.status() !== 'authenticated');
  const showShell = () => !isAuthPage() && auth.status() === 'authenticated';

  createEffect(() => {
    const dock = mobileDock();
    if (!showShell() || !dock || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setMobileDockHeight(dock.offsetHeight));
    observer.observe(dock, { box: 'border-box' });
    onCleanup(() => observer.disconnect());
  });

  createEffect(() => {
    if (
      auth.status() === 'unauthenticated' &&
      !isAuthPage() &&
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
    // Restore the mobile bottom navigation when navigating to a new route.
    void location.pathname;
    setLibraryMenuOpen(false);
    resetChrome();
  });

  onMount(() => {
    const unbind = bindThemeListeners();
    const desktopLayout = window.matchMedia('(min-width: 768px)');
    const closeMobileMenu = () => { if (desktopLayout.matches) setLibraryMenuOpen(false); };
    desktopLayout.addEventListener('change', closeMobileMenu);

    let touchActive = false;
    let edgeActive = false;
    let edgeLocked = false;
    let edgeStartX = 0;
    let edgeStartY = 0;
    let edgeLastDx = 0;
    const EDGE_ZONE_PX = 28;
    const EDGE_BACK_THRESHOLD_PX = 64;

    const resetEdgeBack = () => {
      edgeActive = false;
      edgeLocked = false;
      edgeLastDx = 0;
      if (edgeBackProgress() !== 0) setEdgeBackProgress(0);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768) return;
      touchActive = true;
      onChromeTouchStart(chromeMachine);

      const touch = e.touches[0];
      if (!touch) return;
      if (
        touch.clientX >= window.innerWidth - EDGE_ZONE_PX &&
        location.pathname !== '/' &&
        !isAuthPage() &&
        !document.querySelector('dialog[open], [role="menu"]') &&
        !(e.target instanceof Element && e.target.closest(
          'input, textarea, select, [role="slider"], .mobile-control-row, .compact-action-row, .shelf-track, .mobile-dock',
        ))
      ) {
        edgeActive = true;
        edgeLocked = false;
        edgeStartX = touch.clientX;
        edgeStartY = touch.clientY;
        edgeLastDx = 0;
      } else {
        resetEdgeBack();
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!edgeActive) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - edgeStartX;
      const dy = touch.clientY - edgeStartY;
      if (!edgeLocked) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          resetEdgeBack();
          return;
        }
        if (dx < -16 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          edgeLocked = true;
        } else {
          return;
        }
      }
      edgeLastDx = dx;
      const nextProgress = Math.max(0, Math.min(1, Math.abs(dx) / EDGE_BACK_THRESHOLD_PX));
      setEdgeBackProgress(nextProgress);
    };
    const onTouchEnd = () => {
      touchActive = false;
      if (edgeActive && edgeLocked && edgeLastDx <= -EDGE_BACK_THRESHOLD_PX) {
        try {
          navigator.vibrate?.(10);
        } catch {
          // Ignore browsers blocking haptics.
        }
        resetEdgeBack();
        if (window.history.length > 1) {
          window.history.back();
        } else {
          navigate('/', { replace: true });
        }
        return;
      }
      resetEdgeBack();
    };
    const onTouchCancel = () => {
      touchActive = false;
      resetEdgeBack();
    };
    const onScroll = () => {
      if (window.innerWidth >= 768 || mobileNavigationPinned()) {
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
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    onCleanup(() => {
      unbind();
      desktopLayout.removeEventListener('change', closeMobileMenu);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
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
      toast.showToast(t('uiCreated', [created.name]));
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
          {t('uiSkipToMainContent')}
        </a>

        <div
          class="relative z-10 flex min-h-screen flex-col md:h-[100dvh] md:min-h-0"
          style={{ '--mobile-dock-height': `${mobileDockHeight()}px` }}
        >
          <Show
            when={showShell()}
            fallback={
              <>
                <Show when={!isAuthPage()}>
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
                        {t('uiSystemHealth')}
                      </A>
                      <ThemeToggle />
                    </div>
                  </div>
                </header>
                </Show>
                <main class={isAuthPage() ? "flex min-h-0 flex-1 flex-col px-4 py-5 sm:px-8 sm:py-8 md:overflow-y-auto" : "mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-8 sm:px-6 sm:py-12 md:overflow-y-auto"}>
                  <Show
                    when={isStandalone()}
                    fallback={
                      <div>
                        <h1 id="main-heading" tabindex="-1" class="visually-hidden">
                          {t('uiCheckingSession')}
                        </h1>
                        <SkeletonShell label={t('uiVerifyingSession')} />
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
                    <nav aria-label={t('uiPrimary')} class="flex flex-col gap-0.5">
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
                              <span>{translateText(item.label)}</span>
                            </A>
                          );
                        }}
                      </For>
                    </nav>
                  </div>

                  <div class="glass-pane flex min-h-0 flex-1 flex-col gap-3 rounded-2xl p-3">
                    <div class="flex items-center justify-between gap-2 px-1">
                      <span class="text-sm font-semibold text-[var(--color-text)]">{t('uiYourLibrary')}</span>
                      <button
                        type="button"
                        aria-label={t('uiCreatePlaylist')}
                        title={t('uiCreatePlaylist')}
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
                            {translateText(chip.label)}
                          </button>
                        )}
                      </For>
                    </div>

                    <nav aria-label={t('uiYourLibrary')} class="app-shell-scroll -mx-1 flex flex-1 flex-col gap-1 px-1">
                      <div class="mb-1 grid shrink-0 gap-0.5 border-b border-[var(--color-glass-border)]/60 pb-2">
                        <CollectionLinks />
                      </div>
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
                            <span class="block truncate text-sm font-semibold">{t('uiFavorites')}</span>
                            <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                              {musicData.favorites().length}{' '}
                              {musicData.favorites().length === 1 ? t('uiTrack') : t('uiTracks2')}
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
                            <span class="block truncate text-sm font-semibold">{t('uiPlaylists')}</span>
                            <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                              {musicData.playlists().length}{' '}
                              {musicData.playlists().length === 1 ? t('uiPlaylist') : t('uiPlaylists2')}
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
                                  {pl.track_count} {pl.track_count === 1 ? t('uiTrack') : t('uiTracks2')}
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
                              {t('uiQueue')}
                            </span>
                            <span class="tabular-nums block truncate text-xs text-[var(--color-text-muted)]">
                              {player.queue().length} {t('uiQueued')}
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
                        <span>{t('settings')}</span>
                      </A>
                      <A
                        href="/health"
                        activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                        inactiveClass="text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-glass-subtle)]"
                        class="pressable flex min-h-9 items-center gap-1.5 rounded-xl px-2 text-xs font-medium"
                      >
                        <ActivityIcon class="h-4 w-4 shrink-0" />
                        <span>{t('uiHealth')}</span>
                      </A>
                      <button
                        type="button"
                        aria-label={t('uiKeyboardShortcuts')}
                        title={t('uiKeyboardShortcuts')}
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
                  <header class="glass-floating mobile-app-header sticky top-0 z-20 flex w-full items-center gap-2 rounded-t-none rounded-b-2xl border-t-0 px-3 pb-2.5 pt-[calc(.625rem+env(safe-area-inset-top,0px))] md:hidden">
                    <Button variant="ghost" size="icon"
                      aria-label={t('openLibraryMenu')} aria-haspopup="dialog"
                      aria-expanded={libraryMenuOpen()} onClick={() => setLibraryMenuOpen(true)}
                      class="!size-11 text-[var(--color-text-muted)]"
                    >
                      <ListIcon class="size-5" />
                    </Button>
                    <A href="/" class="inline-flex min-h-11 min-w-0 flex-1 items-center">
                      <BrandMark withWordmark class="size-7 shrink-0" />
                    </A>
                    <Button variant="ghost" size="icon" aria-label={t('uiQuickCommand')}
                      onClick={() => player.setCommandPaletteOpen(true)}
                      class="!size-11 text-[var(--color-text-muted)]"
                    >
                      <SearchIcon class="size-5" />
                    </Button>
                  </header>

                  {/* Desktop Sticky Global Top Bar */}
                  <header class="hidden items-center justify-between gap-4 border-b border-[var(--color-glass-border)]/55 px-5 py-3.5 md:flex">
                    <div class="flex min-w-0 flex-1 items-center gap-3">
                      <div class="hidden shrink-0 items-center gap-1.5 lg:flex">
                        <button
                          type="button"
                          aria-label={t('uiGoBack')}
                          onClick={() => window.history.back()}
                          class="glass-pill pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                        >
                          <ChevronLeftIcon class="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('uiGoForward')}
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
                          {t('uiQuickSearchMusicLibrary')}
                        </label>
                        <SearchIcon class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                        <input
                          id="global-search-input"
                          type="search"
                          value={globalQuery()}
                          onInput={(e) => setGlobalQuery(e.currentTarget.value)}
                          onKeyDown={handleGlobalSearchKeyDown}
                          placeholder={t('uiWhatDoYouWantToPlay')}
                          class="glass-pill h-9 w-full rounded-full pr-16 pl-10 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus-visible:bg-[var(--color-glass-floating)] focus-visible:outline-[var(--color-accent)]"
                        />
                        <button
                          type="button"
                          aria-label={t('uiOpenCommandPalette')}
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
                        aria-label={t('uiSignOut')}
                        onClick={() => void handleLogout()}
                        class="min-h-9 px-2.5 text-xs"
                      >
                        <LogOutIcon class="h-4 w-4" />
                        <span class="hidden xl:inline">{t('uiSignOut')}</span>
                      </Button>
                    </div>
                  </header>

                  <main
                    class="app-stage-content min-w-0 flex-1 px-4 py-5 sm:px-6 md:overflow-y-auto md:overscroll-y-contain md:[scrollbar-gutter:stable] md:pb-6"
                    data-player={!!player.currentTrack()}
                  >
                    {props.children}
                  </main>
                </div>

                {/* RIGHT PANEL: 3-Tab Now Playing / Queue / Recent */}
                <NowPlayingSidebar />
              </div>

              <div class="mobile-dock shrink-0" ref={setMobileDock}>
                <PlayerBar />
                <div
                  class="mobile-dock-nav md:hidden"
                  data-hidden={chromeStage() >= 1}
                  inert={chromeStage() >= 1}
                >
                  <nav aria-label={t('uiMobileNavigation')} class="glass-floating rounded-2xl">
                    <ul class="grid min-h-14 grid-cols-5 px-1 py-1">
                      <For each={mobileNav}>
                        {(item) => {
                          const Icon = item.icon;
                          return (
                            <li class="flex min-w-0 items-center justify-center">
                              <A
                                href={item.href}
                                end={item.end}
                                activeClass="bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                                inactiveClass="text-[var(--color-text-muted)]"
                                class="pressable flex h-12 w-full min-w-0 max-w-16 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[11px]"
                              >
                                <Icon class="h-[18px] w-[18px]" />
                                <span class="max-w-full truncate">{translateText(item.label)}</span>
                              </A>
                            </li>
                          );
                        }}
                      </For>
                    </ul>
                  </nav>
                </div>

                <Show when={chromeStage() === 2}>
                  <button
                    type="button"
                    aria-label={t('uiScrollToTopAndShowNavigation')}
                    title={t('uiBackToTop')}
                    onClick={handleScrollToTop}
                    class="glass-floating chrome-fab pressable absolute right-0 bottom-[calc(100%+0.5rem)] inline-flex size-11 cursor-pointer items-center justify-center rounded-full shadow-[var(--color-shadow-lg)] md:hidden"
                  >
                    <ArrowUpIcon class="h-5 w-5" />
                  </button>
                </Show>
              </div>
            </div>

            <ModalDialog open={libraryMenuOpen()} title={t('uiYourLibrary')}
              onClose={() => setLibraryMenuOpen(false)} class="mobile-library-drawer">
              <nav class="grid gap-1" aria-label={t('uiYourLibrary')}>
                <CollectionLinks onNavigate={() => setLibraryMenuOpen(false)} />
                <A href="/import" onClick={() => setLibraryMenuOpen(false)} class="flex min-h-11 items-center gap-2.5 rounded-xl px-2.5 hover:bg-[var(--color-glass-subtle)]">
                  <UploadIcon class="size-[18px]" /> {t('uiImport')}
                </A>
                <A href="/settings" onClick={() => setLibraryMenuOpen(false)} class="flex min-h-11 items-center gap-2.5 rounded-xl px-2.5 hover:bg-[var(--color-glass-subtle)]">
                  <SettingsIcon class="size-[18px]" /> {t('settings')}
                </A>
              </nav>
              <div class="mobile-control-row flex items-center gap-2 border-t border-[var(--color-glass-border)] pt-3">
                <ThemeToggle />
                <Button variant="ghost" size="sm" onClick={() => {
                  setLibraryMenuOpen(false);
                  void handleLogout();
                }}>
                  <LogOutIcon class="size-4" /> {t('uiSignOut')}
                </Button>
              </div>
            </ModalDialog>

            <CommandPalette />
            <ShortcutsDialog />

            <ModalDialog
              open={newPlOpen()}
              title={t('uiCreatePlaylist')}
              onClose={() => {
                setNewPlName('');
                setNewPlOpen(false);
              }}
            >
              <form onSubmit={(e) => void handleCreatePlaylistInline(e)} class="flex flex-col gap-4">
                <div class="flex flex-col gap-1.5">
                  <label for="sidebar-pl-name" class="text-sm font-medium text-[var(--color-text)]">
                    {t('uiPlaylistName')}
                  </label>
                  <input
                    id="sidebar-pl-name"
                    type="text"
                    required
                    autofocus
                    maxlength={120}
                    value={newPlName()}
                    onInput={(e) => setNewPlName(e.currentTarget.value)}
                    placeholder={t('uiMyMix')}
                    class="form-input"
                  />
                </div>
                <div class="mobile-control-row flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setNewPlOpen(false)}>
                    {t('cancel')}
                  </Button>
                  <Button type="submit" variant="primary" disabled={newPlBusy() || !newPlName().trim()}>
                    {t('uiCreatePlaylist')}
                  </Button>
                </div>
              </form>
            </ModalDialog>
          </Show>

          <Show when={edgeBackProgress() > 0}>
            <div
              aria-hidden="true"
              data-armed={edgeBackProgress() >= 1 ? 'true' : 'false'}
              style={{
                transform: `translate3d(${Math.round((1 - edgeBackProgress()) * 28)}px, -50%, 0) scale(${0.86 + edgeBackProgress() * 0.14})`,
                opacity: Math.min(1, edgeBackProgress() * 1.15),
              }}
              class="edge-back-indicator glass-floating pointer-events-none fixed top-1/2 right-2 z-50 inline-flex h-12 w-10 items-center justify-center rounded-full text-[var(--color-text)] md:hidden"
            >
              <ChevronLeftIcon class="h-5 w-5" />
            </div>
          </Show>

          <Show when={pwa.needRefresh()}>
            <div
              role="status"
              aria-live="polite"
              data-shell={showShell()}
              data-fab={showShell() && chromeStage() === 2}
              class={`glass-floating pwa-update-notice fixed right-4 left-4 z-40 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 ${
                showShell() && player.currentTrack() ? 'md:bottom-24' : 'md:bottom-4'
              }`}
            >
              <p class="text-sm text-[var(--color-text)]">
                {t('uiANewApplicationShellUpdateIsReady')}
              </p>
              <div class="mobile-control-row flex items-center gap-2">
                <Button variant="ghost" onClick={pwa.dismissUpdate}>
                  {t('uiDismiss')}
                </Button>
                <Button variant="primary" onClick={() => void pwa.updateServiceWorker()}>
                  {t('uiReload')}
                </Button>
              </div>
            </div>
          </Show>
        </div>
      </div>
    </TrackMenuProvider>
  );
}
