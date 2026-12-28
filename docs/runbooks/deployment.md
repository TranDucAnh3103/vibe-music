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
