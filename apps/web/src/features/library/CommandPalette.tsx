import { t } from '../../lib/i18n';
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { toggleTheme } from '../../lib/theme';
import { CoverArt } from '../../components/CoverArt';
import { ModalDialog } from '../../components/ModalDialog';
import {
  DiscIcon,
  HeartFilledIcon,
  KeyboardIcon,
  ListMusicIcon,
  MoonIcon,
  PlayIcon,
  QueueIcon,
  SearchIcon,
  TimerIcon,
  UploadIcon,
  UserIcon,
} from '../../components/Icons';
import { usePlayer } from '../player/playerContext';
import type { PlayableTrack } from '../player/playerTypes';
import { metadataText, coverArtUrl, searchLibrary, type SearchResult } from './libraryApi';
import { useMusicData } from './musicDataContext';

interface PaletteItem {
  id: string;
  label: string;
  subtitle: string;
  group: string;
  coverArtId?: string | undefined;
  isFav?: boolean;
  icon:
    | 'play'
    | 'album'
    | 'artist'
    | 'playlist'
    | 'heart'
    | 'queue'
    | 'theme'
    | 'timer'
    | 'keys'
    | 'import';
  run: () => void;
}

/**
 * Spotlight Command Palette (Ctrl+K / Cmd+K / "/") for instant track switching,
 * album/artist/playlist jump, and quick player actions.
 */
