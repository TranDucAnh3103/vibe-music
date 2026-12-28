<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="vibe-music-brand-kit/logo/png/logo-horizontal-on-dark-600w.png">
    <img src="vibe-music-brand-kit/logo/png/logo-horizontal-on-light-600w.png" width="360" alt="Logo Vibe Music">
  </picture>
</div>

<h1 align="center">Vibe Music</h1>

<p align="center"><strong>Nghe thư viện nhạc của bạn trên máy chủ riêng.</strong></p>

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
  <a href="README.md">English</a> · <strong>Tiếng Việt</strong> · <a href="#tính-năng">Tính năng</a> · <a href="#demo-giao-diện">Demo</a> · <a href="#chạy-từ-mã-nguồn">Cài đặt</a>
</p>

![Trang chủ Vibe Music trên máy tính với album, playlist và bảng đang phát](docs/media/demo-desktop.png)

Vibe Music là ứng dụng nghe nhạc tự lưu trữ cho cá nhân và gia đình. Kết nối thư mục nhạc của bạn để duyệt, phát và sắp xếp bộ sưu tập từ máy tính hoặc điện thoại.

## Tính năng

| | Tính năng | Bạn có thể làm gì |
| :---: | --- | --- |
| 🎵 | **Duyệt thư viện** | Xem album, nghệ sĩ và bài hát. Tìm nhạc trong bộ sưu tập và mở lại các bài vừa nghe. |
| 🎧 | **Tùy chỉnh phát nhạc** | Tiếp tục nghe, quản lý hàng đợi, chỉnh equalizer và hẹn giờ tắt nhạc. |
| ♥️ | **Lưu bộ sưu tập cá nhân** | Đánh dấu bài yêu thích và tạo playlist riêng theo tài khoản. |
| 📂 | **Nhập nhạc** | Tải file audio hoặc cả thư mục lên. Nhập URL YouTube tùy thuộc vào công cụ tải trên bản triển khai. Chỉ nhập nội dung bạn có quyền lưu trữ. |
| 📱 | **Nghe trên máy tính và điện thoại** | Chuyển giao diện sáng hoặc tối. Cài PWA trên trình duyệt tương thích. |
| ⚙️ | **Quản trị máy chủ** | Tạo tài khoản, quét lại thư viện và kiểm tra dung lượng từ giao diện quản trị. |

## Demo giao diện

Ảnh chụp từ bản chạy kiểm thử với thư viện mẫu. Bấm vào ảnh để xem kích thước đầy đủ.

| Playlist trên desktop | Nhập file và thư mục nhạc |
| :---: | :---: |
| [![Playlist trên desktop](docs/media/demo-playlist.png)](docs/media/demo-playlist.png) | [![Nhập file và thư mục nhạc](docs/media/demo-import.png)](docs/media/demo-import.png) |

<p align="center">
  <a href="docs/media/demo-mobile.png"><img src="docs/media/demo-mobile.png" width="220" alt="Trình phát trên điện thoại"></a>
  <a href="docs/media/demo-mobile-light.png"><img src="docs/media/demo-mobile-light.png" width="220" alt="Giao diện sáng trên điện thoại"></a>
</p>

## Chạy từ mã nguồn

Dùng Docker với Compose v2 để chạy đầy đủ ứng dụng. Khi phát triển trực tiếp, repo ghim [Go 1.27.5](backend/go.mod), [Node.js 26.15.1](.node-version) và [pnpm 10.34.10](apps/web/package.json).

1. Sao chép [`.env.example`](.env.example) thành `.env` ở thư mục gốc. Đặt `MUSIC_HOST_PATH` thành đường dẫn tuyệt đối tới thư mục nhạc. Cấu hình `GONIC_USER` và `GONIC_PASSWORD` cho môi trường local. [Hướng dẫn tài khoản Gonic](docs/runbooks/deployment.md#3-mandatory-gonic-first-boot-security-bootstrap-adr-0001)
2. Build và khởi động cấu hình phát triển.

   ```sh
   docker compose -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml up -d --build
   ```

3. Với cơ sở dữ liệu mới, tạo tài khoản quản trị Vibe Music đầu tiên rồi mở [http://127.0.0.1:8080](http://127.0.0.1:8080). Dùng giao diện quản trị nội bộ của Gonic để quét thư viện lần đầu.

   ```sh
   docker exec -it --user 65532:65532 mypop-backend /app/server bootstrap-admin --username owner
   ```

### Phát triển frontend

Giữ backend chạy ở cổng `8080`. Vite phục vụ giao diện tại [http://localhost:5173](http://localhost:5173) và chuyển tiếp request API về backend.

```sh
cd apps/web
pnpm install --frozen-lockfile
pnpm dev
```

## Mã nguồn và vận hành

| Đường dẫn | Vai trò |
| --- | --- |
| [`apps/web/src/`](apps/web/src/) | Giao diện SolidJS, TypeScript và Tailwind CSS |
| [`backend/`](backend/) | API Go, tài khoản, migration SQLite, phát và nhập nhạc |
| [`infra/compose/`](infra/compose/) | Cấu hình Compose cho máy cá nhân và VPS |
| [`tests/e2e/`](tests/e2e/) | Kiểm thử trình duyệt bằng Playwright |

Backend Go phục vụ ứng dụng web và giao tiếp với Gonic qua mạng Docker nội bộ. SQLite lưu tài khoản và dữ liệu nghe nhạc của ứng dụng. Compose giới hạn bộ nhớ ở mức **512 MiB** cho backend, **768 MiB** cho Gonic và **128 MiB** cho Caddy khi bật.

[Kiến trúc](ARCHITECTURE.md) · [Triển khai](docs/runbooks/deployment.md) · [Kiểm thử](docs/runbooks/testing.md) · [Sao lưu](docs/runbooks/backup-restore.md) · [Bảo mật](SECURITY.md)

```sh
(cd backend && go vet ./... && go test -count=1 ./...)
(cd apps/web && pnpm typecheck && pnpm lint && pnpm test && pnpm build)
```

## Bộ nhận diện

[Logo PNG](vibe-music-brand-kit/logo/png/logo-horizontal-on-light-600w.png) · [Logo SVG](vibe-music-brand-kit/logo/svg/logo-horizontal-on-light.svg) · [Icon web](vibe-music-brand-kit/web/favicon.svg) · [Bộ nhận diện đầy đủ](vibe-music-brand-kit/README.md)

## Giấy phép

Mã nguồn và tài liệu dự án dùng [giấy phép MIT](LICENSE). Gonic và các phụ thuộc bên thứ ba giữ giấy phép upstream.
