# Audit Visit — Spotify UX v3 (Mobile Button Fixes, 2-Stage Scroll Chrome & Music Import Engine)

- **Date:** `2026-12-28`
- **Scope:** `apps/web/src/**`, `backend/internal/platform/{importer,sqlite/import_store,httpx/import_handlers}*`, `infra/{docker/backend.Dockerfile,compose/docker-compose.yml}`, `scripts/ui-qa-playwright.py`
- **Detector (`unslop-anything/scripts/detect.js`):** 58 files scanned, **0 unapproved violations** (only the 2 documented `chart.md` Keep exceptions: `BrandMark.tsx` gradient, `tokens.css` `ADR-0002`-capped Liquid Glass). Replaced `SparklesIcon` with `RadioIcon` on Home Daily Mix tile.
- **Playwright Multi-Viewport QA (`.playwright-artifacts/ux-v3-final/`):**
  - **11/11 probes `PASS`**, `page_errors=0`, `failed_requests=0`, `overflows=0`, `broken_images=0`.
  - Mobile `375×812` header icon uniformity: `[36, 36, 36, 36, 36]` (`mobile_header_buttons_uniform: true`).
  - Mobile 2-stage progressive scroll hide:
    - Stage 1: `headerHidden="false"`, `navHidden="true"`, `fabVisible=false`.
    - Stage 2: `headerHidden="true"`, `navHidden="true"`, `fabVisible=true`.
    - Click Scroll-to-Top FAB: `scrollY=0`, `headerHidden="false"`, `navHidden="false"`, `fabVisible=false`.
  - Live MP3 upload (`qa-upload-check.mp3`) tested in Docker container (UID `65532:65532`, `yt-dlp 2025.03.31`, `ffmpeg 6.1.2`, `read_only: true`, `cap_drop: [ALL]`): progress bar reached 100%, toast `"Uploaded 1 track to server."`, temporary QA file subsequently cleaned & Gonic rescanned.
- **Visual Defects Caught & Fixed During Loop:**
  1. `TrackContextMenu.tsx`: Scroll-jitter guard (`180ms`) + removed duplicate `"Start track radio"` menuitem.
  2. `PlaylistDetailPage.tsx`: Deduped 2×2 `CoverCollage` by `album_id || cover_art_id` so tracks from the same album do not repeat.
  3. `ImportPage.tsx`: Hid `"Upload 0 files"` button once staged uploads complete.
  4. `tokens.css`: Switched `.chrome-header`/`.chrome-nav` hide guard from `:focus-within` to `:not(:has(:focus-visible))` so tapping header icon buttons doesn't lock header open during scrolling, and applied explicit accent fill/contrast to `.chrome-fab`.