export function CommandPalette() {
  const player = usePlayer();
  const musicData = useMusicData();
  const navigate = useNavigate();

  const [query, setQuery] = createSignal('');
  const [results, setResults] = createSignal<SearchResult | null>(null);
  const [activeIndex, setActiveIndex] = createSignal(0);
  const [searching, setSearching] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inputRef: HTMLInputElement | undefined;

  const close = () => {
    player.setCommandPaletteOpen(false);
    setQuery('');
    setResults(null);
    setActiveIndex(0);
  };

  createEffect(() => {
    if (player.commandPaletteOpen()) {
      window.setTimeout(() => inputRef?.focus(), 20);
    }
  });

  onCleanup(() => {
    if (timer) clearTimeout(timer);
  });

  const handleInput = (val: string) => {
    setQuery(val);
    setActiveIndex(0);
    if (timer) clearTimeout(timer);
    const trimmed = val.trim();
    if (!trimmed) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer = setTimeout(() => {
      void searchLibrary(trimmed, 8)
        .then((res) => setResults(res))
        .catch(() => setResults(null))
        .finally(() => setSearching(false));
    }, 180);
  };

  const items = createMemo<PaletteItem[]>(() => {
    const q = query().trim().toLowerCase();
    const out: PaletteItem[] = [];

    const res = results();
    if (res) {
      const tracks: PlayableTrack[] = res.tracks.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album,
        album_id: t.album_id,
        cover_art_id: t.cover_art_id,
        duration_sec: t.duration_sec,
      }));
      for (const tr of tracks.slice(0, 5)) {
        out.push({
          id: `tr-${tr.id}`,
          label: tr.title,
          subtitle: metadataText(tr.artist) ? t('playHint', [metadataText(tr.artist)]) : t('playTrack'),
          group: t('uiTracks'),
          coverArtId: tr.cover_art_id,
          icon: 'play',
          run: () => {
            player.playTrack(tr, tracks);
            close();
          },
        });
      }
      for (const al of res.albums.slice(0, 3)) {
        out.push({
          id: `al-${al.id}`,
          label: al.name,
          subtitle: t('albumHint', [al.artist]),
          group: t('uiAlbums'),
          coverArtId: al.cover_art_id,
          icon: 'album',
          run: () => {
            navigate(`/albums/${encodeURIComponent(al.id)}`);
            close();
          },
        });
      }
      for (const ar of res.artists.slice(0, 3)) {
        out.push({
          id: `ar-${ar.id}`,
          label: ar.name,
          subtitle: t('uiArtist'),
          group: t('uiArtists'),
          coverArtId: ar.cover_art_id,
          icon: 'artist',
          run: () => {
            navigate(`/artists/${encodeURIComponent(ar.id)}`);
            close();
          },
        });
      }
    }

    const matchingPlaylists = musicData
      .playlists()
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 4);
    for (const pl of matchingPlaylists) {
      out.push({
        id: `pl-${pl.id}`,
        label: pl.name,
        subtitle: t('playlistTrackCount', [pl.track_count]),
        group: t('uiPlaylists'),
        coverArtId: pl.cover_art_id,
        icon: 'playlist',
        run: () => {
          navigate(`/playlists/${encodeURIComponent(pl.id)}`);
          close();
        },
      });
    }

    const actions: PaletteItem[] = [
      {
        id: 'act-favs',
        label: t('uiPlayFavorites'),
        subtitle: t('savedCount', [musicData.favorites().length]),
        group: t('uiActions'),
        icon: 'heart',
        run: () => {
          const list: PlayableTrack[] = musicData.favorites().map((f) => ({
            id: f.track_id,
            title: f.title || f.track_id,
            artist: f.artist,
            album: f.album,
            album_id: f.album_id,
            cover_art_id: f.cover_art_id,
            duration_sec: f.duration_sec,
          }));
          if (list[0]) player.playTrack(list[0], list);
          else navigate('/favorites');
          close();
        },
      },
      {
        id: 'act-queue',
        label: t('uiOpenQueue2'),
        subtitle: t('uiQueued2', [player.queue().length]),
        group: t('uiActions'),
        icon: 'queue',
        run: () => {
          navigate('/queue');
          close();
        },
      },
      {
        id: 'act-theme',
        label: t('uiToggleLightDarkTheme'),
        subtitle: t('uiSwitchGlassAppearance'),
        group: t('uiActions'),
        icon: 'theme',
        run: () => {
          toggleTheme();
          close();
        },
      },
      {
        id: 'act-sleep',
        label: t('uiSet15MinSleepTimer'),
        subtitle: t('uiFadeOutAndPausePlayback'),
        group: t('uiActions'),
        icon: 'timer',
        run: () => {
          player.setSleepTimer(15);
          close();
        },
      },
      {
        id: 'act-import',
        label: t('uiImportMusicFilesYoutube'),
        subtitle: t('uiUploadAudioFoldersOrQueueYoutube'),
        group: t('uiActions'),
        icon: 'import',
        run: () => {
          navigate('/import');
          close();
        },
      },
      {
        id: 'act-keys',
        label: t('uiKeyboardShortcuts2'),
        subtitle: t('uiViewAllHotkeys'),
        group: t('uiActions'),
        icon: 'keys',
        run: () => {
          close();
          player.setShortcutsOpen(true);
        },
      },
    ];

    for (const act of actions) {
      if (!q || act.label.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q)) {
        out.push(act);
      }
    }
    return out;
  });

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const list = items();
    if (list.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % list.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + list.length) % list.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      list[activeIndex()]?.run();
    }
  };

  const renderIcon = (kind: PaletteItem['icon']) => {
    switch (kind) {
      case 'play':
        return <PlayIcon class="h-4 w-4 text-[var(--color-accent)]" />;
      case 'album':
        return <DiscIcon class="h-4 w-4 text-[var(--color-text-muted)]" />;
      case 'artist':
        return <UserIcon class="h-4 w-4 text-[var(--color-text-muted)]" />;
      case 'playlist':
        return <ListMusicIcon class="h-4 w-4 text-[var(--color-accent)]" />;
      case 'heart':
        return <HeartFilledIcon class="h-4 w-4 text-[var(--color-accent-warm)]" />;
      case 'queue':
        return <QueueIcon class="h-4 w-4 text-[var(--color-text-muted)]" />;
      case 'theme':
        return <MoonIcon class="h-4 w-4 text-[var(--color-text-muted)]" />;
      case 'timer':
        return <TimerIcon class="h-4 w-4 text-[var(--color-text-muted)]" />;
      case 'keys':
        return <KeyboardIcon class="h-4 w-4 text-[var(--color-text-muted)]" />;
      case 'import':
        return <UploadIcon class="h-4 w-4 text-[var(--color-accent)]" />;
    }
  };

  return (
    <ModalDialog
      open={player.commandPaletteOpen()}
      title={t('uiQuickCommand2')}
      onClose={close}
      class="dialog-wide"
    >
      <div class="flex flex-col gap-3">
        <div class="relative">
          <SearchIcon class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
          <input
            ref={inputRef}
            type="search"
            aria-label={t('uiSearchTracksPlaylistsOrCommands')}
            value={query()}
            onInput={(e) => handleInput(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('uiJumpToATrackAlbumPlaylistOr')}
            class="form-input rounded-full !pl-10 !pr-4"
          />
        </div>

        <Show when={searching()}>
          <p class="px-2 text-xs text-[var(--color-text-muted)]">{t('uiSearchingLibrary')}</p>
        </Show>

        <Show
          when={items().length > 0}
          fallback={
            <p class="rounded-xl bg-[var(--color-glass-subtle)]/60 px-4 py-6 text-center text-sm text-[var(--color-text-muted)]">
              {t('uiNoMatchingTracksOrCommandsFound')}
            </p>
          }
        >
          <ul role="listbox" aria-label={t('uiCommandResults')} class="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
            <For each={items()}>
              {(item, idx) => (
                <li role="option" aria-selected={idx() === activeIndex()}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx())}
                    onClick={() => item.run()}
                    class={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                      idx() === activeIndex()
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-text)]'
                        : 'hover:bg-[var(--color-glass-subtle)]'
                    }`}
                  >
                    <Show
                      when={item.coverArtId}
                      fallback={
                        <span class="glass-pill inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
                          {renderIcon(item.icon)}
                        </span>
                      }
                    >
                      {(artId) => (
                        <CoverArt
                          src={coverArtUrl(artId(), 128)}
                          alt={item.label}
                          size={36}
                          class="h-9 w-9 rounded-lg"
                        />
                      )}
                    </Show>
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-medium text-[var(--color-text)]">
                        {item.label}
                      </p>
                      <p class="truncate text-xs text-[var(--color-text-muted)]">{item.subtitle}</p>
                    </div>
                    <span class="glass-pill shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                      {item.group}
                    </span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <div class="flex items-center justify-between border-t border-[var(--color-glass-border)]/60 pt-2.5 text-[11px] text-[var(--color-text-muted)]">
          <span class="flex items-center gap-1.5">
            <kbd class="kbd-pill">&uarr;</kbd>
            <kbd class="kbd-pill">&darr;</kbd>
            <span>{t('uiNavigate')}</span>
          </span>
          <span class="flex items-center gap-1.5">
            <kbd class="kbd-pill">Enter</kbd>
            <span>{t('uiSelect')}</span>
          </span>
          <span class="flex items-center gap-1.5">
            <kbd class="kbd-pill">Esc</kbd>
            <span>{t('uiClose2')}</span>
          </span>
        </div>
      </div>
    </ModalDialog>
  );
}
