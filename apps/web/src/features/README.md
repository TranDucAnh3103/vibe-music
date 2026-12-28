# Features Boundary

Product feature slices (Authentication, Library, Playback, Playlists, Search) start in Phase 3+.

Architectural rules enforced by ESLint (`eslint.config.js`):
- `src/components/`, `src/lib/`, and `src/design-system/` MUST NOT import from `src/features/` or `src/app/`.
- Browser code MUST NOT contain direct Gonic/Subsonic URLs (`:4747`, `/rest/stream`, `/rest/ping`).
