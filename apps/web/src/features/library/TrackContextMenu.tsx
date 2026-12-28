import {
  Show,
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  useContext,
  type JSX,
} from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { useToast } from '../../components/ToastContext';
import {
  CopyIcon,
  DiscIcon,
  HeartFilledIcon,
  HeartIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
  RadioIcon,
} from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { AddToPlaylistDialog } from '../playlists/AddToPlaylistDialog';
import { searchLibrary } from './libraryApi';
import { useMusicData } from './musicDataContext';

interface MenuState {
  track: PlayableTrack;
  queueContext?: PlayableTrack[] | undefined;
  x: number;
  y: number;
}

export interface TrackMenuContextValue {
  openTrackMenu: (
    track: PlayableTrack,
    position: { x: number; y: number },
    queueContext?: PlayableTrack[],
  ) => void;
  openAddToPlaylist: (track: PlayableTrack) => void;
}

const TrackMenuContext = createContext<TrackMenuContextValue>();

/**
 * Global Liquid Glass track context menu opened via right-click or "..." overflow button.
 * Supports full keyboard navigation (ArrowUp/Down/Home/End/Escape), viewport clamping,
 * and outside-click dismissal.
 */
export function TrackMenuProvider(props: { children: JSX.Element }) {
  const player = usePlayer();
  const musicData = useMusicData();
  const toast = useToast();
  const navigate = useNavigate();

  const [menu, setMenu] = createSignal<MenuState | null>(null);
  const [playlistTarget, setPlaylistTarget] = createSignal<PlayableTrack | null>(null);
  let menuRef: HTMLDivElement | undefined;

  const close = () => setMenu(null);

  const openTrackMenu = (
    track: PlayableTrack,
    position: { x: number; y: number },
    queueContext?: PlayableTrack[],
  ) => {
    const menuW = 228;
    const menuH = 310;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const x = Math.max(8, Math.min(position.x, vw - menuW - 8));
    const y = Math.max(8, Math.min(position.y, vh - menuH - 8));
    setMenu({ track, queueContext, x, y });
  };

  createEffect(() => {
    if (!menu()) return;
    // Focus first item once mounted for keyboard parity.
    window.setTimeout(() => {
      menuRef?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    }, 0);

    const onDown = (e: MouseEvent) => {
      if (menuRef && !menuRef.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (!menuRef) return;
      const items = Array.from(menuRef.querySelectorAll<HTMLButtonElement>('button'));
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    const openedAt = performance.now();
    const onScroll = () => {
      // Ignore immediate scroll-into-view jitter triggered when opening/focusing the menu.
      if (performance.now() - openedAt < 180) return;
      close();
    };

    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    onCleanup(() => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    });
  });

  const handleCopy = async (track: PlayableTrack) => {
    const text = `${track.title} — ${track.artist || 'Unknown artist'}${
      track.album ? ` (${track.album})` : ''
    }`;
    try {
      await navigator.clipboard.writeText(text);
      toast.showToast('Copied track info');
    } catch {
      toast.showToast({ message: 'Clipboard unavailable', tone: 'warn' });
    }
    close();
  };

  const handleTrackRadio = async (track: PlayableTrack) => {
    close();
    const seedQuery = track.artist || track.title;
    try {
      const res = await searchLibrary(seedQuery, 15);
      const radio: PlayableTrack[] = [track];
      const seen = new Set([track.id]);
      for (const tr of res.tracks) {
        if (seen.has(tr.id)) continue;
        seen.add(tr.id);
        radio.push({
          id: tr.id,
          title: tr.title,
          artist: tr.artist,
          album: tr.album,
          album_id: tr.album_id,
          cover_art_id: tr.cover_art_id,
          duration_sec: tr.duration_sec,
        });
        if (radio.length >= 12) break;
      }
      player.playTrack(track, radio);
      toast.showToast(`Started radio from "${track.title}" (${radio.length} tracks)`);
    } catch {
      player.playTrack(track);
      toast.showToast({ message: 'Could not expand radio queue right now.', tone: 'warn' });
    }
  };

  return (
    <TrackMenuContext.Provider
      value={{
        openTrackMenu,
        openAddToPlaylist: (tr) => setPlaylistTarget(tr),
      }}
    >
      {props.children}

      <Show when={menu()}>
        {(m) => {
          const liked = () => musicData.isFavorite(m().track.id);
          return (
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for ${m().track.title}`}
              class="context-menu glass-floating fixed flex flex-col gap-0.5 text-sm text-[var(--color-text)]"
              style={{ left: `${m().x}px`, top: `${m().y}px` }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  player.playTrack(m().track, m().queueContext);
                  close();
                }}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <PlayIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                <span>Play now</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  player.playNext(m().track);
                  toast.showToast(`Playing "${m().track.title}" next`);
                  close();
                }}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <QueueIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                <span>Play next</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  player.addToQueue(m().track);
                  toast.showToast(`Added "${m().track.title}" to queue`);
                  close();
                }}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <PlusIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                <span>Add to queue</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => void handleTrackRadio(m().track)}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <RadioIcon class="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                <span>Start track radio</span>
              </button>

              <hr aria-hidden="true" class="my-1 border-[var(--color-glass-border)]/70" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void musicData.toggleFavorite({
                    track_id: m().track.id,
                    title: m().track.title,
                    artist: m().track.artist,
                    album: m().track.album,
                    album_id: m().track.album_id,
                    cover_art_id: m().track.cover_art_id,
                    duration_sec: m().track.duration_sec,
                  });
                  close();
                }}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <Show
                  when={liked()}
                  fallback={<HeartIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />}
                >
                  <HeartFilledIcon class="h-4 w-4 shrink-0 text-[var(--color-accent-warm)]" />
                </Show>
                <span>{liked() ? 'Remove from Favorites' : 'Save to Favorites'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const tr = m().track;
                  close();
                  setPlaylistTarget(tr);
                }}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <PlusIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                <span>Add to playlist…</span>
              </button>

              <hr aria-hidden="true" class="my-1 border-[var(--color-glass-border)]/70" />

              <Show when={m().track.album_id}>
                {(alId) => (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      navigate(`/albums/${encodeURIComponent(alId())}`);
                    }}
                    class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
                  >
                    <DiscIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                    <span>Go to album</span>
                  </button>
                )}
              </Show>

              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopy(m().track)}
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--color-glass-subtle)] focus-visible:bg-[var(--color-glass-subtle)]"
              >
                <CopyIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                <span>Copy track info</span>
              </button>
            </div>
          );
        }}
      </Show>

      <AddToPlaylistDialog track={playlistTarget()} onClose={() => setPlaylistTarget(null)} />
    </TrackMenuContext.Provider>
  );
}

export function useTrackMenu(): TrackMenuContextValue {
  const ctx = useContext(TrackMenuContext);
  if (!ctx) {
    throw new Error('useTrackMenu must be used inside <TrackMenuProvider>.');
  }
  return ctx;
}
