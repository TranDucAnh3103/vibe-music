# MyPop-music BaseCore — Independent Architecture Review Findings

- **Reviewer Role:** Lead Software Architect & Principal Engineer (Independent Review Gate — `OC-5`)
- **Review Date:** 2026-12-28
- **Reviewed Sources (Read-Only Verified):**
  1. [claude_code_review_package.md](file:///C:/Users/trand/.gemini/antigravity/brain/803fb52f-386d-4b71-b549-87f44aa10480/claude_code_review_package.md) (387 lines, read in full)
  2. [phase1_architecture_design.md](file:///C:/Users/trand/.gemini/antigravity/brain/803fb52f-386d-4b71-b549-87f44aa10480/phase1_architecture_design.md) (550 lines / 54,911 bytes, read in full)
- **Workspace Verification:** `f:\Build\MyPop-music` verified **completely empty (`ItemCount=0`, no `.git`)** and left untouched.
- **Reviewed Baseline:** `D-001`–`D-014`, `OC-1`–`OC-5`, `ADR-0001`–`ADR-0010`, Phase 2 `AC-1`–`AC-12`.
- **Overall Verdict (Package Sec. 11):** **`APPROVED WITH CHANGES`**
- **Final Recommendation (Review Gate):** **`READY WITH REQUIRED CHANGES`** *(Phase 2 MUST remain `LOCKED` until all Critical & High blockers are resolved and approved by the User).*

---

## 1. Executive Summary

### Đánh giá tổng thể
Hướng kiến trúc vĩ mô của MyPop-music BaseCore là **đúng đắn, thực tế và phù hợp với quy mô 1–10 người dùng (Personal/Family)**: chọn Go Modular Monolith (`net/http`, Manual DI), SolidJS + Tailwind v4 PWA, Pure-Go SQLite WAL (`modernc.org/sqlite`, `CGO_ENABLED=0`), ẩn hoàn toàn `sentriz/gonic` sau Go BFF/Facade trên mạng `internal: true`, dùng opaque server-side session cookie thay vì JWT `localStorage`, và tránh microservices / K8s / stack monitoring nặng nề. Các toolchain version trong `OC-4` (**Go `1.27.5`**, **pnpm `10.34.10`**, **Node.js `26.x` Active LTS Lithium**) đều đã được xác minh là **hợp lệ và đang được hỗ trợ chính thức tại thời điểm 2026-12-28**.

Tuy nhiên, ở mức **kiến trúc chi tiết trước implementation**, bản thiết kế hiện tại **chưa đủ an toàn để mở khóa Phase 2 ngay lập tức**. Qua đánh giá độc lập và phản biện sâu, phát hiện **16 findings** gồm **3 Critical**, **5 High**, **5 Medium**, và **3 Low**. Đáng chú ý là có những lỗi sẽ **làm build không biên dịch được ngay ngày đầu** (`//go:embed` với `..`, import cycle `identity` ↔ `httpx`), **làm cả 3 container crash-loop ngay lần boot đầu tiên** (port `<1024` + `cap_drop: [ALL]` + `read_only: true` trên Gonic/Caddy/distroless), **gây OOM-kill toàn hệ thống qua Argon2id**, **làm hỏng quyền ghi SQLite WAL do host cron chạy `root`**, và **làm rò rỉ credential Subsonic vào log thông qua `*url.Error` của Go `net/http`**.

### Những điểm kiến trúc tốt
1. **Không over-engineer ở cấp hệ thống:** Từ chối microservices, K8s, Authentik/Keycloak, Prometheus+Grafana+Loki và Turborepo/Nx là quyết định rất sáng suốt cho trần 3.5 GB RAM.
2. **Ẩn hoàn toàn Gonic phía sau Backend Facade (`D-001`, `D-013`):** Loại bỏ vendor lock-in vào Subsonic trên Frontend và ngăn rò rỉ thông tin đăng nhập Gonic ra trình duyệt.
3. **Phát hiện sớm các bẫy kinh điển:** Đã nhận diện xung đột `CGO_ENABLED=0` vs `go test -race`, không dùng raw `cp` cho SQLite WAL, không đặt `WriteTimeout` ngắn toàn cục làm đứt audio stream, và cấm Service Worker cache `/api/*` + HTTP `206`.
4. **Cổng kiểm soát độc lập (`OC-5`):** Việc khóa Phase 2 để review độc lập trước khi sinh code đã ngăn chặn thành công các lỗi tốn kém khi phải sửa sau này.

### Những điểm đáng lo ngại nhất (Top Blockers)
1. **`ARCH-001` [Critical]:** Cơ chế host cron chạy `sqlite3` trực tiếp cho `VACUUM INTO` (`OC-3`) xung đột với UID/GID non-root của container Go, nguy cơ `root` chiếm quyền file `-wal`/`-shm` gây `SQLITE_READONLY` và phá vỡ mô hình single-writer.
2. **`ARCH-002` [Critical]:** Bộ luật hardening `non-root` + `cap_drop: [ALL]` + `read_only: true` sẽ làm `sentriz/gonic` (mặc định bind port `:80`), `Caddy` (bind `:80`/`:443` + ghi `/data`, `/config`), và `backend` distroless (thiếu quyền sở hữu `/data` cho UID `65532`) **crash ngay khi khởi động**.
3. **`ARCH-003` [Critical]:** Argon2id chưa khóa tham số `m/t/p` và không có concurrency semaphore → vài request login song song đủ kích hoạt Linux OOM-killer trong giới hạn `512M`; đồng thời thứ tự middleware đặt CSRF check (bước 8) **trước** Auth Session Lookup (bước 9) làm gãy mô hình Synchronizer CSRF Token.
4. **`ARCH-005` [High]:** Streaming proxy thiếu cơ chế strip query string từ `*url.Error` (lộ Subsonic `u/t/s/p` vào log khi lỗi mạng), thiếu xử lý Safari `HEAD`/`Range: bytes=0-1`/`416`/`200` khi Gonic transcode cache-miss, thiếu `X-Accel-Buffering: no`, thiếu per-chunk write deadline và rate-limit riêng cho seek.
5. **`ARCH-007` [High]:** Mâu thuẫn cấu trúc Go gây lỗi compile ngay ngày 1: `//go:embed` không cho phép `..` (trong khi `migrations/` nằm ngoài `internal/platform/migrations/`), vòng lặp import `identity` ↔ `httpx`, và bất nhất rule `depguard`.
6. **`ARCH-006` [High] & `ARCH-009` [Medium]:** Chiến lược phục vụ SPA tĩnh ở Topology B chưa dứt khoát (nguy cơ tạo 2 web server/proxy trùng lặp và gãy Cloudflare Tunnel); đồng thời có dấu hiệu over-engineering (worker pool không có caller thực, `/metrics` listener rỗng, 22+ file markdown trước khi có dòng code nào, phân tán `handoff/` vs `docs/handoff.md`).

### Điều kiện bước sang Implementation
**CHƯA ĐỦ ĐIỀU KIỆN ngay lập tức.** Phải giải quyết dứt điểm **toàn bộ 3 Critical + 5 High findings**, cập nhật lại `phase1_architecture_design.md` và mở rộng `ADR-0001`–`ADR-0010` thành tài liệu ADR hoàn chỉnh (không chỉ là bảng tóm tắt 1 dòng), đồng thời xin **User Re-Approval** cho các đề xuất tinh gọn (`ARCH-006`, `ARCH-009`, `ARCH-011`) trước khi mở khóa Phase 2.

---

## 2. Findings Summary Table (Package Sec. 11 Format)

| ID | Severity | File / Section / ADR | Issue, Rationale & Evidence | Impact | Recommended Remediation | Requires User Re-Approval? |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ARCH-001` | **Critical** | `phase1_architecture_design.md` Sec 1.3 (`OC-3`), Sec 3, Sec 6.3 / `ADR-0004` | Host cron chạy `sqlite3` ngoài container để `VACUUM INTO` xung đột với UID non-root (`65532`), Docker named volumes, single-writer handle của Go, và thiếu `busy_timeout`; mâu thuẫn với helper `VACUUM INTO` trong `internal/platform/sqlite`. | `root` trên host làm đổi owner `-wal`/`-shm` → Go container lỗi `SQLITE_READONLY` trên mọi ghi tiếp theo; backup thất bại nếu thiếu `sqlite3` CLI trên host. | Giữ host cron/systemd timer (`OC-3`) nhưng gọi backup **bên trong tiến trình/UID của Go Backend** (qua Unix socket nội bộ hoặc `docker exec --user 65532:65532` chạy subcommand của binary Go dùng `modernc.org/sqlite`). | No |
| `ARCH-002` | **Critical** | `phase1_architecture_design.md` Sec 7.3, Sec 8 / `ADR-0006` | `non-root` + `cap_drop: [ALL]` + `read_only: true` (chỉ có `tmpfs /tmp`) không khai báo port unprivileged cho Gonic (mặc định `:80`), không cấp `NET_BIND_SERVICE`/port remap và volume `/data`, `/config` cho Caddy, không tạo sẵn owner `/data` cho distroless UID `65532`. | Toàn bộ 3 container (`gonic`, `caddy`, `backend`) crash-loop ngay lần khởi động đầu tiên với `bind: permission denied` và `read-only file system`. | Chỉ định `GONIC_LISTEN_ADDR=0.0.0.0:4747` + volume `/data`, `/cache`; cấu hình Caddy port remap (`80:8080`, `443:8443`) hoặc `cap_add: [NET_BIND_SERVICE]` + volume `/data`, `/config`; `COPY --chown=65532:65532` thư mục `/data` vào distroless. | No |
| `ARCH-003` | **Critical** | `phase1_architecture_design.md` Sec 6.1, Sec 7.2, Sec 7.3 / `ADR-0005` | Argon2id không giới hạn `m/t/p` và thiếu semaphore đồng thời trong container `512M`; CSRF check (bước 8) đặt trước Auth Session Lookup (bước 9); thiếu session rotation, `__Host-` prefix, dummy hash chống user enumeration, cơ chế tạo admin đầu tiên. | 6–8 request login song song gây OOM-kill (`SIGKILL` 137) sập toàn server; Synchronizer CSRF không thể chạy trước AuthN; dễ dính session fixation & SQLite write-lock khi ghi `last_seen_at` mỗi request. | Khóa Argon2id (`m=19456`–`32768` KiB, `t=2`–`3`, `p=1`) + global semaphore `max=2` (`<=64 MiB` peak); đặt CSRF/Fetch Metadata rõ ràng (Origin + `Sec-Fetch-Site` + session-bound token sau AuthN); xoay session ID khi login; throttle `last_seen_at`. | No |
| `ARCH-004` | **High** | `phase1_architecture_design.md` Sec 7.2 / `ADR-0004` | Writer DSN thiếu `_txlock=immediate`; Reader pool thiếu `_pragma=query_only(ON)`; `_pragma=temp_store(MEMORY)` gây rủi ro RAM trong `512M`; thiếu `cache_size` cap, `sqlclosecheck` chống WAL phình vô hạn, và thiếu `PRAGMA wal_checkpoint(TRUNCATE)` khi shutdown. | Upgrade lock trong `DEFERRED` tx bỏ qua `busy_timeout` gây `SQLITE_BUSY`; dev/agent vô tình ghi vào Reader pool; file `-wal` phình hàng trăm MB nếu rò rỉ `*sql.Rows`. | Tách rõ Writer DSN (`_txlock=immediate`, `cache_size(-8000)`, `ConnMaxLifetime(0)`) và Reader DSN (`query_only(ON)`, `cache_size(-4000)`); bỏ `temp_store(MEMORY)`; bật `sqlclosecheck`/`rowserrcheck`; chạy `wal_checkpoint(TRUNCATE)` khi shutdown. | No |
| `ARCH-005` | **High** | `phase1_architecture_design.md` Sec 6.2, Sec 7.2, Sec 8 / `ADR-0010` | `http.Client.Do` trả về `*url.Error` chứa nguyên query string (`u/t/s/p`) sẽ làm rò rỉ credential Subsonic vào log; thiếu contract cho Safari `HEAD`/`Range: bytes=0-1`/`416`/transcode `200`; thiếu `X-Accel-Buffering: no`, per-chunk write deadline, stream semaphore và bucket rate-limit riêng cho seek. | Lộ mật khẩu/token Subsonic ra JSON log khi Gonic lỗi mạng; Safari/iOS không phát/tua được nhạc; Nginx buffer toàn bộ file FLAC; slow-client treo vĩnh viễn goroutine + `ffmpeg`; tua bài bị dính `429`. | Bọc `http.Client.Do` bằng error sanitizer strip `RawQuery` (kèm unit test bắt buộc); dùng `http.ResponseController.SetWriteDeadline` theo từng chunk 32KB; set `X-Accel-Buffering: no`; giới hạn stream đồng thời; tách bucket rate limit cho `/api/v1/stream/*`; support `Unwrap()` trên ResponseWriter wrapper. | No |
| `ARCH-006` | **High** | `phase1_architecture_design.md` Sec 2.1, Sec 3 / `OC-1`, `ADR-0006` | Chưa chốt cách phục vụ static SPA ở Topology B trong khi vẫn khai báo `web.Dockerfile` (nginx/caddy static) riêng, mâu thuẫn với mục tiêu "không duplicate proxy" và làm gãy triển khai Cloudflare Tunnel single-origin. | Triển khai Topology B bị `404` trên `/` hoặc buộc phải cấu hình tách route phức tạp, lệch CSP/header giữa Caddyfile và Nginx, tốn thêm 1 container không có trong bảng RAM. | Phục vụ `apps/web/dist` trực tiếp từ Go Backend (`os.DirFS`/`embed.FS` + SPA fallback trừ `/api/*`, `/healthz`, `/readyz`), xóa runtime container tĩnh riêng (`web.Dockerfile` thành build stage). Cả Topology A & B đều trỏ về 1 upstream duy nhất `backend:8080`. | **Yes** |
| `ARCH-007` | **High** | `claude_code_review_package.md` Sec 4.2, Sec 5.1, Sec 5.2 / `ADR-0003` | `//go:embed` không chấp nhận đường dẫn `..` (mâu thuẫn giữa `backend/migrations/` và `internal/platform/migrations/`); sơ đồ vẽ `identity --> httpx` trong khi `httpx` chứa AuthN middleware → import cycle; `health --> platform/sqlite` mâu thuẫn giữa 2 tài liệu; thiếu hàng `httpx` trong bảng `depguard`. | Không biên dịch được Go ngay ngày 1 của Phase 2; `depguard` fail giả hoặc bị buộc phải nới lỏng. | Đặt `embed.go` ngay trong `backend/migrations/` (hoặc chuyển `.sql` vào `internal/platform/migrations/sql/`); ngắt vòng `identity` ↔ `httpx` theo hướng 1 chiều; `internal/health` chỉ dùng interface stdlib (không import `platform/sqlite` hay `ports`); bổ sung rule `httpx` vào bảng `depguard`. | No |
| `ARCH-008` | **High** | `phase1_architecture_design.md` Sec 1.2, Sec 7.2 / `ADR-0001`, `ADR-0007`, `ADR-0010` | Không tài liệu hóa việc đổi password mặc định `admin:admin` của Gonic và tạo service account ít quyền; thiếu `pids_limit` chống `ffmpeg` fork storm; `/readyz` gọi Gonic không giới hạn timeout/cache có thể kéo sập toàn bộ Backend khi Gonic đang scan thư viện. | Gonic chạy mặc định `admin:admin` trong mạng nội bộ; proxy/Docker đánh dấu Backend unhealthy khi Gonic bận scan nhạc; `ffmpeg` transcode làm nổ RAM/PID. | `/readyz` chỉ trả `503` khi App DB/migration lỗi hoặc đang shutdown (Gonic là soft status có timeout 1s + cache 5–10s); thêm runbook bootstrap Gonic credentials; đặt `pids_limit` trong Compose; mặc định stream trực tiếp (`format=raw`) trừ khi yêu cầu transcode. | No |
| `ARCH-009` | **Medium** | `phase1_architecture_design.md` Sec 3, Sec 7.2, Sec 10 / `D-003`, `D-008`, `D-010`, `D-012` | Over-engineering cho quy mô 1–10 users: `internal/platform/worker` không có bất kỳ job thực nào trong BaseCore; listener `/metrics` thứ hai không có consumer; `MediaCatalogPort` chưa có caller; 22+ file markdown trước dòng code đầu tiên; rate-limiter map chỉ có periodic eviction (không có hard entry cap). | Code chết cần bảo trì, có thể phải bỏ khi cần durable SQLite job; tài liệu nhanh chóng lệch nhau giữa 3 AI agent; burst IPv6 làm phình RAM rate-limiter giữa hai chu kỳ dọn dẹp. | Hoãn `internal/platform/worker` (dùng `errgroup.SetLimit` khi cần) và hoãn implement `/metrics`; giữ `MediaCatalogPort` ở mức tối thiểu (`Ping`); gom 8 file root `.md` về 4 file cốt lõi; thêm hard max-entries + LRU eviction cho rate limiter. | **Yes** |
| `ARCH-010` | **Medium** | `claude_code_review_package.md` Sec 3 (`OC-4`), Sec 9 / `ADR-0008` | Node.js `26.x` là dải version (chưa pin exact patch); thiếu pin `golangci-lint` v2 (`>= v2.13.0` mới hỗ trợ Go `1.27` và yêu cầu `.golangci.yml` `version: "2"`); chưa chốt `encoding/json` v1 hay `v2` (Go 1.27); máy Windows lệch nặng (`go1.26.0`, `pnpm 10.6.2` dính CVE `cross-spawn`, `node 22.14.0`, thiếu `gcc`). | CI lỗi schema `.golangci.yml` ngay lần chạy đầu; lệch hành vi giữa local và CI; Go `1.26.0` không build được `go 1.27.5` hoặc tự tải toolchain ngầm. | Pin exact Node `26.x.y` Active LTS và `golangci-lint v2.13.x` (`version: "2"`); đặt `GOTOOLCHAIN=local` trong CI; chốt dùng `encoding/json` (v1) thống nhất; bắt buộc pre-flight nâng cấp toolchain local (hoặc dev container) ở Ngày 0 Phase 2. | No |
| `ARCH-011` | **Medium** | `phase1_architecture_design.md` Sec 1.2, Sec 5, Sec 7.5 / `D-010`, `D-011`, `ADR-0009` | `handoff/current.md` xung đột trực tiếp với đường dẫn mặc định `docs/handoff.md` của skill `handoff`; ma trận ownership cho phép 2 agent sửa chung `internal/app`, `apps/web/src`, `tests/`; không có cơ chế branch/worktree isolation và `CODEOWNERS` bảo vệ `.golangci.yml`/`docs/adr/`. | Split-brain giữa `docs/handoff.md` và `handoff/current.md`; ghi đè code chưa commit khi 2 agent làm song song trên 1 working tree; agent có thể tự nới lỏng `depguard`. | Thống nhất dùng `docs/handoff.md` (bỏ thư mục `handoff/` dư thừa) hoặc cấm tuyệt đối `docs/handoff.md` bằng CI check; áp dụng single-writer ownership theo thư mục + git branch/worktree; thêm `.github/CODEOWNERS`. | **Yes** |
| `ARCH-012` | **Medium** | `claude_code_review_package.md` Sec 8 / `D-007`, `ADR-0006` | Ngân sách RAM 3.5 GB thiếu container `web`, đánh giá Host OS + Dockerd (~450 MB) hơi lạc quan, `GOMEMLIMIT=400MiB` trong `mem_limit=512M` quá sát (dễ OOM khi overshoot), thiếu `cpus`/`pids_limit` và chưa định nghĩa kịch bản benchmark cụ thể. | OOM-kill bất ngờ khi tải đỉnh (scan + transcode + login) mà không có baseline đo đạc thực tế để tinh chỉnh. | Hạ `GOMEMLIMIT=360MiB` (trong `512M`), giới hạn body JSON `1 MiB`, thêm `cpus`/`pids_limit`, hợp nhất static serving vào `backend` (`ARCH-006`), và định nghĩa kịch bản benchmark Phase 3 rõ ràng. | No |
| `ARCH-013` | **Medium** | `claude_code_review_package.md` Sec 4.5 / `D-003`, `D-013`, `ADR-0003` | Sơ đồ shutdown giả định sai rằng `http.Server.Shutdown(15s)` tự hủy `r.Context()` của streaming request; đồng thời `stop_grace_period` mặc định của Docker là `10s` (< `15s` của app). | Khi `docker compose down` trong lúc có người nghe nhạc, `Shutdown` treo đủ 10s rồi bị Docker gửi `SIGKILL`, cắt ngang SQLite trước khi kịp checkpoint/close. | Cắm `BaseContext` (hoặc `streamCtx` hủy sau grace 2s khi nhận `SIGTERM`) để ngắt stream chủ động; đặt `SHUTDOWN_TIMEOUT=10s` và `stop_grace_period: 20s` trong Compose; thêm test shutdown khi đang stream. | No |
| `ARCH-014` | **Low** | `phase1_architecture_design.md` Sec 1.2, Sec 7.2, Sec 10 (`AC-6`, `AC-7`) | Ranh giới BaseCore cho `identity/` và `00001_baseline_schema.sql` chưa nêu rõ việc AuthN middleware trong BaseCore được test bằng in-memory mock `SessionStore` (chưa tạo bảng `users`/`sessions`). | Codex dễ tạo sớm bảng `users`/`sessions` sơ sài vào migration `00001` gây nợ schema cho Phase 3. | Ghi rõ trong `SPEC.md`/`AC-6`/`AC-7`: `00001` chỉ có bảng `app_meta`; `identity` trong BaseCore chỉ gồm contract + Argon2id helper + middleware test bằng mock store. | No |
| `ARCH-015` | **Low** | `claude_code_review_package.md` Sec 6; `phase1_architecture_design.md` Sec 8 | `ADR-0001`–`ADR-0010` hiện chỉ là bảng tóm tắt 1 dòng, thiếu Context, Decision Drivers, Alternatives chi tiết, Consequences và Reversibility; `ADR-0006` và `ADR-0008` gom quá nhiều chủ đề. | Co-sign các bản tóm tắt 1 dòng khiến team triển khai tự suy diễn chi tiết kỹ thuật quan trọng. | Mở rộng `ADR-0001`–`ADR-0010` theo chuẩn MADR đầy đủ (nhúng các chốt kỹ thuật từ `ARCH-001`–`ARCH-014`) trước khi chuyển trạng thái sang `Accepted`. | No |
| `ARCH-016` | **Low** | `phase1_architecture_design.md` Sec 7.1, Sec 10 (`AC-10`) / `ADR-0002` | Thiếu Workbox `navigateFallbackDenylist` cho `/api/*`, `/healthz`, `/readyz`, `/metrics` và thiếu ma trận `Cache-Control` cho `index.html`, `sw.js`, hashed assets, và private API (`Vary: Cookie`). | Mở trực tiếp `/healthz` hoặc link stream trên trình duyệt đã cài PWA bị Workbox chặn và trả về `index.html`; nguy cơ cache lệch phiên trên thiết bị dùng chung trong gia đình. | Cấu hình `navigateFallbackDenylist` trong `vite.config.ts`; ép `Cache-Control: no-cache` cho `index.html`/`sw.js`, `immutable` cho assets băm, và `no-store` + `Vary: Cookie` cho `/api/*`; thêm Playwright smoke test cho direct navigation `/healthz`. | No |

---

## 3. Detailed Findings

### [Critical] ARCH-001: Host-Cron `VACUUM INTO` Xung Đột Với Container Non-Root UID, Docker Volumes và Single-Writer Isolation

- **Category:** Database / Backup & Recovery / Container Security
- **Affected decision/ADR:** `D-004`, `D-014`, `OC-3`, `ADR-0004`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 3 (`OC-3`), Sec. 6 (`ADR-0004`), Sec. 9 (#9); Blueprint Sec. 1.3 (`OC-3`), Sec. 3 (`internal/platform/sqlite`), Sec. 6.3
- **Problem:** Thiết kế có 3 mâu thuẫn/bẫy vận hành nghiêm trọng quanh backup SQLite:
  1. `ADR-0004` và Sec. 7.2 thiết lập mô hình **1 Writer duy nhất trong Go** (`modernc.org/sqlite`), nhưng `OC-3` và Sec. 6.3 lại cho **host cron/systemd** chạy một tiến trình `sqlite3` bên ngoài để thực thi `VACUUM INTO` trực tiếp lên file `app.db` đang chạy live.
  2. Nếu host cron chạy bằng `root` (mặc định của `/etc/cron.d` hoặc `systemd` không đặt `User=`), tiến trình `sqlite3` trên host có thể checkpoint/tạo lại file `app.db-wal` hoặc `app.db-shm` với owner `root:root`. Container Go chạy non-root (UID `65532`) sẽ lập tức mất quyền ghi!
  3. Sec. 3 vẫn liệt kê *"VACUUM INTO backup helper"* bên trong `backend/internal/platform/sqlite`, mâu thuẫn với `scripts/backup-sqlite.sh` chạy ngoài host. Ngoài ra, nếu Compose dùng Docker named volume thay vì bind mount, script trên host không có đường dẫn chuẩn và phụ thuộc vào việc host đã cài gói `sqlite3` hay chưa.
- **Why it matters:** Cơ chế backup nhằm bảo vệ dữ liệu lại trở thành nguồn gây downtime hoặc hỏng quyền ghi ngay trong giờ chạy thực tế.
- **Concrete failure scenario:** 03:00 sáng, systemd timer trên VPS chạy `scripts/backup-sqlite.sh` dưới quyền `root`. `app.db` đang idle nên `sqlite3` mở DB, thực hiện WAL checkpoint/recreate `-shm` thuộc sở hữu `root:root 0644`, rồi tạo snapshot thành công. 07:00 sáng, thành viên gia đình đăng nhập; Go Backend (UID `65532`) cố `INSERT` session mới và thất bại hoàn toàn với `attempt to write a readonly database (SQLITE_READONLY)` cho đến khi admin SSH vào `chown` thủ công.
- **Recommended remediation:**
  - Giữ nguyên **host cron / systemd timer** làm bộ lập lịch (`OC-3`, không tạo container backup thường trực).
  - Tuy nhiên, `scripts/backup-sqlite.sh` **không gọi `sqlite3` của host trực tiếp lên file DB live**, mà kích hoạt backup thông qua chính Go Backend với đúng UID `65532` (cách sạch nhất: Go Backend expose một lệnh nội bộ qua Unix domain socket mount chung hoặc loopback admin trigger để thực thi `VACUUM INTO` ngay trên `Writer` handle đang chạy — đảm bảo 100% cùng phiên bản `modernc.org/sqlite`, cùng UID, tôn trọng hàng đợi single-writer và `busy_timeout`).
  - Hoặc nếu chạy CLI độc lập (`docker exec --user 65532:65532 backend /server -backup-out ...`), bắt buộc đặt `PRAGMA busy_timeout=5000`, dùng bind-mount/volume có UID đồng nhất, và kiểm tra dung lượng trống `>= 2x` kích thước DB trước khi chạy.
- **Trade-offs:** Thêm một cơ chế trigger backup nội bộ (Unix socket hoặc subcommand trong Go binary, ~40 dòng code) đổi lại loại bỏ hoàn toàn phụ thuộc `sqlite3` trên host, tránh lỗi quyền `root` và tránh khác biệt phiên bản SQLite.
- **Confidence:** High

---

### [Critical] ARCH-002: Hardening `non-root` + `cap_drop: [ALL]` + `read_only: true` Làm Crash-Loop Gonic, Caddy và Backend Distroless Ngay Khi Boot

- **Category:** Infrastructure / Container Security
- **Affected decision/ADR:** `D-006`, `OC-1`, `OC-2`, `ADR-0006`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 6 (`ADR-0006`), Sec. 7, Sec. 9 (#5); Blueprint Sec. 7.3, Sec. 8 (`ADR-0006`)
- **Problem:** Thiết kế áp đồng loạt `non-root UID/GID (65532 / 1000)`, `read_only: true` + `tmpfs: /tmp`, `cap_drop: [ALL]`, `no-new-privileges: true` nhưng bỏ qua các ràng buộc runtime thực tế của từng image:
  1. **`sentriz/gonic`:** Image chính thức mặc định `EXPOSE 80` / `GONIC_LISTEN_ADDR=:80`. Trên Linux mặc định, tiến trình non-root bị drop `CAP_NET_BIND_SERVICE` **không thể bind port `< 1024`**. Ngoài ra Gonic cần quyền ghi vào `/data` (`gonic.db`, `-wal`, `-shm`), `/cache` (transcode + cover), `/playlists`, `/podcasts` và `/tmp`.
  2. **Caddy (Topology A):** Caddy cần bind `:80` và `:443` để cấp phát ACME TLS và phục vụ HTTPS, đồng thời cần ghi chứng chỉ/state vào `/data` và `/config`. Với `cap_drop: [ALL]` + `read_only: true` (chỉ có `/tmp`), Caddy sẽ chết ngay khi khởi động.
  3. **Go Backend (distroless `65532:65532`):** SQLite tạo file `-wal` và `-shm` ngay trong cùng thư mục với `app.db` (ví dụ `/data`). Image `gcr.io/distroless/static:nonroot` không tự tạo thư mục `/data` có owner `65532:65532`; khi Docker mount volume mới, thư mục có thể mang quyền `root:root 0755`.
- **Why it matters:** Kiến trúc hạ tầng trên giấy không thể khởi chạy được trong thực tế mà không phá bỏ hoặc sửa gấp các chính sách bảo mật khi deploy.
- **Concrete failure scenario:** Khi chạy `docker compose --profile caddy up -d` lần đầu trên VPS Linux: `gonic` exit với `listen tcp :80: bind: permission denied`; `caddy` exit với `listen tcp :443: bind: permission denied` và `mkdir /data/caddy: read-only file system`; `backend` exit với `unable to open database file (14)` vì UID `65532` không thể tạo `app.db-wal` trong `/data` thuộc quyền `root`.
- **Recommended remediation:** Quy định rõ từng container contract trong `ADR-0006` và `DEPLOYMENT.md`:
  - **`gonic`:** Bắt buộc đặt `GONIC_LISTEN_ADDR=0.0.0.0:4747` (unprivileged port, chỉ listen trong `media_internal`), mount writable volumes `/data` và `/cache` (cùng `tmpfs` cho `/tmp` và nếu cần `/playlists`, `/podcasts`), chạy với `user: "${PUID:-1000}:${PGID:-1000}"` kèm bước `chown` rõ ràng trong runbook.
  - **`caddy`:** Hoặc giữ `cap_drop: [ALL]` + `cap_add: [NET_BIND_SERVICE]`, hoặc cấu hình Caddy listen `:8080`/`:8443` và dùng Docker port mapping `80:8080`, `443:8443`; bắt buộc mount persistent volumes cho `/data` và `/config`.
  - **`backend`:** Trong `backend.Dockerfile` (builder stage), tạo thư mục `/data` và `COPY --from=builder --chown=65532:65532 /empty-data /data` vào stage distroless; thêm `tmpfs: [/tmp:noexec,nosuid,size=64m]`.
- **Trade-offs:** Yêu cầu cấu hình tường minh từng service trong Compose và tài liệu hóa bước khởi tạo quyền thư mục host (nếu dùng bind mount), nhưng đảm bảo hardening hoạt động thật 100% thay vì bị tắt đi để chữa cháy.
- **Confidence:** High

---

### [Critical] ARCH-003: Argon2id Thiếu Giới Hạn RAM/Concurrency (OOM DoS), Sai Thứ Tự Middleware CSRF/AuthN và Thiếu Hợp Đồng Session Security

- **Category:** Authentication & Security / Resource Exhaustion
- **Affected decision/ADR:** `D-005`, `D-007`, `ADR-0005`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 4.3, Sec. 6 (`ADR-0005`), Sec. 9 (#6); Blueprint Sec. 6.1, Sec. 7.2, Sec 7.3
- **Problem:** Có 3 lỗ hổng thiết kế nghiêm trọng trong `ADR-0005`:
  1. **Argon2id OOM-Kill DoS:** `ADR-0005` bắt buộc dùng Argon2id nhưng không quy định `m` (memory), `t` (time), `p` (parallelism) và **không có semaphore giới hạn số phép băm chạy song song**. Với container Backend bị trần cứng `mem_limit: 512M` (`GOMEMLIMIT=400MiB`), nếu dùng cấu hình mặc định phổ biến `m=64 MiB`, chỉ cần **6–8 request đăng nhập song song** đã tiêu tốn `384–512 MiB` RAM đột ngột. Rate limiter theo IP không chống được botnet phân tán nhiều IP.
  2. **Thứ tự middleware mâu thuẫn (Bước 8 CSRF trước Bước 9 AuthN):** Trong Sec. 4.3 & Sec. 6.1, `8. Origin/CSRF Check (mutating)` nằm **trước** `9. Auth Session Lookup`. Nếu dự định dùng Synchronizer CSRF Token gắn với session (chuẩn vàng cho server-side session), middleware ở bước 8 **chưa có session** để đối chiếu token! Thiết kế cũng không nói rõ cơ chế CSRF cụ thể là Synchronizer Token, Double-Submit Cookie hay Fetch Metadata.
  3. **Thiếu các bất biến bảo mật bắt buộc của Auth:** Không quy định: (a) xoay (rotate) session ID khi đăng nhập/đổi quyền (chống Session Fixation), (b) tiền tố cookie `__Host-` khi `COOKIE_SECURE=true` (chống subdomain cookie tossing), (c) thời hạn idle vs absolute TTL và **throttle việc cập nhật `last_seen_at`** (nếu update SQLite mỗi request sẽ gây write-lock contention trên single-writer SQLite), (d) thực hiện dummy Argon2id verify khi username không tồn tại (chống user enumeration timing side-channel), (e) cách tạo tài khoản `admin` đầu tiên an toàn (tránh endpoint `/register` mở công khai).
- **Why it matters:** Một lỗi bảo mật hoặc thiếu giới hạn bộ nhớ ở lớp xác thực có thể đánh sập toàn bộ ứng dụng của mọi người dùng chỉ với vài request HTTP đơn giản.
- **Concrete failure scenario:** Kẻ tấn công gửi đồng thời 10 request `POST /api/v1/auth/login` từ 10 IP khác nhau (vượt qua per-IP rate limit). Backend chạy 10 goroutine Argon2id × 64 MiB = 640 MiB vượt trần `512M` của container; Linux OOM-killer bắn `SIGKILL` (exit 137) ngay lập tức, cắt đứt toàn bộ phiên nghe nhạc đang chạy và để lại SQLite chưa kịp checkpoint.
- **Recommended remediation:**
  - Chốt cứng trong `ADR-0005`: Argon2id `m = 19456` KiB (19 MiB, chuẩn OWASP tối thiểu) hoặc `32768` KiB (32 MiB), `t = 2`–`3`, `p = 1`, `keyLen = 32`, `saltLen = 16`, **bắt buộc đi qua global semaphore `maxConcurrentHashes = 2`** (timeout chờ 2s → trả `429`/`503`), khóa trần RAM Argon2id tối đa `<= 64 MiB` bất kể bao nhiêu IP tấn công.
  - Sửa chuỗi middleware: Bước 8 chỉ kiểm tra **`Origin` (so khớp `ALLOWED_ORIGINS`) + `Sec-Fetch-Site` (Fetch Metadata: chỉ nhận `same-origin` trên route thay đổi trạng thái) + ép `Content-Type: application/json`**; Bước 9 tra cứu Session; Bước 10 (sau AuthN) kiểm tra **session-bound CSRF token** cho mọi route mutating đã đăng nhập.
  - Bổ sung vào `ADR-0005`: `__Host-mypop_session` khi `COOKIE_SECURE=true`, xoay session ID sau login, phân tách `idle_ttl` (ví dụ 7 ngày) và `absolute_ttl` (30 ngày), chỉ cập nhật `last_seen_at` tối đa 1 lần mỗi 10 phút, dummy Argon2id khi không tìm thấy user, và tạo admin đầu tiên qua CLI flag/env-once (không mở signup công khai).
- **Trade-offs:** Giới hạn 2 hash song song có thể khiến người dùng thứ 3 đăng nhập cùng mili-giây phải đợi ~150–300ms — hoàn toàn vô hình ở quy mô 1–10 người dùng nhưng loại bỏ tuyệt đối nguy cơ OOM-kill.
- **Confidence:** High

---

### [High] ARCH-004: Cấu Hình SQLite WAL Thiếu `_txlock=immediate`, Thiếu `query_only(ON)` Cho Reader, Rủi Ro `temp_store(MEMORY)` và Nguy Cơ WAL Phình Vô Hạn

- **Category:** Database / Concurrency & Durability
- **Affected decision/ADR:** `D-004`, `D-007`, `ADR-0004`
- **File:** `phase1_architecture_design.md` & `claude_code_review_package.md`
- **Section:** Blueprint Sec. 7.2, Sec. 8 (`ADR-0004`); Package Sec. 6 (`ADR-0004`)
- **Problem:** Chuỗi DSN hiện tại (`_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)&_pragma=temp_store(MEMORY)`) mắc 4 lỗi vận hành phổ biến với `modernc.org/sqlite`:
  1. **Thiếu `_txlock=immediate` trên Writer:** Transaction mặc định trong SQLite là `DEFERRED`. Khi một transaction đọc trước (`SELECT`) rồi ghi sau (`UPDATE`/`INSERT`), SQLite cố nâng cấp read-lock lên write-lock; nếu có kết nối khác đang giữ lock, SQLite **trả lỗi `SQLITE_BUSY` ngay lập tức và bỏ qua `busy_timeout`**.
  2. **Reader pool không ép `query_only(ON)`:** Dù kiến trúc tách `Writer(1)` và `Reader(N=4)`, không có ràng buộc nào ở tầng SQLite ngăn một developer/Codex vô tình gọi `Reader.Exec("INSERT ...")`, phá vỡ hoàn toàn bảo đảm single-writer.
  3. **`_pragma=temp_store(MEMORY)` không an toàn dưới trần `512M`:** Các truy vấn `ORDER BY`/temp index hoặc `VACUUM` lớn sẽ đổ toàn bộ B-tree tạm vào RAM ngoài tầm kiểm soát chặt của Go GC. Đồng thời chưa giới hạn `cache_size` cho từng kết nối trong pool (`1 writer + 4 readers`).
  4. **Nguy cơ WAL phình không kiểm soát & thiếu checkpoint khi tắt máy:** Một `*sql.Rows` bị quên gọi `.Close()` sẽ giữ read-mark vĩnh viễn khiến SQLite không thể auto-checkpoint file `-wal`; và khi graceful shutdown cần gọi `PRAGMA wal_checkpoint(TRUNCATE)` sau khi đóng Reader pool.
- **Why it matters:** Gây lỗi `database is locked` khó tái hiện, rò rỉ dung lượng đĩa từ file `-wal`, hoặc OOM-kill bất ngờ.
- **Concrete failure scenario:** Một truy vấn danh sách trong Phase 3 vô tình quên `defer rows.Close()` trong nhánh lỗi sớm, giữ một read snapshot mở nhiều giờ. Mọi bản ghi session/playback mới dồn vào `app.db-wal` không checkpoint được cho đến khi file `-wal` phình hàng trăm MB, làm chậm toàn bộ phép đọc và tăng thời gian hồi phục sau restart.
- **Recommended remediation:**
  - Tách DSN rõ ràng:
    - **Writer (`MaxOpenConns(1)`, `MaxIdleConns(1)`, `ConnMaxLifetime(0)`):** `?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)&_pragma=cache_size(-8000)&_txlock=immediate`
    - **Reader (`MaxOpenConns(4)`):** `?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=query_only(ON)&_pragma=cache_size(-4000)`
  - Bỏ `_pragma=temp_store(MEMORY)` (để mặc định `FILE`).
  - Bắt buộc bật linter `sqlclosecheck` và `rowserrcheck` trong `.golangci.yml`.
  - Trong graceful shutdown: đóng `Reader` pool trước → chạy `PRAGMA wal_checkpoint(TRUNCATE)` trên `Writer` (có timeout ngắn 2s) → đóng `Writer`.
- **Trade-offs:** `cache_size` giới hạn (8 MB writer + 4×4 MB reader = tối đa 24 MB) và `temp_store=FILE` có thể chậm hơn vài mili-giây trên truy vấn cực lớn (không xảy ra ở 1–10 user) nhưng đảm bảo tính dự đoán được về RAM và không bao giờ dính deadlock nâng cấp lock.
- **Confidence:** High

---

### [High] ARCH-005: Media Streaming Proxy Thiếu Chống Rò Rỉ Credential Qua `*url.Error`, Thiếu Contract Safari/Transcoding và Thiếu Bảo Vệ Slow-Client / Reverse Proxy Buffering

- **Category:** Media Streaming / Security / Reliability
- **Affected decision/ADR:** `D-013`, `D-007`, `D-008`, `ADR-0010`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 4.4, Sec. 6 (`ADR-0010`), Sec. 7, Sec. 9 (#7); Blueprint Sec. 6.2, Sec. 7.2, Sec. 8 (`ADR-0010`)
- **Problem:** Hợp đồng streaming hiện mới mô tả kịch bản lý tưởng (`GET` + `Range` → `206`), thiếu 6 cơ chế sống còn:
  1. **Rò rỉ credential Subsonic qua Go `*url.Error`:** Mọi lỗi từ `http.Client.Do(req)` (timeout, EOF, connection refused) đều được Go bọc trong `*url.Error` mà phương thức `.Error()` **in nguyên URL đầy đủ bao gồm query string `?u=...&t=...&s=...&p=...`**. Redact key trong `slog` **KHÔNG** chặn được chuỗi lỗi nằm trong trường `err`!
  2. **Tương thích iOS Safari & `<audio>`:** Safari gửi `HEAD` và probe `Range: bytes=0-1` trước khi phát, yêu cầu phản hồi chuẩn `Accept-Ranges: bytes`, `Content-Range`, `Content-Length`, `ETag`, `If-Range` và `416 Range Not Satisfiable`.
  3. **Gonic transcoding cache-miss trả `200 OK` thay vì `206`:** Khi Gonic gọi `ffmpeg` transcode lần đầu (chưa có trong `GONIC_CACHE_PATH`), kích thước file đầu ra chưa biết trước nên Gonic có thể trả `200 OK` chunked (không có `Content-Length`), chỉ khi cache xong mới trả `206`. Proxy cần xử lý sạch cả `200`, `206`, `304`, `416`.
  4. **Thiếu per-chunk write deadline & giới hạn stream đồng thời:** Vì bỏ `Server.WriteTimeout` cho route stream, một client mạng di động bị treo TCP (hoặc slowloris) có thể giữ mở goroutine + upstream connection + tiến trình `ffmpeg` vô thời hạn.
  5. **Reverse proxy buffering (`X-Accel-Buffering`):** Với Topology B dùng Nginx ngoài, Nginx mặc định bật `proxy_buffering on`, sẽ kéo toàn bộ file FLAC vào RAM/đĩa của Nginx trước khi gửi cho browser, phá hủy độ trễ seek và vô hiệu hóa việc hủy context khi client đóng tab!
  6. **Xung đột với Middleware chung:** Tua nhạc nhanh tạo 5–15 request `Range` trong 2 giây, rất dễ bị rate limiter API chung chặn bằng `429`. Ngoài ra, các middleware bọc `http.ResponseWriter` (access log, security headers) nếu không implement `Unwrap() http.ResponseWriter` sẽ làm `http.ResponseController` không truy cập được `Flusher` và `SetWriteDeadline`.
- **Why it matters:** Lộ mật khẩu/token nội bộ vào log, hỏng tính năng nghe nhạc trên iPhone/Safari (nền tảng PWA quan trọng nhất), và tạo bề mặt DoS giữ tài nguyên vô hạn.
- **Concrete failure scenario:** (a) Gonic đang restart; một user bấm phát nhạc, `http.Client.Do` trả lỗi `Get "http://gonic:4747/rest/stream?id=9&u=svc&t=ab12...&s=xy99": dial tcp: connection refused` và `slog` ghi nguyên token xác thực vào file log. (b) User nghe nhạc trên iOS Safari qua Nginx ngoài và tua bài 4 lần liên tiếp → Nginx buffer file FLAC gây trễ nhiều giây, và lần tua thứ 4 bị rate limiter chặn `429`.
- **Recommended remediation:**
  - Trong `platform/gonic`, viết hàm bọc `doSanitized(req)` luôn `errors.As(err, &urlErr)` và xóa `urlErr.URL` (hoặc strip `RawQuery`) trước khi trả lỗi; viết unit test bắt buộc gây lỗi dial/timeout và assert không có `t=`, `s=`, `p=`, `u=` trong log lẫn `err.Error()`.
  - Trong vòng lặp copy chunk 32KB, sử dụng `rc := http.NewResponseController(w)` gọi `rc.SetWriteDeadline(time.Now().Add(30 * time.Second))` trước mỗi chunk và `rc.Flush()` định kỳ; đảm bảo mọi `ResponseWriter` wrapper trong `httpx` implement `Unwrap() http.ResponseWriter`.
  - Thêm semaphore giới hạn stream đồng thời (ví dụ: tối đa 4 stream/user, 16 stream toàn hệ thống) và đặt `X-Accel-Buffering: no`, `Cache-Control: private, no-store` trên response stream.
  - Bổ sung vào `ADR-0010`: hỗ trợ `HEAD`, forward `Range` & `If-Range`, pass-through `200`/`206`/`304`/`416` (`Content-Range`, `Accept-Ranges`, `Content-Type`, `Content-Length`, `ETag`), và cấp bucket rate-limit burst cao riêng cho `/api/v1/stream/*`.
- **Trade-offs:** Tăng nhẹ độ chi tiết của handler streaming (~50 dòng), đổi lại đạt độ tương thích trình duyệt thật và loại bỏ rò rỉ bí mật lẫn kẹt tài nguyên.
- **Confidence:** High

---

### [High] ARCH-006: Chiến Lược Phục Vụ Static SPA Ở Topology B (`OC-1`) Mâu Thuẫn Với `web.Dockerfile`, Gây Nguy Cơ Trùng Proxy và Gãy Cloudflare Tunnel

- **Category:** Infrastructure / Reverse Proxy Topology
- **Affected decision/ADR:** `D-002`, `D-006`, `OC-1`, `ADR-0006`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 3 (`OC-1`), Sec. 9 (#2), Sec. 10 (Probe #5); Blueprint Sec. 2.1, Sec. 3 (`infra/docker/web.Dockerfile`)
- **Problem:** Blueprint hiện mâu thuẫn giữa 2 lựa chọn chưa chốt:
  - Sec. 3 định nghĩa `infra/docker/web.Dockerfile` chạy riêng một container web tĩnh (`caddy/nginx static`).
  - Sec. 2.1 nói Topology A dùng Caddy phục vụ `apps/web/dist`, còn Topology B phục vụ *"bằng external proxy hoặc một container static riêng"*.
  - Nếu chạy `web.Dockerfile` cùng Caddy (Topology A) → tạo **2 web server/proxy trùng lặp** (vi phạm `D-006`/`OC-1`). Nếu không chạy `web` container ở Topology B với **Cloudflare Tunnel** (`cloudflared` trỏ về `http://127.0.0.1:8080`), người dùng truy cập `/` sẽ nhận `404` vì Go Backend không phục vụ SPA; còn nếu tách Nginx cấu hình riêng cho static + API, mọi rule `CSP`, `Cache-Control` cho `index.html`/`sw.js` và SPA fallback bị nhân đôi giữa `Caddyfile` và file config Nginx ngoài!
- **Why it matters:** Gây lỗi triển khai trực tiếp ở Topology B và nhân đôi nơi cấu hình bảo mật HTTP header (CSP/Cache-Control).
- **Concrete failure scenario:** Chủ dự án deploy trên máy chủ nhà dùng Cloudflare Tunnel (`OC-1` Topology B, tắt Caddy), trỏ tunnel về `http://127.0.0.1:8080`. Mọi request vào trang chủ trả `404 Not Found`; nếu bật thêm container `web` thì lại phải tạo thêm 2 ingress rule phân tách `/api/*` và `/` trong Cloudflare Tunnel và mất sự đồng nhất về header bảo mật.
- **Recommended remediation:** **Cho Go Backend trực tiếp phục vụ `apps/web/dist`** (dùng `os.DirFS` trỏ vào volume/thư mục static build ra từ multi-stage Dockerfile, hoặc `embed.FS`, có SPA fallback về `index.html` cho các route không bắt đầu bằng `/api/`, `/healthz`, `/readyz`, `/metrics`).
  - Xóa runtime static container riêng (`web.Dockerfile` trở thành stage `web-builder` trong cùng `Dockerfile` hoặc artifact build copy vào `backend` image).
  - Kết quả: Cả Topology A (Caddy overlay) lẫn Topology B (External Nginx / Cloudflare Tunnel) đều chỉ cần trỏ về **1 origin duy nhất `backend:8080`**. Toàn bộ `CSP`, `Cache-Control` (`no-cache` cho `index.html`/`sw.js`, `immutable` cho `/assets/*`), và SPA routing được test tự động bằng `go test` tại 1 nơi duy nhất!
- **Trade-offs:** Go Backend phục vụ ~500 KB–2 MB file tĩnh (JS/CSS/HTML) cho 1–10 user gia đình — chi phí CPU/RAM gần như bằng `0` (<1ms, browser cache mạnh), đổi lại bớt 1 container, bớt 1 điểm cấu hình trùng lặp, và làm Topology B (đặc biệt Cloudflare Tunnel) chạy ngay không cần cấu hình phức tạp. **Cần User Re-Approval** vì đơn giản hóa cấu trúc `infra/docker/web.Dockerfile` trong `D-006`/`OC-1`.
- **Confidence:** High

---

### [High] ARCH-007: Mâu Thuẫn Dependency Graph & Lỗi Biên Dịch Ngay Ngày 1 (`//go:embed ..`, Import Cycle `identity` ↔ `httpx`, Lệch Rule `depguard`)

- **Category:** Backend / Architecture & System Boundaries
- **Affected decision/ADR:** `D-003`, `D-012`, `ADR-0003`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 4.2, Sec. 5.1, Sec. 5.2; Blueprint Sec. 3, Sec. 4.1, Sec. 4.2, Sec. 7.2
- **Problem:** Có 4 lỗi/mâu thuẫn kỹ thuật cụ thể trong cấu trúc package Go:
  1. **`//go:embed` bất hợp lệ:** Cây thư mục đặt file SQL tại `backend/migrations/00001_baseline_schema.sql`, trong khi runner `goose + embed.FS` lại nằm tại `backend/internal/platform/migrations/`. Trình biên dịch Go **cấm tuyệt đối `..`** trong chỉ thị `//go:embed` — package trong `internal/platform/migrations` không thể embed `../../../migrations/*.sql`!
  2. **Import cycle `identity` ↔ `httpx`:** Sơ đồ 4.2 vẽ `Identity --> PlatformHTTP["platform/httpx (middleware contracts)"]`, nhưng Sec. 7.2 lại đặt `9. AuthN Session Middleware` (cần kiểu `SessionStore`/`Principal` từ `identity`) vào trong `internal/platform/httpx`! Bảng 5.2 lại cấm `identity` import `httpx` (chỉ cho stdlib + `argon2`), mâu thuẫn trực tiếp với Sơ đồ 4.2.
  3. **Mâu thuẫn `internal/health`:** Sơ đồ 4.2 và Blueprint Sec. 4.2 cho phép `health` import `platform/sqlite`, còn Package Sec. 5.2 lại yêu cầu chỉ dùng ping/readiness interface (đúng hơn về mặt thiết kế).
  4. **Thiếu rule `depguard` cho `internal/platform/httpx`:** Bảng 5.2 hoàn toàn quên liệt kê `internal/platform/httpx` và `internal/platform/migrations`, đồng thời dồn quá nhiều trách nhiệm (HTTP server, recovery, logging, rate limit, CSRF, auth, error envelope, validation) vào 1 package `httpx`.
- **Why it matters:** Nếu đưa bản vẽ hiện tại cho Codex triển khai Phase 2, code sẽ **không compile được** và ép Codex phải tự ý phá vỡ sơ đồ kiến trúc.
- **Concrete failure scenario:** Codex tạo đúng cây thư mục Sec. 3 và `.golangci.yml` theo Bảng 5.2. Lệnh `go build` báo ngay `invalid pattern syntax` trên `//go:embed ../../../migrations/*.sql` và `import cycle not allowed` giữa `internal/identity` và `internal/platform/httpx`.
- **Recommended remediation:**
  - Đặt `backend/migrations/embed.go` (`package migrations; //go:embed *.sql; var FS embed.FS`) rồi để `internal/platform/migrations` import `backend/migrations` (hoặc đưa thẳng `.sql` vào `backend/internal/platform/migrations/sql/`).
  - Xóa mũi tên `Identity --> PlatformHTTP`: `internal/identity` chỉ import stdlib + `argon2` (chứa `Principal`, `Role`, `SessionStore`, `Argon2id`); middleware AuthN nằm tại `internal/platform/httpx` import `internal/identity` một chiều (hoặc dùng interface mỏng).
  - Làm sạch `internal/health`: chỉ import stdlib (`type CheckFunc func(context.Context) error`), không import `platform/sqlite` hay `ports`; `internal/app` inject `db.PingContext` và `gonic.Ping` vào `health`.
  - Bổ sung đầy đủ hàng `internal/platform/httpx`, `internal/platform/migrations`, `backend/migrations` vào Bảng 5.2 trước khi viết `.golangci.yml`.
- **Trade-offs:** Không có trade-off tiêu cực — hoàn toàn khắc phục lỗi biên dịch và làm dependency graph thành DAG thuần túy.
- **Confidence:** High

---

### [High] ARCH-008: Rủi Ro Tích Hợp Gonic — Default Credentials `admin:admin`, Thiếu `pids_limit` Cho `ffmpeg`, và Bẫy `/readyz` Kéo Sập Backend

- **Category:** Integration / Security / Observability
- **Affected decision/ADR:** `D-001`, `D-008`, `D-013`, `ADR-0001`, `ADR-0007`, `ADR-0010`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 6 (`ADR-0001`, `ADR-0007`); Blueprint Sec. 1.2, Sec. 7.2, Sec. 9
- **Problem:**
  1. **Gonic khởi tạo với `admin:admin` mặc định:** Thiết kế nêu "một service account ít quyền do Backend quản lý" nhưng không có quy trình bootstrap đổi mật khẩu mặc định của Gonic hay tạo tài khoản non-admin khi deploy mới.
  2. **Không khóa chế độ stream mặc định & thiếu `pids_limit`:** `sentriz/gonic` có thể gọi `ffmpeg` transcode on-the-fly làm bùng nổ CPU/RAM/process. Không có `pids_limit` trên container `gonic` và chưa quy định mặc định Backend gọi `/rest/stream` ở chế độ `format=raw` (stream gốc, không transcode trừ khi client yêu cầu rõ).
  3. **Bẫy `/readyz` phụ thuộc Gonic:** Blueprint Sec. 7.2 để mở việc `/readyz` trả `503` khi Gonic chậm/lỗi. Nếu Docker `HEALTHCHECK` hoặc reverse proxy kiểm tra `/readyz` mỗi 15–30s mà `/readyz` gọi đồng bộ `/rest/ping` sang Gonic không có timeout ngắn/cache, một đợt quét thư viện nhạc lớn trên Gonic sẽ khiến proxy rút toàn bộ Backend khỏi luồng traffic!
- **Why it matters:** Lỗi một thành phần media phía sau làm gián đoạn toàn bộ ứng dụng, đồng thời để hở mật khẩu mặc định trong mạng container.
- **Concrete failure scenario:** Gonic quét 15.000 file FLAC và phản hồi `/rest/ping` mất 4 giây. Docker healthcheck / Caddy kiểm tra `/readyz`, bị timeout/503 liên tiếp 3 lần → Caddy ngắt kết nối toàn bộ người dùng khỏi MyPop-music dù Go Backend và SQLite hoàn toàn khỏe mạnh.
- **Recommended remediation:**
  - Chốt cứng ngữ nghĩa `/readyz`: chỉ trả `503` khi **SQLite DB lỗi, migration chưa khớp, hoặc tiến trình đang shutdown**. Trạng thái Gonic chỉ là **non-blocking soft status** (`"gonic": "ok" | "degraded" | "disabled"`), probe với timeout cứng `1s` và cache kết quả `5–10s` (tránh khuếch đại tải sang Gonic nếu `/readyz` bị gọi liên tục).
  - Thêm `pids_limit: 128` cho `gonic` và `64` cho `backend` trong Compose; mặc định proxy stream dùng `format=raw` (chỉ bật transcode có chủ đích ở phase sau kèm concurrency cap).
  - Ghi rõ bước bắt buộc trong `DEPLOYMENT.md`: đổi ngay mật khẩu `admin` mặc định của Gonic và tạo user service riêng không có quyền admin trước khi đưa vào vận hành.
- **Trade-offs:** Khi Gonic tạm ngừng, `/readyz` vẫn `200` (cho phép app web, auth và giao diện báo trạng thái hoạt động bình thường thay vì lỗi trắng 502/503 từ proxy), trong khi các route stream/catalog trả `503 SERVICE_UNAVAILABLE` có cấu trúc.
- **Confidence:** High

---

### [Medium] ARCH-009: Dấu Hiệu Over-Engineering Ở Quy Mô 1–10 Users (Worker Pool Rỗng, `/metrics` Chưa Có Consumer, `MediaCatalogPort` Sớm, 22+ File Markdown, Rate-Limiter Map Không Trần)

- **Category:** Minimalism / Architecture Scope / Operations
- **Affected decision/ADR:** `D-003`, `D-008`, `D-010`, `D-012`, `ADR-0003`, `ADR-0007`, `ADR-0009`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 5.1, Sec. 10 (Probe #7); Blueprint Sec. 3, Sec. 7.2, Sec. 10 (`AC-2`, `AC-8`)
- **Problem:** Có 5 thành phần đang bị làm quá mức cần thiết cho BaseCore (1–10 users):
  1. **`internal/platform/worker` (`AC-8`):** Không có **bất kỳ** background job thực tế nào trong BaseCore! Một worker pool trên kênh RAM mất hết job khi container restart; đến khi có tính năng thật (ví dụ import/convert), rất có thể lại cần bảng job bền vững trong SQLite hoặc chỉ cần `golang.org/x/sync/errgroup` với `SetLimit(N)`.
  2. **`internal/platform/metrics` + `METRICS_ADDR`:** Mở thêm một HTTP server listener thứ hai trong khi `D-008` đã khẳng định không dùng Prometheus/Grafana ở BaseCore là code chết + tăng độ phức tạp shutdown.
  3. **`MediaCatalogPort`:** Khác với `MediaStreamPort` (được xác minh thật bởi `AC-9`), `MediaCatalogPort` chưa có caller hay model domain thật trong BaseCore → dễ thiết kế sai chữ ký interface rồi phải đập đi viết lại.
  4. **22+ file tài liệu Markdown ở BaseCore:** 8 file `.md` ở root (`README`, `AGENTS`, `SPEC`, `ARCHITECTURE`, `DEVELOPMENT`, `TESTING`, `DEPLOYMENT`, `SECURITY`) + 10 ADR + `docs/architecture/` + `docs/decisions/` + `handoff/*`. Trùng lặp thông tin cực cao giữa `SPEC.md` vs `ARCHITECTURE.md` vs `docs/decisions/` vs `docs/adr/`.
  5. **Rate limiter in-memory chỉ dùng periodic eviction:** Nếu bị tấn công quét từ hàng trăm nghìn địa chỉ IPv6 giả/phân tán trong 10 giây trước khi timer dọn dẹp chạy, map IP vẫn có thể phình vô hạn và ăn hết RAM của container `512M`.
- **Why it matters:** Tăng gánh nặng bảo trì, tạo code chết ngay từ nền móng, và khiến tài liệu nhanh chóng mâu thuẫn nhau giữa 3 AI agent.
- **Concrete failure scenario:** (a) Đến Phase 3, tính năng đồng bộ cần durable job chịu restart, toàn bộ `internal/platform/worker` viết từ BaseCore bị bỏ xó. (b) Một bot quét IPv6 bơm 400k IP trong 5 giây làm map rate-limiter tăng đột biến trước chu kỳ eviction 1 phút, ép GC chạy liên tục hoặc OOM.
- **Recommended remediation:**
  - **Đề xuất hoãn (cần User Re-Approval đối với `D-003`/`D-010`):**
    - Hoãn `internal/platform/worker` (và `AC-8`) khỏi BaseCore; khi cần giới hạn goroutine dùng `errgroup.SetLimit(N)` hoặc thiết kế worker phù hợp với bài toán thật ở phase sau.
    - Hoãn implement `internal/platform/metrics` (chỉ giữ chỗ tài liệu trong `ADR-0007`).
    - Giữ `MediaStreamPort` đầy đủ (cho `AC-9`), còn `MediaCatalogPort` chỉ giữ tối thiểu `Ping(ctx)` (hoặc đặt tên `MediaHealthPort`) cho tới Phase Catalog.
    - Tinh gọn 8 file `.md` ở root xuống còn **4 file rõ vai trò**: `README.md` (quickstart + dev + test), `AGENTS.md` (luật cho AI agents), `ARCHITECTURE.md` (tổng quan kiến trúc + bảo mật + triển khai), và `docs/` (`adr/`, `decisions/`, `runbooks/`).
  - **Sửa ngay (không cần re-approval):** Bổ sung **hard max-entries cap** (ví dụ 10.000 keys) + LRU/eviction ngay khi đầy cho in-memory rate limiter.
- **Trade-offs:** Ít boilerplate hơn ~30% trong BaseCore, giảm mạnh rủi ro lệch tài liệu, và không mất bất kỳ đảm bảo an toàn hay khả năng mở rộng nào.
- **Confidence:** High

---

### [Medium] ARCH-010: Khoảng Trống Tương Thích & Tái Lập Của Toolchain Pinning (`OC-4`) — `Node 26.x` Chưa Pin Patch, Thiếu `golangci-lint v2.13+` và Drift Máy Windows

- **Category:** Toolchain & Development Environment / CI
- **Affected decision/ADR:** `OC-4`, `D-009`, `ADR-0008`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 3 (`OC-4` & Drift Table), Sec. 9 (#3, #4); Blueprint Sec. 1.4, Sec. 7.4
- **Problem:** Qua đối chiếu độc lập (tại ngày 2026-12-28):
  - **Go `1.27.5`**, **pnpm `10.34.10`**, và **Node.js `26.x` Active LTS (Lithium)** đều **hợp lệ, chính thức và được hỗ trợ** (không phải version ảo/EOL).
  - Tuy nhiên, có 4 khoảng trống chưa được chốt:
    1. **`Node 26.x` chưa phải exact pin:** Để `26.x` vi phạm nguyên tắc "pin exact versions" của chính `OC-4`.
    2. **Ràng buộc cứng của `golangci-lint` với Go `1.27`:** `golangci-lint` bắt buộc binary của nó phải được build bằng Go `>=` version trong `go.mod`. Hỗ trợ Go `1.27` chỉ bắt đầu từ **`golangci-lint v2.13.0+`**, và dòng `v2` bắt buộc `.golangci.yml` khai báo **`version: "2"`** cùng cú pháp `depguard` khác với v1!
    3. **Lệch toolchain nặng trên máy Windows dev:** `go1.26.0` không thể compile module `go 1.27.5` (trừ khi `GOTOOLCHAIN=auto` tự tải ngầm); `pnpm 10.6.2` trên Windows đang tồn tại lỗ hổng `cross-spawn` (`GHSA-ghv9-86vm-4v8m`) vừa được vá ở `10.34.10`; `node v22.14.0` lệch 4 major versions so với `26.x`; thiếu `golangci-lint` và `gcc` (`-race`).
    4. **Chưa chốt `encoding/json` v1 vs `encoding/json/v2`:** Go `1.27` đã chính thức đưa `encoding/json/v2` vào stdlib — nếu không quy định rõ, Codex có thể dùng lẫn lộn v1 và v2.
- **Why it matters:** Tạo sai lệch "chạy được trên máy dev, lỗi trên CI" và gây gãy CI ngay ngày đầu vì sai schema `.golangci.yml`.
- **Concrete failure scenario:** Ngày 1 Phase 2, Codex viết `.golangci.yml` theo cú pháp v1 quen thuộc; CI tải `golangci-lint v2.13.x` để chạy với Go `1.27.5` và fail ngay với lỗi config schema. Cùng lúc trên Windows, `pnpm install` bị Corepack từ chối hoặc chạy bằng `pnpm 10.6.2` sinh lockfile lệch định dạng merge-limit của `10.34.10`.
- **Recommended remediation:**
  - Chốt chính xác patch version Node.js Active LTS (ví dụ `26.13.x` / bản mới nhất ngày mở Phase 2) trong `.node-version`, `package.json#engines`, CI và Dockerfile.
  - Pin chính xác **`golangci-lint` `v2.13.2+`** (hoặc bản patch v2 mới nhất hỗ trợ Go 1.27) và quy định bắt buộc `.golangci.yml` dùng **`version: "2"`**.
  - Đặt `GOTOOLCHAIN=local` trong CI để cấm tải toolchain ngầm ngoài kiểm soát.
  - Quy định rõ trong `ADR-0003`: dùng thống nhất `encoding/json` (v1) cho BaseCore (trừ khi có ADR riêng chuyển sang `v2`).
  - Thực hiện bước **Pre-Flight Day 0** nâng cấp máy Windows dev lên Go `1.27.5`, pnpm `10.34.10`, Node `26.x.y`, `golangci-lint v2.13+` (hoặc chuẩn hóa chạy verify qua Docker container đã pin).
- **Trade-offs:** Tốn ~15 phút nâng cấp môi trường local ở Ngày 0, đổi lại đảm bảo 100% tái lập giữa dev, CI và production.
- **Confidence:** High

---

### [Medium] ARCH-011: Agent Governance Có Xung Đột Đường Dẫn Handoff (`handoff/` vs `docs/handoff.md`), Chồng Chéo Quyền Ghi và Thiếu Cơ Chế Bảo Vệ Cứng

- **Category:** Agent Governance / Repository
- **Affected decision/ADR:** `D-010`, `D-011`, `OC-5`, `ADR-0009`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 5.1, Sec. 6 (`ADR-0009`), Sec. 9 (#8); Blueprint Sec. 1.2, Sec. 5, Sec. 7.5
- **Problem:**
  1. **Split-brain đường dẫn handoff:** `handoff/current.md` đi ngược lại quy ước mặc định `docs/handoff.md`, `docs/memory.md`, `docs/decisions.md` của hệ sinh thái skill `handoff` và script `continuity.py`. Chỉ cần một agent chạy lệnh checkpoint chuẩn là sẽ tự sinh `docs/handoff.md`, tạo lại 2 nguồn sự thật song song!
  2. **Chồng chéo quyền sửa file khi chạy song song:** Bảng ownership (Sec. 5) ghi `Codex (impl) / Antigravity (integration)` cho `internal/app/`, `Codex / Antigravity (UI QA)` cho `apps/web/src/`, và `Shared` cho `tests/` và `handoff/`. Với 1 thư mục làm việc cục bộ duy nhất, không có luật **git branch/worktree isolation** hay **single-writer per directory**, chạy song song chắc chắn sinh xung đột ghi đè.
  3. **Thiếu hàng rào kỹ thuật bảo vệ quy tắc kiến trúc:** `AGENTS.md` chỉ là văn bản hướng dẫn. Không có `.github/CODEOWNERS` hay CI guard cho `AGENTS.md`, `docs/adr/`, `backend/.golangci.yml`, `.github/workflows/`.
- **Why it matters:** Làm mất tính toàn vẹn của "single source of truth" và dễ gây mất công sức khi nhiều AI agent cùng thao tác trên một repo.
- **Concrete failure scenario:** Antigravity chạy UI QA phát hiện lỗi theme trong `apps/web/src/app/`, tự sửa trực tiếp trên working tree cùng lúc Codex đang sửa router cùng thư mục → xung đột file hoặc mất bản vá; đồng thời skill `handoff` ghi trạng thái vào `docs/handoff.md` trong khi agent khác đọc `handoff/current.md` đã cũ.
- **Recommended remediation:**
  - **Đề xuất (cần User Re-Approval với `D-010`):** Giữ đường dẫn chuẩn `docs/handoff.md`, `docs/memory.md`, `docs/decisions.md`, `docs/sessions/` để khớp 100% với skill `handoff`, và **bỏ thư mục `handoff/` ở root** (hoặc nếu giữ `handoff/`, bắt buộc viết CI check fail nếu tồn tại `docs/handoff.md`).
  - Áp dụng **Single-Writer Ownership theo thư mục**: Codex sở hữu duy nhất quyền ghi vào `backend/` và `apps/web/src/`; Antigravity sở hữu `infra/`, `scripts/`, `.github/`, `tests/e2e/` (khi UI QA phát hiện bug trong `apps/web/src/`, Antigravity mở task/slice cho Codex sửa hoặc chạy tuần tự trên git branch riêng, tuyệt đối không 2 agent cùng sửa 1 working tree).
  - Thêm `.github/CODEOWNERS` yêu cầu duyệt thủ công cho `AGENTS.md`, `docs/adr/`, `backend/.golangci.yml`, `.github/workflows/`.
- **Trade-offs:** Tốc độ sửa vặt chéo vai trò chậm hơn một chút, đổi lại triệt tiêu xung đột merge và đảm bảo mọi thay đổi ranh giới kiến trúc đều có dấu vết kiểm soát.
- **Confidence:** High

---

### [Medium] ARCH-012: Ngân Sách RAM `3.5 GB` Thiếu Kiểm Chứng, `GOMEMLIMIT=400MiB` Quá Sát Trần `512M` và Thiếu Giao Thức Benchmark

- **Category:** Infrastructure & Resource Budget
- **Affected decision/ADR:** `D-007`, `ADR-0006`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 8; Blueprint Sec. 2.2, Sec. 9
- **Problem:**
  1. Bảng RAM bỏ sót container `web` (từ `web.Dockerfile`) và chưa tính đến `cloudflared`/Nginx ngoài (~40–100 MB) trong Topology B.
  2. Đặt `GOMEMLIMIT=400MiB` trong container `mem_limit: 512M` là **quá sát** vì `GOMEMLIMIT` là ngưỡng mềm (soft target) của Go GC — chỉ tính Go heap, không khống chế tức thời bộ nhớ stack, runtime overhead, hoặc peak cấp phát từ `modernc.org/sqlite` + Argon2id → dễ vượt `512M` và ăn `SIGKILL` trước khi GC kịp gom.
  3. Chưa ghi rõ giới hạn `cpus`, `pids_limit`, `http.MaxBytesReader` (ví dụ `1 MiB` cho JSON API), và chưa định nghĩa **kịch bản benchmark chuẩn** để hiện thực hóa yêu cầu "benchmark actually before locking final budget" của `D-007`.
- **Why it matters:** Các con số hiện tại hoàn toàn là ước lượng giấy; không có biên an toàn GC và không có bài đo cụ thể, hệ thống rất dễ bị OOM-kill ở tải hỗn hợp.
- **Concrete failure scenario:** Trên VPS 4 GB (3.5 GB khả dụng), 3 người dùng đồng thời phát nhạc có transcode trên Gonic + 1 người đăng nhập + một request JSON lỗi gửi body 20 MB (nếu `MaxBytesReader` không giới hạn chặt) → Go heap overshoot vượt `512M` trước khi GC dọn kịp, container bị OOM-kill.
- **Recommended remediation:**
  - Hạ `GOMEMLIMIT=360MiB` (chừa `152 MiB` biên an toàn trong `512M`), khóa `http.MaxBytesReader` = `1 MiB` cho JSON API.
  - Hợp nhất static serving vào `backend` (`ARCH-006`) để bảng RAM phản ánh đúng 100% số container thực tế.
  - Bổ sung vào `ADR-0006` các giá trị `cpus` khởi đầu (ví dụ `backend: 1.0`, `gonic: 1.5`, `caddy: 0.5`) và `pids_limit`.
  - Định nghĩa giao thức benchmark trong `TESTING.md` / `docs/architecture/`: đo RSS/PSS ở 5 trạng thái (idle, 5 direct streams, 2 concurrent ffmpeg transcodes, burst login với Argon2id semaphore, và chạy `VACUUM INTO` song song).
- **Trade-offs:** GC có thể chạy thường xuyên hơn một chút ở ngưỡng 360 MiB (không đáng kể cho 1–10 users), đổi lại tránh OOM-kill đột ngột.
- **Confidence:** High

---

### [Medium] ARCH-013: Graceful Shutdown Hiểu Sai Hành Vi `http.Server.Shutdown` Với Streaming và Xung Đột `stop_grace_period` 10s Của Docker

- **Category:** Backend / HTTP Server Lifecycle / Operations
- **Affected decision/ADR:** `D-003`, `D-013`, `ADR-0003`, `ADR-0010`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 4.5; Blueprint Sec. 6.3
- **Problem:** Hai lỗi vòng đời shutdown nghiêm trọng:
  1. Sơ đồ 4.5 / 6.3 ghi: `server.Shutdown(shutdownCtx 15s) -> In-flight requests drained (streaming contexts canceled)`. **Điều này sai với cơ chế của Go `net/http`!** `http.Server.Shutdown(ctx)` chỉ đóng listener và kết nối idle, sau đó **đợi** các handler đang chạy tự kết thúc — nó **KHÔNG hề tự động cancel `r.Context()`** của các kết nối audio streaming đang mở!
  2. Thời gian chờ mặc định của Docker trước khi bắn `SIGKILL` (`stop_grace_period`) là **`10s`**, nhỏ hơn `SHUTDOWN_TIMEOUT=15s` trong thiết kế!
- **Why it matters:** Mọi lần deploy/restart khi đang có người nghe nhạc sẽ biến thành hard-kill (`SIGKILL`) cắt ngang quá trình đóng và checkpoint SQLite WAL.
- **Concrete failure scenario:** Đang có 1 thành viên nghe một bài hát 5 phút. Admin chạy `docker compose up -d` để cập nhật bản mới. Go nhận `SIGTERM`, gọi `server.Shutdown(15s)` và bị chặn đứng vì handler streaming không nhận tín hiệu hủy context. Đúng giây thứ 10, Docker gửi `SIGKILL` giết tiến trình trước khi `Shutdown` hết hạn và trước khi SQLite kịp chạy `Close()`/`wal_checkpoint(TRUNCATE)`.
- **Recommended remediation:**
  - Tạo một `streamCtx, cancelStreams := context.WithCancel(context.Background())` (hoặc gắn vào `http.Server.BaseContext`); khi nhận `SIGTERM`, đánh dấu `/readyz = 503`, đợi ngắn `1–2s` (để proxy ngừng chuyển traffic mới), gọi `cancelStreams()` để chấm dứt ngay các kết nối audio stream kéo dài (nhưng vẫn để các JSON request ngắn hoàn tất trong `SHUTDOWN_TIMEOUT=10s`), sau đó đóng SQLite cleanly.
  - Khai báo rõ **`stop_grace_period: 20s`** trong `docker-compose.yml` (luôn lớn hơn `SHUTDOWN_TIMEOUT` ít nhất 5–10s).
  - Thêm integration test: mở một stream mock đang truyền liên tục, gửi tín hiệu shutdown, và assert server thoát sạch trong `< 3s` với `0` goroutine rò rỉ.
- **Trade-offs:** Người đang nghe nhạc sẽ bị ngắt stream sớm hơn ~2s khi restart (trình phát trên trình duyệt tự resume theo byte `Range`), đổi lại bảo vệ tuyệt đối tính toàn vẹn của SQLite và đảm bảo deploy nhanh, sạch.
- **Confidence:** High

---

### [Low] ARCH-014: Ranh Giới `identity/` và `00001_baseline_schema.sql` Trong BaseCore Còn Có Thể Gây Hiểu Nhầm Khi Triển Khai

- **Category:** Backend / Scope Governance
- **Affected decision/ADR:** `D-004`, `D-005`, `ADR-0004`, `ADR-0005`
- **File:** `phase1_architecture_design.md`
- **Section:** Sec. 1.2, Sec. 7.2, Sec. 10 (`AC-6`, `AC-7`)
- **Problem:** Sec. 7.2 quy định `00001_baseline_schema.sql` chỉ chứa bảng nền tối thiểu (`app_meta`), chưa có bảng nghiệp vụ; nhưng `AC-6` và Sec. 7.2 vẫn bao gồm AuthN Session Middleware và `internal/identity`. Chưa nói rõ rằng AuthN middleware trong BaseCore được kiểm thử với **in-memory mock `SessionStore`** chứ chưa tạo bảng `users`/`sessions` trong SQLite.
- **Why it matters:** Dễ dẫn đến việc Codex tự ý thêm bảng `users`/`sessions` sơ sài vào `00001` trước khi thiết kế xong nghiệp vụ Auth đầy đủ.
- **Concrete failure scenario:** Codex thêm bảng `users(id, username, password_hash)` thiếu cột `role`, `disabled_at`, `created_at` vào `00001_baseline_schema.sql` trong BaseCore, buộc phải viết thêm migration vá lỗi ngay khi bắt đầu Phase 3.
- **Recommended remediation:** Ghi tường minh trong `SPEC.md`, `AC-6` và `AC-7`: `00001_baseline_schema.sql` chỉ có bảng `app_meta`; `internal/identity` trong BaseCore chỉ gồm domain types (`Principal`, `Role`), `SessionStore` interface, `Argon2id` hasher có semaphore, và AuthN middleware kiểm thử bằng fake store.
- **Trade-offs:** Không có.
- **Confidence:** High

---

### [Low] ARCH-015: `ADR-0001`–`ADR-0010` Mới Chỉ Là Bảng Tóm Tắt 1 Dòng, Chưa Đạt Chuẩn ADR Để Co-Sign

- **Category:** Documentation & ADR Governance
- **Affected decision/ADR:** `ADR-0001`–`ADR-0010`
- **File:** `claude_code_review_package.md` & `phase1_architecture_design.md`
- **Section:** Package Sec. 6; Blueprint Sec. 8
- **Problem:** Cả 10 ADR đều đang ở trạng thái đề nghị co-sign nhưng mới chỉ có 1 dòng tóm tắt và 1 câu "alternatives rejected". Thiếu toàn bộ Context, Decision Drivers, đánh giá phương án thay thế, Consequences (tích cực & tiêu cực), và điều kiện đảo ngược (reversibility). Ngoài ra `ADR-0006` gom 3 quyết định lớn (Docker Compose + Reverse Proxy Topology + RAM Budget) và `ADR-0008` gom 2 quyết định (Testing Strategy + Toolchain Pinning/CGO).
- **Why it matters:** Co-sign một bảng 1 dòng không khóa được các hợp đồng kỹ thuật chi tiết, khiến các agent triển khai vẫn phải tự đoán.
- **Concrete failure scenario:** Sau khi co-sign, Codex triển khai `ADR-0005` với tham số Argon2id tự chọn và Double-Submit CSRF vì ADR không ghi rõ chi tiết hợp đồng.
- **Recommended remediation:** Trước khi chuyển sang `Accepted`, viết đầy đủ nội dung MADR (Context, Decision, Alternatives Considered, Consequences, Verification) cho từng ADR — đặc biệt bổ sung toàn bộ chốt kỹ thuật từ `ARCH-001` đến `ARCH-014` vào `ADR-0003`, `ADR-0004`, `ADR-0005`, `ADR-0006`, `ADR-0008`, `ADR-0010`.
- **Trade-offs:** Tốn thêm thời gian hoàn thiện tài liệu ở cuối Phase 1 nhưng loại bỏ mơ hồ khi bước vào Phase 2.
- **Confidence:** High

---

### [Low] ARCH-016: Thiếu `navigateFallbackDenylist` Cho Workbox PWA và Ma Trận `Cache-Control` / `Vary: Cookie` Cho Thiết Bị Gia Đình

- **Category:** Frontend / PWA / Security
- **Affected decision/ADR:** `D-002`, `D-013`, `ADR-0002`
- **File:** `phase1_architecture_design.md`
- **Section:** Sec. 7.1, Sec. 10 (`AC-10`)
- **Problem:** `ADR-0002` cấm SW cache `/api/*`, audio và `206`, nhưng chưa đề cập `navigateFallbackDenylist` của Workbox và chưa quy định chuẩn `Cache-Control` cho từng loại tài nguyên (`index.html`, `sw.js`, hashed assets, `/api/*`).
- **Why it matters:** Workbox mặc định chặn mọi navigation request (kể cả mở trực tiếp `/healthz` hay `/api/...` trên tab trình duyệt) và trả về `index.html`; đồng thời nếu `sw.js` hoặc `index.html` bị cache dài, cơ chế `registerType: 'prompt'` sẽ không nhận được bản cập nhật mới.
- **Concrete failure scenario:** Người dùng cài PWA rồi mở thử `/healthz` trên thanh địa chỉ để kiểm tra trạng thái server → Workbox chặn lại và trả về SolidJS App Shell thay vì JSON từ Backend. Trên máy tính bảng dùng chung của gia đình, nếu thiếu `Cache-Control: no-store` + `Vary: Cookie` trên `/api/*`, trình duyệt có thể hiển thị lại dữ liệu cache của thành viên trước đó.
- **Recommended remediation:**
  - Bắt buộc cấu hình `workbox.navigateFallbackDenylist: [/^\/api\//, /^\/healthz$/, /^\/readyz$/, /^\/metrics$/]` trong `vite.config.ts`.
  - Quy định ma trận header cứng (kiểm thử tự động): `index.html` & `sw.js` → `Cache-Control: no-cache`; `/assets/*` (hashed) → `Cache-Control: public, max-age=31536000, immutable`; `/api/*` → `Cache-Control: no-store` + `Vary: Cookie`.
  - Bổ sung kiểm thử Playwright: điều hướng trực tiếp tới `/healthz` sau khi SW active vẫn nhận được JSON từ Backend.
- **Trade-offs:** Không có.
- **Confidence:** High

---

## 4. Decision-by-Decision Review (`D-001`–`D-014` & `OC-1`–`OC-5`)

| Decision | Verdict | Reason | Required Action |
| :--- | :--- | :--- | :--- |
| `D-001` | **ACCEPT WITH CHANGES** | Phạm vi 1–10 users và ẩn hoàn toàn Gonic rất hợp lý, nhưng thiếu quy trình bootstrap đổi mật khẩu mặc định `admin:admin` của Gonic và tạo service account ít quyền (`ARCH-008`). | Ghi rõ quy trình provisioning Gonic non-admin service account và hợp đồng Subsonic API version (`v1.16.1`, token+salt) trong `ADR-0001` & `DEPLOYMENT.md`. |
| `D-002` | **ACCEPT WITH CHANGES** | SolidJS + Tailwind v4 + App-shell PWA tối giản là lựa chọn nhẹ và đúng; còn thiếu Workbox `navigateFallbackDenylist` và ma trận `Cache-Control` (`ARCH-016`). | Bổ sung `navigateFallbackDenylist` và `Cache-Control` (`no-cache` cho `index.html`/`sw.js`, `immutable` cho assets, `no-store` + `Vary: Cookie` cho `/api/*`) vào `ADR-0002`. |
| `D-003` | **ACCEPT WITH CHANGES** | Go Modular Monolith + `net/http` + Manual DI là tối ưu. Tuy nhiên có lỗi `//go:embed ..`, import cycle `identity` ↔ `httpx` (`ARCH-007`), hiểu sai `Server.Shutdown` với stream (`ARCH-013`), và worker pool chưa có caller thực (`ARCH-009`). | Sửa `embed.FS` & dependency graph; thêm `BaseContext`/stream cancel trên shutdown; chốt `encoding/json` v1; xin User Re-Approval để hoãn `internal/platform/worker` khỏi BaseCore. |
| `D-004` | **ACCEPT WITH CHANGES** | `modernc.org/sqlite` + `CGO_ENABLED=0` + WAL + `goose` rất phù hợp, nhưng DSN thiếu `_txlock=immediate` trên Writer, thiếu `query_only(ON)` trên Reader, dùng `temp_store(MEMORY)` rủi ro RAM và thiếu WAL checkpoint khi shutdown (`ARCH-004`). | Cập nhật Writer/Reader DSN tách biệt, bỏ `temp_store(MEMORY)`, giới hạn `cache_size`, bật `sqlclosecheck`, thêm `PRAGMA wal_checkpoint(TRUNCATE)` lúc shutdown. |
| `D-005` | **ACCEPT WITH CHANGES** | Opaque server-side session + Argon2id là chuẩn bảo mật cao, nhưng chưa khóa `m/t/p` + concurrency semaphore (nguy cơ OOM-kill), sai thứ tự CSRF/AuthN, thiếu session rotation, `__Host-` prefix, dummy hash và admin bootstrap (`ARCH-003`). | Bổ sung đầy đủ hợp đồng Argon2id (`m=19–32 MiB`, semaphore `max=2`), sửa thứ tự Fetch Metadata/Origin + CSRF sau AuthN, thêm session rotation & hard cap rate-limiter map. |
| `D-006` | **ACCEPT WITH CHANGES** | Docker Compose + mạng `media_internal` là hợp lý, nhưng cấu hình `non-root` + `cap_drop: [ALL]` + `read_only` sẽ làm crash Gonic (`:80`), Caddy (`:80`/`:443`) và distroless `/data` (`ARCH-002`); thiếu `stop_grace_period: 20s` (`ARCH-013`) và `pids_limit` (`ARCH-008`). | Sửa container runtime contract cho Gonic (`:4747`, `/data`, `/cache`), Caddy (`NET_BIND_SERVICE` hoặc port remap + `/data`, `/config`), Backend (`/data` UID `65532`); thêm `stop_grace_period: 20s` và `pids_limit`. |
| `D-007` | **ACCEPT WITH CHANGES** | Mục tiêu 3.5 GB hợp lý và có ý thức benchmark, nhưng `GOMEMLIMIT=400MiB` trong `512M` quá sát, bảng RAM thiếu container `web`, và chưa định nghĩa kịch bản benchmark (`ARCH-012`). | Hạ `GOMEMLIMIT=360MiB`, giới hạn JSON body `1 MiB`, hợp nhất static serving vào Backend (`ARCH-006`), bổ sung `cpus`/`pids_limit` và viết kịch bản benchmark Phase 3. |
| `D-008` | **ACCEPT WITH CHANGES** | `slog` JSON + `/healthz` + `/readyz` nhẹ gọn đúng tinh thần BaseCore; cần xử lý `/readyz` không bị treo theo Gonic (`ARCH-008`), chặn lộ URL trong `*url.Error` (`ARCH-005`), và hoãn implement `/metrics` listener (`ARCH-009`). | Chốt `/readyz` coi Gonic là non-blocking có timeout 1s + cache 5–10s; bắt buộc strip query string trên lỗi HTTP upstream; hoãn implement `/metrics` khỏi BaseCore. |
| `D-009` | **ACCEPT WITH CHANGES** | Chiến lược test đa tầng + tách `CGO_ENABLED=1 go test -race` trên Linux CI rất chuẩn; cần pin `golangci-lint v2 >= v2.13.2` (schema v2) cho Go 1.27 (`ARCH-010`) và thêm test cho stream shutdown + Subsonic redaction. | Cập nhật `ADR-0008` yêu cầu `golangci-lint v2.13+` (`version: "2"`), bật `sqlclosecheck`/`rowserrcheck`, thêm test shutdown khi đang stream và test chống lộ credential Subsonic. |
| `D-010` | **ACCEPT WITH CHANGES** | Monorepo gọn nhẹ là đúng, nhưng 8 file `.md` ở root + 10 ADR + `handoff/` tạo dư thừa và xung đột đường dẫn `docs/handoff.md` của skill `handoff` (`ARCH-009`, `ARCH-011`). | Xin User Re-Approval để bỏ thư mục `handoff/` (dùng `docs/handoff.md` chuẩn) và gộp 8 file `.md` ở root xuống còn 4 file chính. |
| `D-011` | **ACCEPT WITH CHANGES** | Phân vai 3 agent rõ ràng ở tầng chiến lược, nhưng thiếu single-writer ownership theo thư mục, thiếu luật branch/worktree isolation và thiếu `CODEOWNERS` bảo vệ file governance (`ARCH-011`). | Chốt single-writer per directory (Codex ghi `backend/` & `apps/web/src/`; Antigravity ghi `infra/`, `scripts/`, `.github/`, `tests/e2e/`), cấm 2 agent sửa cùng working tree, thêm `.github/CODEOWNERS`. |
| `D-012` | **ACCEPT WITH CHANGES** | Selective Ports & Adapters là đúng hướng để tránh over-engineering, nhưng `MediaCatalogPort` chưa có caller thật trong BaseCore (`ARCH-009`). | Giữ `MediaStreamPort` đầy đủ cho `AC-9`; giữ `MediaCatalogPort` tối thiểu (`Ping`) hoặc hoãn các method catalog cho tới Phase Catalog. |
| `D-013` | **ACCEPT WITH CHANGES** | Streaming proxy do Backend kiểm soát là thiết kế đúng, nhưng thiếu xử lý Safari `HEAD`/`Range: bytes=0-1`/`416`/transcode `200`, thiếu `X-Accel-Buffering: no`, thiếu per-chunk write deadline, stream semaphore, seek rate-limit và URL error redaction (`ARCH-005`). | Hoàn thiện hợp đồng streaming trong `ADR-0010` với 6 yêu cầu bổ sung của `ARCH-005` và đưa vào `AC-9`. |
| `D-014` | **ACCEPT WITH CHANGES** | Yêu cầu backup nhất quán + `PRAGMA integrity_check` + restore drill là rất tốt, nhưng cách thực thi bằng host `root` `sqlite3` xung đột với container non-root (`ARCH-001`). | Chuyển thực thi `VACUUM INTO` vào đúng tiến trình/UID của Go Backend (vẫn kích hoạt bởi host cron/systemd timer), kèm kiểm tra disk headroom `>= 2x`. |
| `OC-1` | **ACCEPT WITH CHANGES** | Hỗ trợ cả Caddy overlay và external proxy (không duplicate proxy) là đúng, nhưng cần chốt dứt khoát việc phục vụ static SPA trong Topology B (`ARCH-006`). | Xin User Re-Approval cho phương án Go Backend trực tiếp phục vụ `apps/web/dist` để cả Topology A & B đều proxy về 1 origin `backend:8080` duy nhất, xóa static web container riêng. |
| `OC-2` | **ACCEPT** | Hỗ trợ multi-platform `linux/amd64` + `linux/arm64` và kiểm tra `uname -m` trước deploy là chuẩn xác và không có mâu thuẫn. | Xác minh digest multi-arch của `sentriz/gonic` và base images ở Ngày 0 Phase 2 (kèm kiểm tra non-root UID trên cả 2 kiến trúc). |
| `OC-3` | **ACCEPT WITH CHANGES** | Dùng host cron / systemd timer (không nuôi container backup thường trực) giúp tiết kiệm RAM, nhưng không được để host `root` `sqlite3` chạm trực tiếp vào file WAL đang mở bởi container UID `65532` (`ARCH-001`). | Giữ host cron/systemd timer, đổi cơ chế gọi từ host `sqlite3` sang kích hoạt backup nội bộ qua Go Backend (cùng UID `65532` và cùng engine `modernc.org/sqlite`). |
| `OC-4` | **ACCEPT WITH CHANGES** | Go `1.27.5`, pnpm `10.34.10`, Node `26.x` Active LTS đều đã xác minh là hợp lệ/mới nhất; còn thiếu pin exact patch cho Node `26.x.y`, thiếu pin `golangci-lint v2.13+`, và cần pre-flight xử lý drift trên máy Windows (`ARCH-010`). | Pin exact Node `26.x.y` và `golangci-lint v2.13+` (`version: "2"`), đặt `GOTOOLCHAIN=local` trong CI, và nâng cấp toolchain local ở Ngày 0 Phase 2. |
| `OC-5` | **ACCEPT** | Cổng review độc lập + User final approval trước Phase 2 đã chứng minh giá trị thực tế bằng việc chặn 8 lỗi Critical/High trước khi viết code. | Giữ Phase 2 ở trạng thái `LOCKED` cho tới khi các thay đổi bắt buộc được cập nhật vào Blueprint/ADRs và User phê duyệt cuối cùng. |

---

## 5. ADR Review (`ADR-0001`–`ADR-0010`) & Co-Sign Matrix

### Đánh giá chung về bộ ADR
- **Tính đầy đủ:** **Chưa đạt** (`ARCH-015`). Hiện cả 10 ADR mới là 10 hàng tóm tắt 1 dòng trong bảng, chưa có các mục Context, Decision Drivers, Considered Options, Consequences và Verification Criteria.
- **Tính nhất quán:** Có mâu thuẫn giữa `ADR-0003` (dependency rules & shutdown) với các sơ đồ/cây thư mục; giữa `ADR-0004` (`OC-3` host backup vs `internal/platform/sqlite` helper); và giữa `ADR-0006` (`non-root`/`cap_drop`/`read_only` + `web.Dockerfile` vs thực tế Gonic/Caddy/Topology B).
- **Trùng lặp / Gom quá nhiều chủ đề:** Không có ADR nào thừa hoàn toàn, nhưng `ADR-0006` đang ôm 3 quyết định độc lập (Docker Compose hardening, Reverse Proxy Topology, RAM Budget) và `ADR-0008` ôm 2 quyết định (Testing Strategy, Toolchain & CGO Policy). Nên giữ nguyên mã `ADR-0001`–`ADR-0010` để tránh đảo số, nhưng tách thành các tiểu mục rõ ràng bên trong từng file MADR đầy đủ.

### ADR Co-Sign Matrix (Package Sec. 11 Format)

| ADR | Status (`Co-Signed` / `Changes Requested` / `Blocked`) | Context / Alternatives / Consequences Assessment & Required Notes |
| :--- | :--- | :--- |
| `ADR-0001` | **Changes Requested** | Alternatives hợp lý (từ chối SaaS & direct Gonic). Thiếu hợp đồng Subsonic API (`v1.16.1`, token+salt) và quy trình bắt buộc đổi password mặc định `admin:admin` của Gonic + tạo service account non-admin (`ARCH-008`). |
| `ADR-0002` | **Changes Requested** | Đánh giá trade-off UI/PWA tốt. Thiếu `navigateFallbackDenylist` của Workbox và ma trận `Cache-Control` / `Vary: Cookie` cho `index.html`, `sw.js`, hashed assets và `/api/*` (`ARCH-016`). |
| `ADR-0003` | **Blocked** | Chứa lỗi thiết kế gây fail compile (`//go:embed ..`, import cycle `identity` ↔ `httpx`, `depguard` thiếu `httpx` — `ARCH-007`), hiểu sai `Server.Shutdown` với streaming (`ARCH-013`), chưa chốt `encoding/json` v1/v2 (`ARCH-010`), và nên xem xét hoãn worker pool rỗng (`ARCH-009`). |
| `ADR-0004` | **Blocked** | Xung đột nghiêm trọng giữa host cron `root` `sqlite3` và container non-root UID + single-writer (`ARCH-001`); thiếu `_txlock=immediate`, thiếu `query_only(ON)` trên Reader, cần bỏ `temp_store(MEMORY)`, giới hạn `cache_size` và thêm `wal_checkpoint(TRUNCATE)` khi shutdown (`ARCH-004`). |
| `ADR-0005` | **Blocked** | Thiếu tham số Argon2id `m/t/p` + concurrency semaphore (nguy cơ OOM-kill `512M`), sai thứ tự middleware CSRF (trước AuthN), thiếu session rotation, `__Host-` cookie, dummy hash, throttled `last_seen_at`, và admin bootstrap (`ARCH-003`). |
| `ADR-0006` | **Blocked** | Cấu hình `non-root` + `cap_drop: [ALL]` + `read_only` làm crash Gonic (`:80`), Caddy (`:80`/`:443`, `/data`, `/config`) và distroless `/data` (`ARCH-002`); chưa chốt static SPA Topology B / mâu thuẫn `web.Dockerfile` (`ARCH-006`); thiếu `stop_grace_period: 20s` (`ARCH-013`), `pids_limit` (`ARCH-008`), và `GOMEMLIMIT=360MiB` + benchmark plan (`ARCH-012`). |
| `ADR-0007` | **Changes Requested** | Định hướng observability nhẹ gọn là đúng. Cần chốt `/readyz` coi Gonic là non-blocking có timeout `1s` + cache `5–10s` (`ARCH-008`), bắt buộc redaction `*url.Error` (`ARCH-005`), và hoãn implement `/metrics` listener khỏi BaseCore (`ARCH-009`). |
| `ADR-0008` | **Changes Requested** | Chiến lược tách `CGO_ENABLED=0/1` và kiểm thử đa tầng rất tốt. Cần pin exact patch Node `26.x.y`, pin `golangci-lint v2.13+` (`version: "2"`), thêm `sqlclosecheck`/`rowserrcheck`, đặt `GOTOOLCHAIN=local` trong CI, và bổ sung test stream shutdown + Subsonic redaction (`ARCH-010`, `ARCH-004`, `ARCH-005`, `ARCH-013`). |
| `ADR-0009` | **Changes Requested** | Cần giải quyết xung đột `handoff/current.md` vs `docs/handoff.md`, tinh gọn 8 file `.md` ở root, chuyển sang single-writer ownership theo thư mục + git branch/worktree, và thêm `.github/CODEOWNERS` (`ARCH-009`, `ARCH-011`). |
| `ADR-0010` | **Blocked** | Thiếu hợp đồng chặn lộ credential trong `*url.Error`, thiếu `HEAD`/`Range: bytes=0-1`/`If-Range`/`416`/transcode `200`, thiếu `X-Accel-Buffering: no`, per-chunk write deadline (`http.ResponseController`), stream semaphore, và seek rate-limit bucket (`ARCH-005`). |

---

## 6. Adversarial Scenarios (8 Mandatory Probes — Package Sec. 10)

### Probe 1: Argon2id vs 3.5 GB RAM (`512M` Backend Cap)
- **Expected behavior:** Xác thực mật khẩu an toàn trước brute-force offline nhưng không bao giờ làm Backend vượt trần `512M` RAM hay ảnh hưởng phiên nghe nhạc đang chạy.
- **Potential failure:** Dùng Argon2id mặc định (`m=64 MiB`) không có concurrency cap → chỉ 6–8 request login song song (hoặc botnet nhiều IP vượt qua per-IP rate limit) chiếm `384–512 MiB` RAM đột ngột, kích hoạt Linux OOM-killer (`SIGKILL` 137) đánh sập toàn bộ container Backend.
- **Severity:** **Critical** (`ARCH-003`)
- **Missing design/test:** Chưa quy định bộ tham số `m/t/p` trong `ADR-0005`; chưa có global hash semaphore; chưa có load/concurrency test chứng minh RSS không vượt trần khi gửi 20 request login song song.
- **Recommended fix:** Chốt **`m = 19456` KiB (19 MiB, `t = 3`, `p = 1`)** hoặc **`m = 32768` KiB (32 MiB, `t = 2`, `p = 1`)**, `keyLen = 32`, `saltLen = 16`, kết hợp **global semaphore `maxConcurrentHashes = 2`** (timeout chờ `2s` → trả `429`/`503`). Tổng peak RAM Argon2id bị khóa cứng `<= 64 MiB`. Viết unit/concurrency test gửi 10 request đồng thời và xác minh tối đa 2 hash chạy song song, số còn lại đợi hoặc bị từ chối nhanh.

### Probe 2: SQLite WAL + `read_only: true` + Non-Root UID
- **Expected behavior:** Cả Backend (distroless UID `65532`) và Gonic (non-root UID `1000`) vận hành ổn định trong container `read_only: true`, ghi được file DB/WAL/SHM và thực hiện backup `VACUUM INTO` an toàn.
- **Potential failure:** (1) Distroless không tạo sẵn `/data` sở hữu bởi `65532:65532` → `SQLITE_CANTOPEN` khi tạo `app.db-wal`/`-shm`; (2) Host cron chạy `root` `sqlite3` làm đổi owner `-wal`/`-shm` → Go container dính `SQLITE_READONLY`; (3) Gonic thiếu quyền ghi vào `/data`, `/cache`, `/tmp` (hoặc `/playlists`, `/podcasts`) nên crash khi khởi động hoặc khi transcode.
- **Severity:** **Critical** (`ARCH-001`, `ARCH-002`)
- **Missing design/test:** Thiếu hướng dẫn `COPY --chown=65532:65532` trong `backend.Dockerfile`, thiếu danh sách mount writable cụ thể của Gonic, và thiếu integration test chạy container thật với `read_only: true` + non-root UID rồi thực hiện ghi + `VACUUM INTO` + ghi tiếp.
- **Recommended fix:** Pre-create `/data` với owner `65532:65532` trong `backend.Dockerfile`; thực thi `VACUUM INTO` từ bên trong tiến trình/UID của Go Backend (không dùng host `root` `sqlite3`); cấp rõ writable volumes `/data`, `/cache` + `tmpfs: /tmp` cho Gonic; bổ sung integration test Compose xác nhận ghi DB + backup + restore đều thành công dưới `read_only: true`.

### Probe 3: Subsonic Query-Param Secret Leak (`p`, `t`, `s`, `u`)
- **Expected behavior:** Mọi log JSON, error envelope và trace đều sạch 100%, tuyệt đối không bao giờ ghi mật khẩu, token MD5 (`t`), salt (`s`) hoặc username (`u`) của Gonic service account.
- **Potential failure:** Khi `http.Client.Do(req)` thất bại (timeout, DNS fail, Gonic restart), Go stdlib trả về `*url.Error` có `.Error()` chứa **nguyên URL đầy đủ kèm query string Subsonic**. Redact theo tên field trong `slog` không lọc được chuỗi văn bản nằm trong giá trị của `err` → toàn bộ token/salt bị ghi thẳng vào log!
- **Severity:** **High** (`ARCH-005`)
- **Missing design/test:** Chưa có cơ chế sanitize `*url.Error` trong `platform/gonic`; chưa có unit test cố tình tạo lỗi kết nối upstream và kiểm tra output log không chứa `t=`, `s=`, `p=`, `u=`.
- **Recommended fix:** Tạo wrapper duy nhất `doSanitized(req)` trong `platform/gonic` luôn bóc `*url.Error`, xóa sạch `RawQuery` (chỉ giữ `Scheme://Host/Path`) trước khi log hoặc trả lỗi lên tầng trên. Thêm unit test bắt buộc trong `AC-9` khẳng định không có bất kỳ mảnh credential nào xuất hiện trong log hoặc chuỗi lỗi khi upstream timeout/refused.

### Probe 4: Go `1.27.5` Ecosystem Readiness
- **Expected behavior:** Toàn bộ chuỗi công cụ (`go`, `golangci-lint`, `govulncheck`, `modernc.org/sqlite`, `goose`, `golang:1.27.5` multi-arch Docker image) tương thích mượt mà trên cả Windows dev và Linux CI (`amd64`/`arm64`).
- **Potential failure:** (1) `golangci-lint` từ chối chạy trên Go `1.27.5` nếu dùng bản `< v2.13.0`, đồng thời `v2` đổi sang schema `.golangci.yml` `version: "2"` khác v1; (2) máy Windows hiện chạy `go1.26.0`, `pnpm 10.6.2` (dính CVE `cross-spawn`), `node v22.14.0` (chênh 4 major với `26.x`) và thiếu `gcc`; (3) Go 1.27 có thêm `encoding/json/v2` gây phân mảnh nếu không chọn chuẩn chung.
- **Severity:** **Medium** (`ARCH-010`)
- **Missing design/test:** Chưa pin exact version `golangci-lint v2.13.x`, chưa pin exact patch Node `26.x.y`, chưa quy định `GOTOOLCHAIN=local` trong CI, và chưa có checklist pre-flight Day 0 kiểm chứng tương thích thực tế của `modernc.org/sqlite` + `goose` + `govulncheck` trên `golang:1.27.5`.
- **Recommended fix:** Pin `golangci-lint v2.13.2+` (`version: "2"`), exact Node `26.x.y`, `GOTOOLCHAIN=local` trong CI, chốt `encoding/json` (v1), và chạy 1 bước smoke pre-flight ở Ngày 0 Phase 2 xác minh multi-arch digest của `golang:1.27.5` + build/test với `modernc.org/sqlite` + `goose` + `govulncheck` trước khi code rộng.

### Probe 5: Topology B Static Serving (`OC-1`)
- **Expected behavior:** Khi triển khai sau reverse proxy ngoài (Nginx trên host hoặc Cloudflare Tunnel — tắt Caddy), cả SPA tĩnh lẫn API đều hoạt động trơn tru trên cùng một origin, cùng chính sách CSP/Cache-Control, không có proxy trùng lặp.
- **Potential failure:** Giữ `web.Dockerfile` (container nginx/caddy tĩnh riêng) trong khi tắt Caddy gây dư thừa 1 container không tính trong bảng RAM, làm lệch CSP/`Cache-Control` giữa 2 nơi, và phá vỡ cấu hình single-origin của Cloudflare Tunnel (`http://127.0.0.1:8080` trả `404` trên `/`).
- **Severity:** **High** (`ARCH-006`)
- **Missing design/test:** Chưa có quyết định dứt khoát giữa external Nginx mount vs static container vs Go serving `apps/web/dist`; chưa có test kiểm chứng SPA fallback + `Cache-Control` khi chạy không có Caddy.
- **Recommended fix:** **Khuyến nghị mạnh: để Go Backend phục vụ trực tiếp `apps/web/dist`** (`os.DirFS` / `embed.FS`, SPA fallback loại trừ `/api/*`, `/healthz`, `/readyz`, `/metrics`), xóa runtime static web container riêng. Cả Topology A (Caddy) và Topology B (Nginx / Cloudflare Tunnel) chỉ cần forward 1 upstream duy nhất `backend:8080`. *(Cần User Re-Approval).*

### Probe 6: Gonic Multi-Arch & Non-Root Behavior (`OC-2`)
- **Expected behavior:** `sentriz/gonic` chạy được trên cả `linux/amd64` và `linux/arm64` với `non-root`, `read_only: true`, `cap_drop: [ALL]`, bị cô lập trong `media_internal`, và không làm nổ RAM/PID.
- **Potential failure:** (1) Image `sentriz/gonic` mặc định listen port `:80` → crash `bind: permission denied` dưới `non-root` + `cap_drop: [ALL]`; (2) Nếu không đổi mật khẩu mặc định `admin:admin` khi khởi tạo sẽ để lọt credential mặc định trong mạng nội bộ; (3) Không có `pids_limit` và chưa kiểm chứng digest multi-arch thật trên Docker Hub trước khi khóa Compose.
- **Severity:** **Critical / High** (`ARCH-002`, `ARCH-008`)
- **Missing design/test:** Thiếu `GONIC_LISTEN_ADDR=0.0.0.0:4747`, thiếu danh sách volume writable (`/data`, `/cache`) + `tmpfs: /tmp`, thiếu `pids_limit`, thiếu bước kiểm chứng `docker manifest inspect sentriz/gonic:<pinned-tag>` xác nhận cả `amd64` và `arm64`.
- **Recommended fix:** Pin chính xác version tag + multi-arch manifest digest của `sentriz/gonic` (cấm `:latest`), đặt `GONIC_LISTEN_ADDR=0.0.0.0:4747`, mount `/music:ro`, `/data`, `/cache`, `tmpfs: /tmp`, đặt `pids_limit: 128`, tài liệu hóa đổi `admin:admin` trong `DEPLOYMENT.md`, và xác minh thực tế boot non-root + `read_only: true` trên Docker ở Phase 2.

### Probe 7: Over-Engineering / Minimalism Audit (`AC-1`–`AC-12`)
- **Expected behavior:** BaseCore gọn nhẹ, mọi thành phần đều có người gọi thực hoặc bảo vệ một rủi ro cụ thể ở quy mô 1–10 users; không chứa abstraction chết và không thiếu thành phần an toàn thiết yếu.
- **Potential failure:** Tốn công sức và tạo technical debt sớm vào: `internal/platform/worker` (0 job thực, lại là volatile in-memory), `/metrics` server thứ hai (0 consumer), `MediaCatalogPort` (chưa có domain model thật), 22+ file markdown trùng lặp, và container `web` tĩnh thừa thãi; trong khi lại **thiếu** các mảnh ghép thiết yếu thật sự (Argon2id semaphore, `*url.Error` sanitizer, `BaseContext` shutdown cancel cho stream, `_txlock=immediate`, `navigateFallbackDenylist`).
- **Severity:** **Medium** (`ARCH-009`, `ARCH-006`)
- **Missing design/test:** Chưa có tiêu chí YAGNI loại bỏ code không có caller trong BaseCore; thiếu test cho các cơ chế an toàn bị bỏ sót nói trên.
- **Recommended fix:**
  - **Nên cắt giảm / hoãn:** Hoãn `internal/platform/worker` (`AC-8`), hoãn implement `internal/platform/metrics`, thu gọn `MediaCatalogPort` về `Ping` cho tới Phase Catalog, bỏ container `web` tĩnh riêng (Go serve `dist`), gom 8 root `.md` về 4 file, bỏ `handoff/` riêng (dùng `docs/handoff.md`).
  - **Bắt buộc bổ sung (đang thiếu):** Argon2id semaphore, `*url.Error` sanitizer, stream `SetWriteDeadline` + semaphore + `X-Accel-Buffering: no`, `BaseContext` stream cancel + `stop_grace_period: 20s`, `_txlock=immediate` + `query_only(ON)` + `wal_checkpoint(TRUNCATE)`, `navigateFallbackDenylist`.

### Probe 8: Contradictions & Tech Debt Hunt (`D-001`–`D-014` vs `OC-1`–`OC-5` vs `ADR-0001`–`ADR-0010`)
- **Expected behavior:** Mọi quyết định, sơ đồ, bảng `depguard`, ADR và checklist đều khớp nhau 100%, không tự triệt tiêu nhau.
- **Potential failure:** Phát hiện **7 mâu thuẫn nội bộ trực tiếp**:
  1. `OC-3` (host bash `sqlite3` `VACUUM INTO`) vs Blueprint Sec. 3 (`internal/platform/sqlite` backup helper) và `ADR-0004` (single-writer + non-root UID).
  2. `backend/migrations/` vs `backend/internal/platform/migrations/` (`//go:embed` cấm `..`).
  3. Sơ đồ 4.2 (`identity --> httpx`) vs Bảng 5.2 (`identity` chỉ import stdlib + `argon2`) vs Sec. 7.2 (`httpx` chứa AuthN middleware) → vòng lặp import.
  4. Sơ đồ 4.2 / Blueprint 4.2 (`health --> platform/sqlite`) vs Package 5.2 (`health` chỉ dùng ping interface).
  5. Sec. 6.1 (CSRF check bước 8 **trước** Auth Session Lookup bước 9) làm bất khả thi Synchronizer CSRF Token.
  6. `OC-1` (không duplicate proxy) + Sec. 8 (bảng RAM không có container `web`) vs Sec. 3 (`web.Dockerfile` chạy nginx/caddy static riêng).
  7. `handoff/current.md` vs quy ước `docs/handoff.md` của skill `handoff`; và `SHUTDOWN_TIMEOUT=15s` vs mặc định Docker `stop_grace_period=10s`.
- **Severity:** **High** (`ARCH-001`, `ARCH-003`, `ARCH-006`, `ARCH-007`, `ARCH-011`, `ARCH-013`)
- **Missing design/test:** Thiếu một vòng cross-check đối chiếu cứng giữa sơ đồ, bảng `depguard`, Docker Compose spec và các ràng buộc trình biên dịch Go/Docker trước khi chốt Phase 1.
- **Recommended fix:** Sửa đồng bộ toàn bộ 7 mâu thuẫn trên trong `phase1_architecture_design.md`, `claude_code_review_package.md` và bản mở rộng MADR của `ADR-0001`–`ADR-0010` trước khi trình User phê duyệt cuối cùng.

---

## 7. Over-Engineering & Technical Debt Assessment (Package Sec. 11)

### What to Simplify / Defer (Giảm tải cho quy mô 1–10 users)
1. **Hoãn `internal/platform/worker` (và `AC-8`)** khỏi BaseCore cho tới khi có background job thực tế (lúc đó quyết định dùng `errgroup.SetLimit` hay durable SQLite job queue). *(Cần User Re-Approval vì liên quan `D-003`)*.
2. **Hoãn implement `internal/platform/metrics` + `METRICS_ADDR`** (chỉ giữ là điểm mở rộng có tài liệu).
3. **Bỏ static runtime container `web.Dockerfile`**, cho Go Backend phục vụ trực tiếp `apps/web/dist` (giảm 1 container, đơn giản hóa Topology A & B, thống nhất header bảo mật). *(Cần User Re-Approval vì liên quan `D-006`/`OC-1`)*.
4. **Thu gọn `MediaCatalogPort`** trong BaseCore chỉ giữ `Ping(ctx)` để tránh đoán trước schema catalog.
5. **Tinh gọn hệ thống tài liệu:** Gộp 8 file `.md` ở root về 4 file (`README.md`, `AGENTS.md`, `ARCHITECTURE.md`, `docs/*`) và dùng `docs/handoff.md` thay vì mở thêm thư mục `handoff/` ở root. *(Cần User Re-Approval vì liên quan `D-010`)*.

### What Is Genuinely Missing (Phải thêm trước Phase 2)
1. Hợp đồng Argon2id (`m/t/p`) + global concurrency semaphore (`max=2`) + session rotation + `__Host-` cookie + dummy hash + admin bootstrap + thứ tự CSRF sau AuthN (`ARCH-003`).
2. Hợp đồng backup `VACUUM INTO` chạy đúng UID `65532` qua Go Backend thay vì host `root` `sqlite3` (`ARCH-001`).
3. Hợp đồng container runtime thực thi được cho `non-root` + `cap_drop: [ALL]` + `read_only: true` trên Gonic (`:4747`), Caddy (`NET_BIND_SERVICE`/port remap + `/data`, `/config`), và distroless (`/data` owner `65532`) (`ARCH-002`).
4. SQLite Writer `_txlock=immediate` + Reader `query_only(ON)` + bỏ `temp_store(MEMORY)` + `wal_checkpoint(TRUNCATE)` khi shutdown + `sqlclosecheck` (`ARCH-004`).
5. Streaming `*url.Error` query-string sanitizer + Safari `HEAD`/`Range: bytes=0-1`/`416`/transcode `200` + `X-Accel-Buffering: no` + `http.ResponseController.SetWriteDeadline` + stream semaphore + seek rate-limit bucket (`ARCH-005`).
6. Stream cancellation qua `BaseContext` khi `SIGTERM` + `stop_grace_period: 20s` (`ARCH-013`).
7. Exact patch pin Node `26.x.y` + `golangci-lint v2.13+` (`version: "2"`) + `GOTOOLCHAIN=local` (`ARCH-010`) + Workbox `navigateFallbackDenylist` (`ARCH-016`).

---

## 8. Final Recommendation & Conditions Required Before Phase 2 Authorization

### Final Recommendation
**`READY WITH REQUIRED CHANGES`** *(tương ứng **`APPROVED WITH CHANGES`** theo Sec. 11 của Review Package)*.

Kiến trúc nền tảng (Go Modular Monolith + SolidJS PWA + Pure-Go SQLite WAL + Hidden Gonic BFF + Opaque Sessions + Single-Host Docker Compose) là **vững và đúng tầm quy mô**, **không cần đập đi thiết kế lại**. Tuy nhiên, **Phase 2 PHẢI tiếp tục giữ trạng thái `LOCKED / NOT AUTHORIZED`** cho tới khi hoàn thành đầy đủ 6 điều kiện bắt buộc dưới đây:

### Conditions Required Before Phase 2 Authorization
1. **User quyết định 3 mục `Requires User Re-Approval? = Yes`:**
   - (`ARCH-006` / `OC-1` / `D-006`): Chấp thuận cho Go Backend phục vụ trực tiếp `apps/web/dist` (bỏ container static `web` riêng).
   - (`ARCH-009` / `D-003`): Chấp thuận hoãn `internal/platform/worker` (và `AC-8`) + `/metrics` listener khỏi BaseCore.
   - (`ARCH-009`, `ARCH-011` / `D-010`): Chấp thuận dùng `docs/handoff.md` (bỏ thư mục `handoff/` dư thừa) và gom 8 file root `.md` về 4 file chính.
2. **Xử lý triệt để 3 Critical Findings (`ARCH-001`, `ARCH-002`, `ARCH-003`):** Cập nhật cơ chế backup đúng UID `65532`, hợp đồng container port/volume cho Gonic/Caddy/Backend dưới `non-root` + `cap_drop` + `read_only`, và hợp đồng đầy đủ cho Argon2id/CSRF/Session.
3. **Xử lý triệt để 5 High Findings (`ARCH-004`, `ARCH-005`, `ARCH-006`, `ARCH-007`, `ARCH-008`):** Cập nhật SQLite DSN & shutdown checkpoint, hoàn thiện Streaming Proxy contract + `*url.Error` sanitizer, sửa `//go:embed` & import cycle `identity` ↔ `httpx` & bảng `depguard`, và chốt `/readyz` non-blocking + Gonic bootstrap/pids_limit.
4. **Xử lý các Medium/Low Findings trọng yếu (`ARCH-010`–`ARCH-016`):** Chốt `BaseContext` shutdown + `stop_grace_period: 20s`, `GOMEMLIMIT=360MiB`, exact Node `26.x.y` + `golangci-lint v2.13+` (`version: "2"`), single-writer agent ownership + `CODEOWNERS`, và Workbox `navigateFallbackDenylist`.
5. **Mở rộng `ADR-0001`–`ADR-0010` thành tài liệu MADR hoàn chỉnh** (đủ Context, Alternatives, Consequences, Verification) thay vì bảng 1 dòng, để có thể chuyển 5 ADR đang `Blocked` (`ADR-0003`, `ADR-0004`, `ADR-0005`, `ADR-0006`, `ADR-0010`) và 5 ADR đang `Changes Requested` sang trạng thái `Co-Signed`.
6. **Pre-Flight Day 0 & User Final Approval (`OC-5`):** Sau khi Antigravity cập nhật Blueprint theo các quyết định của User và hoàn tất co-sign, User cấp phê duyệt mở khóa Phase 2; Ngày 0 của Phase 2 bắt buộc đồng bộ toolchain local (`Go 1.27.5`, `pnpm 10.34.10`, `Node 26.x.y`, `golangci-lint v2.13+`) và xác minh manifest multi-arch (`amd64`/`arm64`) của `golang:1.27.5` và `sentriz/gonic`.
