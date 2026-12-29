# Unified multi-stage build (DECISION-001 Option A + G-005):
#   Stage 1: Build SolidJS SPA + strict app-shell PWA into apps/web/dist
#   Stage 2: Compile static pure-Go binary (CGO_ENABLED=0) + prepare /data, /backups & /music dirs
#   Stage 3: Hardened Alpine nonroot runtime (UID/GID 65532:65532, read_only compatible, yt-dlp + ffmpeg)

# Stage 1 — Web build (Node.js 26.15.1 Active LTS + pnpm 10.34.10)
FROM --platform=$BUILDPLATFORM node:26.15.1-alpine AS web-builder
RUN npm install -g pnpm@10.34.10 --no-audit --no-fund
WORKDIR /src/apps/web

COPY apps/web/package.json apps/web/pnpm-lock.yaml* apps/web/.npmrc ./
RUN if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install --no-frozen-lockfile; fi

COPY apps/web/ ./
RUN pnpm run build

# Stage 2 — Go build (Go 1.27.5, pure-Go modernc.org/sqlite)
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine AS go-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
ENV GOTOOLCHAIN=local
WORKDIR /src/backend

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server \
    && mkdir -p /out/data /out/backups /out/music/imports \
    && chmod 755 /out/music /out/music/imports

# Stage 3 — Hardened nonroot runtime (65532:65532) with yt-dlp[default] + Node.js + ffmpeg
FROM alpine:3.23
LABEL org.opencontainers.image.source="https://github.com/TranDucAnh3103/vibe-music" \
      org.opencontainers.image.title="Vibe Music" \
      org.opencontainers.image.description="Self-hosted personal music streaming web application with Liquid Glass UI, YouTube/file import, and configurable VPS storage quota." \
      org.opencontainers.image.licenses="MIT"
RUN apk add --no-cache ca-certificates tzdata ffmpeg python3 py3-pip py3-mutagen py3-pillow nodejs \
    && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default]" \
    && addgroup -g 65532 -S nonroot \
    && adduser -u 65532 -G nonroot -S -D -H -s /sbin/nologin nonroot

COPY --from=go-builder /out/server /app/server
COPY --from=go-builder --chown=65532:65532 /out/data /data
COPY --from=go-builder --chown=65532:65532 /out/backups /backups
COPY --from=go-builder --chown=65532:65532 /out/music /music
COPY --from=web-builder /src/apps/web/dist /web/dist
RUN chmod 755 /music /music/imports

USER 65532:65532
WORKDIR /app

ENV APP_ENV=production \
    HTTP_ADDR=:8080 \
    STATIC_DIR=/web/dist \
    SQLITE_PATH=/data/app.db \
    VPS_STORAGE_ROOT=/srv/vibe-music \
    MUSIC_ROOT_DIR=/music \
    MUSIC_IMPORT_DIR=/music/imports \
    BACKUPS_DIR=/backups \
    STORAGE_QUOTA_BYTES=10737418240 \
    IMPORT_MAX_UPLOAD_BYTES=67108864 \
    TMPDIR=/tmp \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    GOMEMLIMIT=360MiB

RUN yt-dlp --version \
    && node --version \
    && ffmpeg -version | head -n 1 \
    && python3 -c "import mutagen, PIL, yt_dlp_ejs"

EXPOSE 8080
ENTRYPOINT ["/app/server"]
