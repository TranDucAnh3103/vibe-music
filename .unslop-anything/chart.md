# Chart — Vibe Music

Stack: SolidJS 1.9.5, @solidjs/router 0.15.3, Tailwind CSS v4.1, Vite 6.2 PWA, Go 1.27 BFF (ADR-0002)
Platforms: Desktop Web (1280px-1920px+), Tablet (768px), Mobile PWA (375px+), Light & Dark modes
Visits: on

## Top tasks
1. Discover and play albums, playlists, or recently played tracks in one click from Home (`/`).
2. Browse or search the family music library across tracks, albums, and artists (`/library`, `/search`, global top search bar).
3. Manage continuous playback, queue, Now Playing sidebar, favorites, and personal playlists without interrupting audio (`/queue`, `/favorites`, `/playlists`).

## Users and context
1-10 private self-hosted family listeners using desktop browsers at a desk (multi-pane browsing + keyboard shortcuts) and mobile PWAs one-handed.

## Brand & Visual System (UI)
- Light palette: Sunlit Frosted Glass (`--canvas-light: oklch(97.2% 0.012 218)`, lagoon-teal accent `oklch(47% 0.135 196)` >= 4.6:1, warm coral heart `oklch(54% 0.165 34)`).
- Dark palette: Luminous Twilight Glass (`--canvas-dark: oklch(20.5% 0.034 240)`, luminous aqua-mint accent `oklch(82% 0.140 182)`, warm coral heart `oklch(76% 0.145 32)`).
- Type: Native OS sans-serif stack (`--font-sans`), `tabular-nums` for durations/counts/track indices, `text-wrap: balance` on headings. Zero `Inter`, zero purple/indigo UI slop, zero eyebrow kickers.
- Accent budget: Primary accent strictly <= 10% of viewport area (active play buttons, active nav/tab indicator, progress scrubber).
- Color source: Official Vibe Music brand kit (`vibe-music-brand-kit/tokens/colors.json`) for logo mark only; UI surfaces use lagoon-teal / aqua-mint / sky-cyan / warm amber washes.

## Layout Architecture (Layout)
- Desktop 3-pane Spotify Liquid Glass Bento (`100dvh`): Left Your Library rail (`272px`) + Center scrollable stage (`1fr`) with sticky global Top Bar (Back/Forward + live Search pill) + Toggleable Right Now Playing / Up Next panel (`308px` on `xl:`) + Full-width bottom floating PlayerBar.
- Home composition: Greeting/filter pills -> 6-tile compact Quick Picks grid (with hover direct-play) -> Horizontal CSS scroll-snap shelves (Recently Added Albums, Artists, Playlists) -> Recently Played tracklist table.
- Detail views (Album/Playlist/Favorites/Artist): Immersive tinted glass hero banner + large circular Play CTA + Spotify columned tracklist table (`#`, Title/Artist, Album, Heart, Duration, Actions).
- Mobile: Floating top bar, 2-column Quick Picks, swipeable scroll-snap carousels, compact mini-player above 5-tab floating bottom dock, native `<dialog>` Now Playing sheet.
- Zero nested cards (`nested-cards`), zero horizontal overflow from `320px` to `1920px`.

## UX & Interaction Standards (UX)
- Direct-play FAB on album/playlist cards (plays immediately without forcing navigation), live 3-bar playing equalizer in tracklists, tactile press feedback (`scale(0.96)`), fine-pointer-gated hover reveals (`A3`), keyboard parity (`A2`), full `prefers-reduced-motion` (`A1`), `prefers-reduced-transparency` and `forced-colors` fallbacks.
- Honest loading/empty/error/offline states with Retry & Request ID; zero fake metrics; zero `/api/*` or HTTP `206` SW caching.

## Accepted
- `slop-gradient` in `apps/web/src/components/BrandMark.tsx` (logo/icon only): official Vibe Music brand mark gradient (`#00F5D4` -> `#6500FF` -> `#FF007A`) sourced from `vibe-music-brand-kit/tokens/colors.json`. Never applied to UI cards, buttons, backgrounds, or text.
- `glass-everywhere` in `apps/web/src/design-system/tokens.css`: explicit user-requested Liquid Glass / Frosted Glass theme (`ADR-0002` capped at <= 3 concurrent `backdrop-filter` layers: PlayerBar, mobile floating docks, and active `<dialog>`/`::backdrop`; desktop bento panes `.glass-pane` and cards `.glass-card` use specular translucency without stacking blur).

## Off limits
- Backend Gonic proxy isolation (`ADR-0001`), `.golangci.yml`, `apps/web/eslint.config.js`, `Accepted` ADRs (`ADR-0001`-`ADR-0010`), auth/CSRF middleware contracts.
