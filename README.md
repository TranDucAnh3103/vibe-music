<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="vibe-music-brand-kit/logo/png/logo-horizontal-on-dark-600w.png">
    <img src="vibe-music-brand-kit/logo/png/logo-horizontal-on-light-600w.png" width="360" alt="Vibe Music logo">
  </picture>
</div>

<h1 align="center">Vibe Music</h1>

<p align="center"><strong>Stream your music library from your own server.</strong></p>

<p align="center">
  <a href="backend/go.mod"><img alt="Go" src="https://img.shields.io/badge/Go-007D9C?style=flat-square&amp;logo=go&amp;logoColor=white"></a>
  <a href="apps/web/package.json"><img alt="SolidJS" src="https://img.shields.io/badge/SolidJS-2C4F7C?style=flat-square&amp;logo=solid&amp;logoColor=white"></a>
  <a href="apps/web/tsconfig.json"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
  <a href="apps/web/package.json"><img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-087EA4?style=flat-square&amp;logo=tailwindcss&amp;logoColor=white"></a>
  <a href="backend/go.mod"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-003B57?style=flat-square&amp;logo=sqlite&amp;logoColor=white"></a>
  <a href="infra/compose/"><img alt="Docker" src="https://img.shields.io/badge/Docker-1262BE?style=flat-square&amp;logo=docker&amp;logoColor=white"></a>
  <a href="ARCHITECTURE.md"><img alt="Gonic" src="https://img.shields.io/badge/Gonic-354D68?style=flat-square"></a>
  <a href="apps/web/vite.config.ts"><img alt="PWA" src="https://img.shields.io/badge/PWA-5523A7?style=flat-square&amp;logo=pwa&amp;logoColor=white"></a>
</p>

<p align="center">
  <img src="vibe-music-brand-kit/web/favicon.svg" alt="" width="18" height="18">
  <strong>English</strong> · <a href="README.vi.md" lang="vi">Tiếng Việt</a> · <a href="#features">Features</a> · <a href="#ui-demo">Demo</a> · <a href="#run-from-source">Setup</a>
</p>

![Vibe Music desktop home with albums, playlists, and the Now Playing panel](docs/media/demo-desktop.png)

Vibe Music is a self-hosted music app for individuals and families. Point it at your audio collection and browse, play, and organize it from a desktop or phone.

## Features

| | Feature | What you can do |
| :---: | --- | --- |
| 🎵 | **Browse your library** | Explore albums, artists, and tracks. Search your collection and revisit recently played music. |
| 🎧 | **Make playback your own** | Resume listening, manage the queue, tune the equalizer, and set a sleep timer. |
| ♥️ | **Keep personal favorites** | Save tracks and create playlists for each account. |
| 📂 | **Import your music** | Upload audio files or entire folders. YouTube URL imports depend on downloader availability. Import only media you have permission to store. |
| 📱 | **Listen on desktop and mobile** | Switch between light and dark themes. Install the PWA on supported browsers. |
| ⚙️ | **Manage your server** | Create user accounts, rescan the library, and check storage from the admin interface. |

## UI demo

Screenshots from a test run with a sample library. Open any image to view it at full size.

| Desktop playlist | File and folder import |
| :---: | :---: |
| [![Desktop playlist](docs/media/demo-playlist.png)](docs/media/demo-playlist.png) | [![File and folder import](docs/media/demo-import.png)](docs/media/demo-import.png) |

<p align="center">
  <a href="docs/media/demo-mobile.png"><img src="docs/media/demo-mobile.png" width="220" alt="Mobile player"></a>
  <a href="docs/media/demo-mobile-light.png"><img src="docs/media/demo-mobile-light.png" width="220" alt="Light theme on mobile"></a>
</p>

## Run from source

Use Docker with Compose v2 for the full stack. For native development, the repository pins [Go 1.27.5](backend/go.mod), [Node.js 26.15.1](.node-version), and [pnpm 10.34.10](apps/web/package.json).

1. Copy [`.env.example`](.env.example) to `.env` in the repository root. Set `MUSIC_HOST_PATH` to the absolute path to your music folder and configure `GONIC_USER` and `GONIC_PASSWORD` for local use. [Gonic account setup](docs/runbooks/deployment.md#3-mandatory-gonic-first-boot-security-bootstrap-adr-0001)
2. Build and start the development stack.

   ```sh
   docker compose -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml up -d --build
   ```

3. On a fresh database, create the first Vibe Music admin and open [http://127.0.0.1:8080](http://127.0.0.1:8080). Use the internal Gonic admin UI for the initial library scan.

   ```sh
   docker exec -it --user 65532:65532 mypop-backend /app/server bootstrap-admin --username owner
   ```

### Frontend development

Keep the backend running on port `8080`. Vite serves the UI at [http://localhost:5173](http://localhost:5173) and proxies API requests to the backend.

```sh
cd apps/web
pnpm install --frozen-lockfile
pnpm dev
```

## Source and operations

| Path | Purpose |
| --- | --- |
| [`apps/web/src/`](apps/web/src/) | SolidJS, TypeScript, and Tailwind CSS frontend |
| [`backend/`](backend/) | Go API, accounts, SQLite migrations, streaming, and imports |
| [`infra/compose/`](infra/compose/) | Local and VPS Compose configurations |
| [`tests/e2e/`](tests/e2e/) | Playwright browser tests |

The Go backend serves the web app and talks to Gonic over an internal Docker network. SQLite stores the application's accounts and listening data. Compose sets memory caps of **512 MiB** for the backend, **768 MiB** for Gonic, and **128 MiB** for optional Caddy.

[Architecture](ARCHITECTURE.md) · [Deployment](docs/runbooks/deployment.md) · [Testing](docs/runbooks/testing.md) · [Backups](docs/runbooks/backup-restore.md) · [Security](SECURITY.md)

```sh
(cd backend && go vet ./... && go test -count=1 ./...)
(cd apps/web && pnpm typecheck && pnpm lint && pnpm test && pnpm build)
```

## Brand assets

[PNG logo](vibe-music-brand-kit/logo/png/logo-horizontal-on-light-600w.png) · [SVG logo](vibe-music-brand-kit/logo/svg/logo-horizontal-on-light.svg) · [Web icon](vibe-music-brand-kit/web/favicon.svg) · [Brand kit](vibe-music-brand-kit/README.md)

## License

Project source and documentation are released under the [MIT License](LICENSE). Gonic and third-party dependencies retain their upstream licenses.
