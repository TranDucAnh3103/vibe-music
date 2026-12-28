<picture>
  <source media="(prefers-color-scheme: dark)" srcset="vibe-music-brand-kit/logo/svg/logo-horizontal-on-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="vibe-music-brand-kit/logo/svg/logo-horizontal-on-light.svg">
  <img src="vibe-music-brand-kit/logo/png/logo-horizontal-on-light-600w.png" alt="Vibe Music logo" width="360">
</picture>

# Vibe Music

**Your music library, on your own server.** Stream the music you collect, build playlists, and pick up where you left off on desktop or mobile.

**Thư viện nhạc của bạn, trên máy chủ của bạn.** Nghe bộ sưu tập riêng, tạo playlist và tiếp tục nghe trên máy tính hoặc điện thoại.

[English](#english) · [Tiếng Việt](#tiếng-việt) · [UI demo](#ui-demo) · [Run from source / Chạy từ mã nguồn](#run-from-source--chạy-từ-mã-nguồn)

## English

Vibe Music is a self-hosted music app for individuals and families. It turns a folder of audio files into a browsable library with separate accounts, favorites, and listening history.

| Feature | What you can do |
| --- | --- |
| **Browse and search** | Explore albums, artists, and tracks. Find music in your own collection. |
| **Listen your way** | Manage the play queue, resume listening, tune the equalizer, or set a sleep timer. |
| **Keep a personal collection** | Save favorites and create playlists under your account. |
| **Add music** | Upload audio files or folders from the browser. YouTube URL import depends on downloader availability in the deployment. Only import media you have permission to store. |
| **Use it on any screen** | Switch between light and dark themes. Install the PWA on supported browsers for an app-like experience. |
| **Manage your server** | Create user accounts, request library scans, and monitor storage from the admin interface. |

## Tiếng Việt

Vibe Music là ứng dụng nghe nhạc tự lưu trữ cho cá nhân và gia đình. Ứng dụng biến thư mục audio thành thư viện dễ duyệt, với tài khoản, bài yêu thích và lịch sử nghe riêng cho từng người.

| Tính năng | Bạn có thể làm gì |
| --- | --- |
| **Duyệt và tìm kiếm** | Khám phá album, nghệ sĩ và bài hát. Tìm nhạc trong bộ sưu tập của bạn. |
| **Tùy chỉnh cách nghe** | Quản lý hàng đợi, tiếp tục nghe, chỉnh equalizer hoặc hẹn giờ tắt nhạc. |
| **Lưu bộ sưu tập cá nhân** | Đánh dấu bài yêu thích và tạo playlist theo tài khoản. |
| **Thêm nhạc vào thư viện** | Tải file audio hoặc cả thư mục từ trình duyệt. Nhập URL YouTube tùy thuộc vào công cụ tải trên bản triển khai. Chỉ nhập nội dung bạn có quyền lưu trữ. |
| **Sử dụng trên nhiều màn hình** | Đổi giao diện sáng hoặc tối. Cài PWA trên trình duyệt tương thích để mở như ứng dụng. |
| **Quản trị máy chủ** | Tạo tài khoản, yêu cầu quét thư viện và theo dõi dung lượng trong giao diện quản trị. |

## UI demo

![Vibe Music desktop demo showing Listen Now, albums, and the Now Playing panel](docs/media/demo-desktop.png)

Desktop with the sample library / Giao diện máy tính với thư viện mẫu.

<details>
<summary>Mobile player / Trình phát trên điện thoại</summary>

<img src="docs/media/demo-mobile.png" alt="Vibe Music mobile player with album art, playback controls, and queue" width="300">

</details>

## Run from source / Chạy từ mã nguồn

For the full local stack, use Docker with Compose v2. For native development, the repo pins [Go 1.27.5](backend/go.mod), [Node.js 26.15.1](.node-version), and [pnpm 10.34.10](apps/web/package.json).

Dùng Docker và Compose v2 để chạy đầy đủ ứng dụng trên máy. Các phiên bản trên được ghim cho môi trường phát triển trực tiếp.

1. Copy [`.env.example`](.env.example) to `.env` at the repo root. Set `MUSIC_HOST_PATH` to the absolute path to your music and configure `GONIC_USER` and `GONIC_PASSWORD` for local use. [Gonic account setup](docs/runbooks/deployment.md#3-mandatory-gonic-first-boot-security-bootstrap-adr-0001)
   Sao chép [`.env.example`](.env.example) thành `.env` ở thư mục gốc. Đặt `MUSIC_HOST_PATH` thành đường dẫn tuyệt đối tới thư mục nhạc và cấu hình tài khoản Gonic theo hướng dẫn trên.
2. Build and start the dev stack.
   Build và khởi động cấu hình dev.

   ```sh
   docker compose -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml up -d --build
   ```

3. On a fresh database, create the first Vibe Music admin and open [http://127.0.0.1:8080](http://127.0.0.1:8080). If the library is empty, run the initial scan from Gonic's internal admin UI.
   Với cơ sở dữ liệu mới, tạo tài khoản quản trị Vibe Music đầu tiên và mở địa chỉ trên. Nếu thư viện trống, chạy quét ban đầu trong giao diện quản trị nội bộ của Gonic.

   ```sh
   docker exec -it --user 65532:65532 mypop-backend /app/server bootstrap-admin --username owner
   ```

### Frontend development / Phát triển frontend

Keep the backend running on port `8080`. Vite serves the UI at [http://localhost:5173](http://localhost:5173) with hot reload and proxies API requests to the backend.
Giữ backend chạy ở cổng `8080`. Vite tự tải lại khi sửa UI và chuyển tiếp request API về backend.

```sh
cd apps/web
pnpm install --frozen-lockfile
pnpm dev
```

## Source and operations / Mã nguồn và vận hành

| Path / Đường dẫn | Purpose / Vai trò |
| --- | --- |
| [`apps/web/src/`](apps/web/src/) | SolidJS, TypeScript and Tailwind CSS frontend / Giao diện web và trình phát |
| [`backend/`](backend/) | Go API, auth, SQLite migrations, streaming and imports / API, xác thực, migration SQLite, phát và nhập nhạc |
| [`infra/compose/`](infra/compose/) | Local and VPS Compose configurations / Cấu hình Compose cho máy cá nhân và VPS |
| [`tests/e2e/`](tests/e2e/) | Playwright scenarios / Kịch bản kiểm thử trên trình duyệt |

The browser connects to the Go backend, which serves the frontend and talks to upstream Gonic over an internal Docker network. Compose caps memory at **512 MiB** for the backend, **768 MiB** for Gonic, and **128 MiB** for optional Caddy. These are configured limits.
Trình duyệt kết nối với backend Go. Backend phục vụ giao diện và giao tiếp với Gonic qua mạng Docker nội bộ. Các mức trên là giới hạn RAM của container.

[Architecture / Kiến trúc](ARCHITECTURE.md) · [Deployment / Triển khai](docs/runbooks/deployment.md) · [Testing / Kiểm thử](docs/runbooks/testing.md) · [Backups / Sao lưu](docs/runbooks/backup-restore.md) · [Security / Bảo mật](SECURITY.md)

```sh
(cd backend && go vet ./... && go test -count=1 ./...)
(cd apps/web && pnpm typecheck && pnpm lint && pnpm test && pnpm build)
```

## Brand assets / Bộ nhận diện

[Logo SVG](vibe-music-brand-kit/logo/svg/logo-horizontal-on-light.svg) · [Logo PNG](vibe-music-brand-kit/logo/png/logo-horizontal-on-light-600w.png) · [Brand kit / Bộ nhận diện đầy đủ](vibe-music-brand-kit/README.md)

<img src="vibe-music-brand-kit/logo/png/mark-flat-128w.png" alt="Vibe Music brand mark in PNG format" width="64">

## License / Giấy phép

Project source and documentation are released under the [MIT License](LICENSE). Gonic and third-party dependencies retain their upstream licenses.
Mã nguồn và tài liệu dự án dùng [giấy phép MIT](LICENSE). Gonic và các phụ thuộc bên thứ ba giữ giấy phép upstream.
