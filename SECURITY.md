# SECURITY.md — MyPop-music Security Policy & Threat Model

## 1. Threat Model & Mandatory Controls

| Trust Boundary | Primary Threats | Controls |
| :--- | :--- | :--- |
| Internet → Edge Proxy | TLS downgrade, spoofed `X-Forwarded-*`, oversized body, DoS | TLS 1.2+, HSTS, `1 MiB` JSON body cap (`http.MaxBytesReader`), `TRUSTED_PROXIES` CIDR extraction, hard-capped LRU rate limiter (`10,000` keys). |
| Browser → Go API | XSS session theft, CSRF, fixation, timing enumeration, Argon2id OOM | `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Lax`), SHA-256 hashed opaque tokens, session rotation, Step 8 Pre-AuthN (`Origin` + `Sec-Fetch-Site` + `Content-Type: application/json`) + Step 10 Post-AuthN (`X-CSRF-Token`), Argon2id `m=32768, t=2, p=1` + global semaphore `max=2` (`<= 64 MiB`), dummy verify on unknown user, CLI `bootstrap-admin` (no public signup, no admin password in `.env`). |
| Go API → SQLite | SQL injection, WAL corruption, accidental reader writes | 100% parameterized SQL, local disk only, `Writer` (`_txlock=immediate`) / `Reader` (`query_only(ON)`), UID `65532:65532` `VACUUM INTO` + `PRAGMA integrity_check`. |
| Go API → Gonic | SSRF, **Subsonic query-param leak (`u/t/s/p`)**, upstream error leak, stream DoS | Config-locked `GONIC_BASE_URL`, `media_internal` (`internal: true`), non-admin service account after rotating `admin:admin`, `doSanitized` strips `*url.Error` `RawQuery`, `slog` key redaction, header stripping, `X-Accel-Buffering: no`, stream semaphore (`4/user`, `16 global`), `ResponseController.SetWriteDeadline(30s)`. |
| Host → Containers | Privilege escalation, rootfs tampering, fork/RAM exhaustion | Numeric non-root UID/GID, `read_only: true` + explicit mounts/`tmpfs`, `cap_drop: [ALL]` (**zero `cap_add`** across all 3 containers), `no-new-privileges: true`, `mem_limit`, `cpus`, `pids_limit`. |
| Shared Family Devices | Cross-account cache leak | SW `navigateFallbackDenylist` + never cache `/api/*`, `audio/*`, `Range`, or `206`; `/api/*` emits `Cache-Control: private, no-store` + `Vary: Cookie, Origin`; no private data in `localStorage`. |
| Supply Chain / CI | Vulnerable deps, committed secrets | Pinned tool versions (`OC-4`), `GOTOOLCHAIN=local`, SHA256 image digests, `govulncheck`, `pnpm audit`, `.env` gitignored, `*_FILE` Docker secret support. |

## 2. Secret Handling

- Never commit `.env`, passwords, private keys, or live SQLite files.
- Prefer Docker secrets (`GONIC_PASSWORD_FILE=/run/secrets/gonic_password`) in production.
- Config validation failures never print secret values.

## 3. Reporting Security Issues

For this self-hosted personal repository, report vulnerabilities privately to the repository owner before opening public issues or sharing logs/configs containing environment details.
