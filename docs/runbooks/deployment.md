# Deployment Runbook

## 1. Pre-Deployment Host Prerequisites (`OC-1`, `OC-2`, `D-004`)

Verify directly on the target Linux host before deploying:
1. CPU architecture: `uname -m` (`x86_64` → `linux/amd64`, `aarch64` → `linux/arm64`).
2. Local persistent disk for SQLite (`app.db`, `gonic.db`): confirm **not** SMB/NFS.
3. Reverse proxy presence:
   - **Topology A (No external proxy):** Enable `docker-compose.caddy.yml` (`--profile caddy`). Caddy binds internal `:8080`/`:8443` mapped `80:8080` & `443:8443` (`cap_drop: [ALL]`, zero `cap_add`, persistent `/data` & `/config`).
   - **Topology B (External Nginx or Cloudflare Tunnel):** Keep Caddy overlay disabled. Forward single upstream directly to `127.0.0.1:8080` and pin `TRUSTED_PROXIES` to that proxy's CIDR.

## 2. Directory Ownership Setup (Zero `cap_add`, `read_only: true`)

```bash
# Backend distroless UID/GID 65532:65532
sudo mkdir -p /srv/mypop/data /srv/mypop/backups
sudo chown -R 65532:65532 /srv/mypop/data /srv/mypop/backups

# Gonic UID/GID (match PUID/PGID in .env, default 1000:1000)
sudo mkdir -p /srv/mypop/gonic-data /srv/mypop/gonic-cache
sudo chown -R 1000:1000 /srv/mypop/gonic-data /srv/mypop/gonic-cache
```

## 3. Mandatory Gonic First-Boot Security Bootstrap (`ADR-0001`)

Fresh `sentriz/gonic` initializes with default credentials **`admin:admin`**. Immediately after first start:
1. Temporarily access Gonic UI via SSH tunnel/local admin context (never expose port `4747` publicly).
2. Rotate the default `admin` password to a strong random password stored in your password manager.
3. Create a **dedicated non-admin service account** (`mypop-service`) for Go Backend.
4. Store its password in a secret file mounted to `GONIC_PASSWORD_FILE` (never in client code or Git).

## 4. Initial MyPop-music Admin Bootstrap (`G-004`, Phase 3+)

Once Phase 3 Auth schema/endpoints are active, create the initial `admin` user interactively (never store admin passwords in `.env`):

```bash
docker exec -it --user 65532:65532 mypop-backend /app/server bootstrap-admin
```

## 5. Music Import & Automatic Gonic Indexing

- **Shared music permissions (`chmod 755`):** `backend` writes uploaded and YouTube-imported audio as UID `65532:65532`, while `gonic` mounts `/music:ro` as UID `1000:1000`. `scripts/init-vps-storage.sh` keeps `data`, `backups`, `gonic`, `caddy`, and `secrets` at `750`, and sets `$VPS_STORAGE_ROOT/music` and `$VPS_STORAGE_ROOT/music/imports` to **`755`** so Gonic can traverse and read imported files. On an already-bootstrapped VPS with older `750`/`640` imported folders, normalize once:
  ```bash
  sudo find /srv/vibe-music/music -type d -exec chmod 755 {} +
  sudo find /srv/vibe-music/music -type f -exec chmod 644 {} +
  ```
- **Gonic server-side scanning (non-admin `mypop-service`):** `sentriz/gonic` v0.23.0 restricts `/rest/startScan` to admin users. Rather than granting admin privileges (`ADR-0001`), both Compose files configure automatic indexing inside Gonic:
  - `GONIC_SCAN_WATCHER_ENABLED: "true"` — immediate incremental scan via filesystem watch after atomic import moves.
  - `GONIC_SCAN_INTERVAL: "5"` — 5-minute periodic fallback scan if a watcher event is missed.
  - `GONIC_SCAN_EMBEDDED_COVER_ENABLED: "true"` — indexes embedded ID3v2.3 artwork alongside `cover.jpg`.
- **YouTube / tagging runtime:** `infra/docker/backend.Dockerfile` uses `alpine:3.23` with `ffmpeg`, `python3`, `py3-mutagen`, `py3-pillow`, `nodejs` (for `yt-dlp --js-runtimes node`), and latest `yt-dlp[default]` (includes `yt-dlp-ejs`). `TMPDIR=/tmp`, `HOME=/tmp`, and `XDG_CACHE_HOME=/tmp/.cache` are set so imports operate cleanly under `read_only: true`.
- **Reverse proxy upload route (Nginx):** Match **`location /api/v1/imports/` (plural)** — not `/api/v1/import/` (singular), which misses upload/YouTube endpoints and falls through to the generic `/` block's tighter timeout and buffering defaults. Configure:
  ```nginx
  location /api/v1/imports/ {
      client_max_body_size 100m;
      proxy_read_timeout 300s;
      proxy_request_buffering off;
      proxy_pass http://127.0.0.1:8094;
  }
  ```
