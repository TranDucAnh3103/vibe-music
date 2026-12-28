# Unified multi-stage build (DECISION-001 Option A + G-005):
#   Stage 1: Build SolidJS SPA + strict app-shell PWA into apps/web/dist
#   Stage 2: Compile static pure-Go binary (CGO_ENABLED=0) + prepare /data & /backups dirs
#   Stage 3: Distroless nonroot runtime (UID/GID 65532:65532, zero shell, read_only compatible)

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
    && mkdir -p /out/data /out/backups

# Stage 3 — Distroless static nonroot runtime (65532:65532)
FROM gcr.io/distroless/static-debian12:nonroot
USER 65532:65532
WORKDIR /app

COPY --from=go-builder /out/server /app/server
COPY --from=go-builder --chown=65532:65532 /out/data /data
COPY --from=go-builder --chown=65532:65532 /out/backups /backups
COPY --from=web-builder /src/apps/web/dist /web/dist

ENV APP_ENV=production \
    HTTP_ADDR=:8080 \
    STATIC_DIR=/web/dist \
    SQLITE_PATH=/data/app.db \
    GOMEMLIMIT=360MiB

EXPOSE 8080
ENTRYPOINT ["/app/server"]
