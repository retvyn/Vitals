ARG GO_IMAGE=golang:1.27
ARG RUNTIME_IMAGE=debian:stable-slim

FROM --platform=$BUILDPLATFORM ${GO_IMAGE} AS build-base

ARG TARGETOS
ARG TARGETARCH
ARG TARGETVARIANT

WORKDIR /src
COPY go.mod ./
COPY go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal

FROM build-base AS build-server
ARG VERSION=dev
ARG COMMIT=none
ARG BUILD_TIME=unknown
ARG TARGETOS
ARG TARGETARCH
ARG TARGETVARIANT
RUN set -eu; \
    test -s internal/server/web/dist/index.html && \
    test -s internal/server/web/dist/favicon.svg && \
    test -s internal/server/web/dist/admin/index.html || { \
      echo "Missing web assets: run npm --prefix internal/server/web run build before local Docker builds." >&2; \
      exit 1; \
    }; \
    missing=0; \
    for page in internal/server/web/dist/index.html internal/server/web/dist/admin/index.html; do \
      for ref in $(grep -o 'assets/[A-Za-z0-9._-]*' "$page" | sort -u); do \
        if [ ! -s "internal/server/web/dist/$ref" ]; then \
          echo "Missing web asset referenced by $page: internal/server/web/dist/$ref (re-run npm --prefix internal/server/web run build)" >&2; \
          missing=1; \
        fi; \
      done; \
    done; \
    for req in theme-boot.js geist-mono-latin.woff2 geist-OFL.txt; do \
      if [ ! -s "internal/server/web/dist/assets/$req" ]; then \
        echo "Missing required web asset: internal/server/web/dist/assets/$req (re-run npm --prefix internal/server/web run build)" >&2; \
        missing=1; \
      fi; \
    done; \
    test "$missing" -eq 0
RUN set -eux; \
  export GOOS=${TARGETOS}; \
  export GOARCH=${TARGETARCH}; \
  if [ "${TARGETARCH}" = "arm" ] && [ -n "${TARGETVARIANT:-}" ]; then export GOARM="${TARGETVARIANT#v}"; fi; \
  CGO_ENABLED=0 go build -o /out/vitals \
    -trimpath \
    -buildvcs=false \
    -ldflags "-s -w -X main.Version=${VERSION} -X main.Commit=${COMMIT} -X main.BuildTime=${BUILD_TIME}" \
    ./cmd/server

FROM build-base AS build-agent
ARG VERSION=dev
ARG COMMIT=none
ARG BUILD_TIME=unknown
ARG TARGETOS
ARG TARGETARCH
ARG TARGETVARIANT
RUN set -eux; \
  export GOOS=${TARGETOS}; \
  export GOARCH=${TARGETARCH}; \
  if [ "${TARGETARCH}" = "arm" ] && [ -n "${TARGETVARIANT:-}" ]; then export GOARM="${TARGETVARIANT#v}"; fi; \
  CGO_ENABLED=0 go build -o /out/vitals \
    -trimpath \
    -buildvcs=false \
    -ldflags "-s -w -X main.Version=${VERSION} -X main.Commit=${COMMIT} -X main.BuildTime=${BUILD_TIME}" \
    ./cmd/agent

