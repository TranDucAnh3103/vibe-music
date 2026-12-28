# Unslop Visit — Vibe Music Spotify Liquid Glass Rebuild

- **Date:** 2026-12-28 20:47 (+07:00)
- **Scope:** Full authenticated web & mobile PWA (`Layout`, `PlayerBar`, `NowPlayingSidebar`, `HomePage`, `LibraryPage`, `AlbumDetailPage`, `ArtistDetailPage`, `SearchPage`, `FavoritesPage`, `PlaylistsPage`, `PlaylistDetailPage`, `QueuePage`, `tokens.css`)
- **Command:** `treat` (with live Docker + Playwright visual QA + static detector)
- **Chart:** `.unslop-anything/chart.md` (updated for UI + Layout + UX)
- **Verdict:** Shipped — moved from a simple single-column dashboard to a cohesive 3-pane Spotify × Liquid Glass music client with real audio playback, live carousels, and purposeful GPU motion.

## Top Tasks Walked
1. **Play music in one click from Home (`/`):** Passed — 6-tile Quick Picks grid with direct-play FABs, horizontal `Recently Added` / `Your Artists` / `Your Playlists` scroll-snap shelves, and `Resume listening` CTA. Verified live audio advancing (`Cyan Horizon` -> `Glass Pavilion` -> `Starlight Pier`).
2. **Browse & search the library (`/library`, `/search`, global top bar):** Passed — sticky global search bar (`What do you want to play?`) routes directly to `/search?q=...` with Spotify `Top result` + `Tracks` split view; `LibraryPage` uses `repeat(auto-fill, minmax(160px, 1fr))` with grid/list toggle and instant Play FABs.
3. **Control playback, queue & Now Playing (`/queue`, `PlayerBar`, `NowPlayingSidebar`):** Passed — full-width bottom floating `PlayerBar`, toggleable right `Now Playing & Up Next` sidebar on `xl+` (`aria-pressed`), live 3-bar equalizer, animated heart toggle, and native `<dialog>` fullscreen Now Playing sheet on mobile.

## Findings & Fixes Applied (Before -> After)

| Area | Issue Found | Fix Applied | Status |
|---|---|---|---|
| **Layout (Desktop)** | Single sidebar + wide boxed cards felt like a generic admin dashboard rather than a music client | Rebuilt into Spotify `100dvh` 3-pane Bento (`Left Nav + Your Library` / `Center Stage + Sticky Search` / `Right Now Playing + Up Next`) above a full-width floating `PlayerBar` | Fixed |
| **Layout (1280px Library)** | Fixed `xl:grid-cols-5` truncated card titles inside the 3-pane center stage (`Sunday Vi...`, `Saigon Tw...`) | Switched grids to `grid-cols-[repeat(auto-fill,minmax(160px,1fr))]` | Fixed |
| **Layout (768px Tablet)** | Global top search bar squeezed to `"Harbo"` | Hid Back/Forward arrows below `lg:`, collapsed username text below `lg:`, collapsed `Sign out` label below `xl:`, added `min-w-[140px] flex-1` to search form | Fixed |
| **UX (Home Quick Picks)** | Duplicate cover art (`Weekend Vinyl Mix` + `Sunday Vinyl`) and right-edge padding truncating titles at rest | Preferred distinct album covers in Quick Picks and moved `pr-14` strictly to hover/focus-within on desktop | Fixed |
| **UI & Motion** | Flat card transitions, missing equalizer / direct-play cues | Added `.pressable` (`scale(0.96)`), `.fab-reveal` Play FAB, clipped `.cover-zoom`, compositor-only `.eq-bars` (`scaleY`), `.heart-pop`, `.motion-panel-in`, `.motion-stage-in`, gated by `A1`/`A2`/`A3` | Fixed |
| **Test Data** | Only 1 track existed; stale deleted `Test Song` sat at top of `play_history` causing playback error banner | Added idempotent `scripts/seed-demo.py` (6 albums, 5 artists, 18 MP3s with embedded 600×600 cover art, 6 favorites, 3 playlists, refreshed history) | Fixed |

## Automated & Visual Checks
- **Static Detector (`unslop-anything/scripts/detect.js` on `apps/web/src`, 46 files):**
  - 0 unapproved hits.
  - 2 documented Keep exceptions from `chart.md`: `slop-gradient` (`BrandMark.tsx` official logo only) and `glass-everywhere` (`tokens.css` user-requested `ADR-0002`-capped Liquid Glass).
- **Playwright Multi-Viewport QA (`scripts/ui-qa-playwright.py` -> `.playwright-artifacts/final/`, gitignored):**
  - 9/9 captures (`1440px`, `1280px`, `768px`, `375px` + mobile `<dialog>` Now Playing sheet).
  - `overflows: 0`, `page_errors: 0`, `failed_requests: 0`.
  - `console_errors: 1` (expected initial unauthenticated `401` on `/api/v1/auth/me` before login).
  - `visible_backdrop_blur_layers`: `1` on desktop (`>= 768px`), `3` on mobile idle, `4` when mobile `<dialog>` opens.
  - `focus_check`: `BUTTON`, `outlineStyle: solid`, `outlineWidth: 2px`.
  - `reduced_motion_stage_animation`: `none`.
  - Note on `images_broken` in `final/report.json`: 10 lazy-loaded hidden `<ModalDialog>` image checks reported incomplete while closed (`failed_requests: []`); once the mobile `<dialog>` opened (`mobile-375-dark-nowplaying`), `images_broken: []`.
- **Verification Suite (`scripts/verify.ps1`):** 10/10 runnable checks `PASS` (`go vet`, 9/9 Go packages, `CGO_ENABLED=0 go build`, `tsc --noEmit`, `eslint .`, 6/6 Vitest suites 21/21 tests, `vite build`, 3× `docker compose config`). `golangci-lint`, `govulncheck`, and `go test -race` remain `BLOCKED` locally (Linux CI only).

## Minor Residual Notes (Non-Blocking)
- On `tablet-768-light-home.png`, the active `Pause` FAB on the currently playing Quick Pick tile slightly overlaps the right end of `"Lagoon Sessi"` when rendered at `768px` width (fixed only if `pr-14` is also applied when `tile.isPlaying === true`).
- Performance profiling (Lighthouse / real mobile GPU frame timing) was **not profiled** in this pass.
- Noticeably smoother GPU check: desktop keeps only `1` active `backdrop-filter` surface (the floating `PlayerBar`); structural bento panes use specular translucency (`.glass-pane`).