FROM ${RUNTIME_IMAGE} AS runtime-base
ARG APT_MIRROR=""
WORKDIR /app
# GOMEMLIMIT 是 Go GC 软上限：实测 30 agent 满负载工作集 <60MiB，
# 300MiB 留足余量，同时阻止堆水位在分配波动下无限抬升容器 RSS。
ENV GOMEMLIMIT=300MiB \
    DEBIAN_FRONTEND=noninteractive
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN if [ -n "${APT_MIRROR}" ]; then \
      mirror="${APT_MIRROR%/}"; \
      mirror="${mirror%/debian}"; \
      cp /etc/apt/sources.list.d/debian.sources /tmp/debian.sources.orig 2>/dev/null || true; \
      cp /etc/apt/sources.list /tmp/sources.list.orig 2>/dev/null || true; \
      sed -i "s|http://deb.debian.org|${mirror}|g; s|https://deb.debian.org|${mirror}|g" \
        /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list 2>/dev/null || true; \
    fi && \
    (apt-get update || (mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources 2>/dev/null || true; mv -f /tmp/sources.list.orig /etc/apt/sources.list 2>/dev/null || true; apt-get update)) && \
    apt-get install -y --no-install-recommends ca-certificates tzdata && \
    rm -rf /var/lib/apt/lists/* && \
    chmod 0755 /usr/local/bin/docker-entrypoint.sh /app

FROM runtime-base AS release-server
ARG VERSION=dev
ARG COMMIT=none
RUN (apt-get update || (mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources 2>/dev/null || true; mv -f /tmp/sources.list.orig /etc/apt/sources.list 2>/dev/null || true; apt-get update)) && \
    apt-get install -y --no-install-recommends curl && \
    if [ -f /tmp/debian.sources.orig ]; then mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources; fi && \
    if [ -f /tmp/sources.list.orig ]; then mv -f /tmp/sources.list.orig /etc/apt/sources.list; fi && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir -p /data && chmod 0777 /data
ENV VITALS_DATA_DIR=/data \
    VITALS_DEPLOY_MODE=docker \
    VITALS_VERSION=${VERSION} \
    VITALS_COMMIT=${COMMIT}
COPY --from=build-server /out/vitals /app/vitals
RUN chmod 0755 /app/vitals
EXPOSE 25012
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:25012/api/v1/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

FROM runtime-base AS release-agent
ARG VERSION=dev
ARG COMMIT=none
COPY --from=build-agent /out/vitals /app/vitals
RUN chmod 0777 /app && chmod 0755 /app/vitals && \
    (apt-get update || (mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources 2>/dev/null || true; mv -f /tmp/sources.list.orig /etc/apt/sources.list 2>/dev/null || true; apt-get update)) && \
    apt-get install -y --no-install-recommends iputils-ping libcap2-bin smartmontools && \
    if [ -f /tmp/debian.sources.orig ]; then mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources; fi && \
    if [ -f /tmp/sources.list.orig ]; then mv -f /tmp/sources.list.orig /etc/apt/sources.list; fi && \
    rm -rf /var/lib/apt/lists/* && \
    ping_path="$(readlink -f "$(command -v ping)")" && \
    setcap cap_net_raw+ep "$ping_path"
ENV VITALS_DEPLOY_MODE=docker \
    VITALS_VERSION=${VERSION} \
    VITALS_COMMIT=${COMMIT}
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

FROM runtime-base AS release-server-prebuilt
ARG VERSION=dev
ARG COMMIT=none
ARG TARGETARCH=amd64
ARG TARGETVARIANT=""
RUN (apt-get update || (mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources 2>/dev/null || true; mv -f /tmp/sources.list.orig /etc/apt/sources.list 2>/dev/null || true; apt-get update)) && \
    apt-get install -y --no-install-recommends curl && \
    if [ -f /tmp/debian.sources.orig ]; then mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources; fi && \
    if [ -f /tmp/sources.list.orig ]; then mv -f /tmp/sources.list.orig /etc/apt/sources.list; fi && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir -p /data && chmod 0777 /data
COPY docker-release/vitals-server-linux-${TARGETARCH}${TARGETVARIANT} /app/vitals
RUN chmod 0755 /app/vitals
ENV VITALS_DATA_DIR=/data \
    VITALS_DEPLOY_MODE=docker \
    VITALS_VERSION=${VERSION} \
    VITALS_COMMIT=${COMMIT}
EXPOSE 25012
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:25012/api/v1/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

FROM runtime-base AS release-agent-prebuilt
ARG VERSION=dev
ARG COMMIT=none
ARG TARGETARCH=amd64
ARG TARGETVARIANT=""
COPY docker-release/vitals-agent-linux-${TARGETARCH}${TARGETVARIANT} /app/vitals
RUN chmod 0777 /app && chmod 0755 /app/vitals && \
    (apt-get update || (mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources 2>/dev/null || true; mv -f /tmp/sources.list.orig /etc/apt/sources.list 2>/dev/null || true; apt-get update)) && \
    apt-get install -y --no-install-recommends iputils-ping libcap2-bin smartmontools && \
    if [ -f /tmp/debian.sources.orig ]; then mv -f /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources; fi && \
    if [ -f /tmp/sources.list.orig ]; then mv -f /tmp/sources.list.orig /etc/apt/sources.list; fi && \
    rm -rf /var/lib/apt/lists/* && \
    ping_path="$(readlink -f "$(command -v ping)")" && \
    setcap cap_net_raw+ep "$ping_path"
ENV VITALS_DEPLOY_MODE=docker \
    VITALS_VERSION=${VERSION} \
    VITALS_COMMIT=${COMMIT}
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
