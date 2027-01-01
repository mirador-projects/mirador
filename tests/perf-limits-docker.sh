#!/usr/bin/env bash
# Build and run the mirador connection/concurrency limits load test in Docker.
#
# The host is macOS (or Linux) and its release binary cannot run in an Ubuntu
# container, so this script builds a Linux release binary inside Docker
# (ubuntu:24.04 + Rust from rust-toolchain.toml + Node from .node-version) and
# runs three cgroup-limited server containers from the same image:
#   main    compiled defaults + archive cache tuned to ~3/4 of the 16-archive
#           pool (manifest.mixedArchiveCacheBytes) so ~1/3 archive requests are
#           first extractions; runs baseline / mixed 20 TPS / sweeps / overload
#   limits  low task limits (extract=2 search=2 package=1 queue=2 wait=2s);
#           runs the overload/503 scenario
#   conn    low connection limits (max=16 read timeout=2s); runs connection tests
# The real dataset is generated inside the Docker volume (never mounting the
# host checkout) and reused across profiles; the client runs on the host against
# the published ports. Only CPU and memory are constrained (--cpus / --memory /
# --memory-swap); container /tmp and the data volume stay on Docker local disk.
#
# Usage:
#   bash tests/perf-limits-docker.sh build              # build image only
#   bash tests/perf-limits-docker.sh data               # (re)generate dataset volume
#   bash tests/perf-limits-docker.sh run [profile...]   # profiles: 1c2g 1c4g 2c2g 2c4g 4c2g 4c4g (default 1c2g)
#   bash tests/perf-limits-docker.sh clean [--image|--all]
#   bash tests/perf-limits-docker.sh help
#
# Environment (all optional):
#   PERF_REBUILD=1            rebuild image even if it exists (do this after code changes)
#   PERF_RESET_DATA=1         regenerate the Docker data volume before running
#   PERF_DURATION=600         mixed load duration seconds (default 60; 600 for acceptance)
#   PERF_TPS=20               mixed load target TPS
#   PERF_SWEEP=1,2,4,8,16     concurrency sweep values
#   PERF_CLIENTS=40           virtual browser clients
#   PERF_SOCKETS_PER_CLIENT=4 keep-alive sockets per client
#   PERF_BACKGROUND_TPS=20    view background during sweeps/overload
#   PERF_SWEEP_WINDOW=8       background window per sweep point (seconds)
#   PERF_OVERLOAD_WINDOW=12   overload background window (seconds)
#   PERF_SCENARIOS=baseline,mixed,sweep,overload,connection
#   PERF_SERVER_ARGS="..."    extra args for the main server (after --archive-cache-bytes)
#   PERF_LIMITS_ARGS="..."    extra args for the limits server
#   PERF_CONN_ARGS="..."      extra args for the conn server (expectations stay --conn-max 16 / 2s)
#   PERF_PORT / PERF_LIMITS_PORT / PERF_CONN_PORT  host ports (18280/18281/18282; avoid busy 18081)
#   PERF_OUT=.logs/perf-limits result directory (gitignored)
#   PERF_STRICT=1             pass --strict to the load test (exit 1 on failed gates)
# Results: <PERF_OUT>/manifest.json, result-<profile>.json, result-<profile>.txt
# The script never runs run-all.sh / CI and never writes outside .logs/perf-limits
# (plus Docker's own image/volume/containers).

set -eo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${PERF_IMAGE:-mirador-perf-limits:local}"
VOLUME="${PERF_VOLUME:-mirador-perf-limits-data}"
PORT="${PERF_PORT:-18280}"
LIMITS_PORT="${PERF_LIMITS_PORT:-18281}"
CONN_PORT="${PERF_CONN_PORT:-18282}"
OUT_DIR="${PERF_OUT:-$REPO/.logs/perf-limits}"
MAIN_NAME="${PERF_MAIN_NAME:-mirador-perf-main}"
LIMITS_NAME="${PERF_LIMITS_NAME:-mirador-perf-limits}"
CONN_NAME="${PERF_CONN_NAME:-mirador-perf-conn}"
NODE_VERSION="${PERF_NODE_VERSION:-$(tr -d '[:space:]' < "$REPO/.node-version" 2>/dev/null || true)}"
NODE_VERSION="${NODE_VERSION:-22.23.5}"
RUST_VERSION="${PERF_RUST_VERSION:-$(sed -n 's/^channel = "\(.*\)"/\1/p' "$REPO/rust-toolchain.toml" 2>/dev/null | head -1)}"
RUST_VERSION="${RUST_VERSION:-1.101.0}"
CTX_DIR=""

usage() {
  sed -n '2,/^set -eo pipefail/p' "$0" | sed -e 's/^# {0,1}//' -e '/^set -eo pipefail/d'
}

die() { echo "[error] $*" >&2; exit 1; }

cleanup_containers() {
  docker rm -f "$MAIN_NAME" "$LIMITS_NAME" "$CONN_NAME" >/dev/null 2>&1 || true
}

cleanup_all() {
  cleanup_containers
  if [ -n "$CTX_DIR" ] && [ -d "$CTX_DIR" ]; then rm -rf "$CTX_DIR"; fi
}

make_context() {
  if [ -n "$CTX_DIR" ] && [ -d "$CTX_DIR" ]; then return 0; fi
  CTX_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mirador-perf-ctx.XXXXXX")"
  mkdir -p "$CTX_DIR/repo"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a \
      --exclude target --exclude .git --exclude .logs --exclude .repowise --exclude .arch-index \
      --exclude .chrome-for-testing --exclude web/node_modules --exclude web/dist \
      --exclude '*.swp' --exclude .DS_Store \
      "$REPO/" "$CTX_DIR/repo/"
  else
    tar -C "$REPO" \
      --exclude=./target --exclude=./.git --exclude=./.logs --exclude=./.repowise \
      --exclude=./.arch-index --exclude=./.chrome-for-testing --exclude=./web/node_modules \
      --exclude=./web/dist --exclude=./.DS_Store -cf - . | tar -C "$CTX_DIR/repo" -xf -
  fi
  cat > "$CTX_DIR/Dockerfile" <<'DOCKERFILE_EOF'
# syntax=docker/dockerfile:1
FROM ubuntu:24.04 AS builder
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils build-essential pkg-config git \
    && rm -rf /var/lib/apt/lists/*
ARG NODE_VERSION=__NODE_VERSION__
RUN arch="$(dpkg --print-architecture)" \
    && case "$arch" in amd64) narch=x64 ;; arm64) narch=arm64 ;; *) echo "unsupported arch $arch"; exit 1 ;; esac \
    && curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${narch}.tar.xz" -o /tmp/node.tar.xz \
    && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \
    && rm /tmp/node.tar.xz \
    && node --version && npm --version
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain __RUST_VERSION__ --profile minimal --no-modify-path \
    && rustc --version && cargo --version
WORKDIR /repo
COPY repo/ ./
RUN npm --prefix web ci --no-audit --no-fund && npm --prefix web run build:web
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/repo/target \
    cargo build --release --locked && cp target/release/mirador /tmp/mirador

FROM ubuntu:24.04 AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libstdc++6 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
COPY --from=builder /tmp/mirador /usr/local/bin/mirador
COPY repo/tests/perf-limits.mjs /opt/mirador/tests/perf-limits.mjs
COPY repo/tests/_perf-limits-kit.mjs /opt/mirador/tests/_perf-limits-kit.mjs
COPY repo/tests/_perf-limits-scenarios.mjs /opt/mirador/tests/_perf-limits-scenarios.mjs
COPY repo/tests/_perf-limits-data.mjs /opt/mirador/tests/_perf-limits-data.mjs
WORKDIR /opt/mirador
CMD ["/bin/bash"]
DOCKERFILE_EOF
  local rendered="$CTX_DIR/Dockerfile.rendered"
  sed -e "s/__NODE_VERSION__/$NODE_VERSION/g" -e "s/__RUST_VERSION__/$RUST_VERSION/g" "$CTX_DIR/Dockerfile" > "$rendered"
  mv "$rendered" "$CTX_DIR/Dockerfile"
}

build_image() {
  command -v docker >/dev/null 2>&1 || die "docker is not available"
  make_context
  echo "[build] building $IMAGE (ubuntu:24.04, Rust $RUST_VERSION, Node $NODE_VERSION)"
  docker build --progress=plain -t "$IMAGE" "$CTX_DIR" || die "docker build failed"
}

ensure_image() {
  if [ "${PERF_REBUILD:-0}" = "1" ] || ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    build_image
  fi
}

ensure_data() {
  mkdir -p "$OUT_DIR"
  docker volume create "$VOLUME" >/dev/null
  if [ "${PERF_RESET_DATA:-0}" = "1" ] || ! docker run --rm -v "$VOLUME:/data:ro" "$IMAGE" sh -c 'test -f /data/manifest.json && test -d /data/root' >/dev/null 2>&1; then
    echo "[data] generating real dataset inside Docker volume $VOLUME (one-time, ~1-3 min)"
    docker run --rm -v "$VOLUME:/data" "$IMAGE" node /opt/mirador/tests/perf-limits.mjs --prepare-data /data > "$OUT_DIR/manifest.json" || die "dataset generation failed"
  else
    docker run --rm -v "$VOLUME:/data:ro" "$IMAGE" cat /data/manifest.json > "$OUT_DIR/manifest.json"
  fi
}

wait_ready() {
  local port="$1" name="$2" i
  for i in $(seq 1 120); do
    if ! docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null | grep -q true; then
      echo "[error] container $name exited:" >&2
      docker logs --tail 40 "$name" >&2 || true
      return 1
    fi
    if curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:$port/" 2>/dev/null; then return 0; fi
    sleep 0.5
  done
  echo "[error] $name not ready on host port $port:" >&2
  docker logs --tail 40 "$name" >&2 || true
  return 1
}

start_server() {
  local name="$1" port="$2" cpu="$3" mem="$4"
  shift 4
  docker rm -f "$name" >/dev/null 2>&1 || true
  if ! docker run -d --name "$name" \
    --cpus="$cpu" --memory="${mem}m" --memory-swap="${mem}m" \
    -p "127.0.0.1:${port}:18080" -v "$VOLUME:/data:ro" \
    -e MIRADOR_CONFIG_DIR=/tmp/mirador-config \
    "$IMAGE" mirador run perf-limits --root perf:/data/root --host 0.0.0.0 --port 18080 "$@" >/dev/null; then
    echo "[error] could not start container $name on host port $port (port in use? set PERF_PORT/PERF_LIMITS_PORT/PERF_CONN_PORT)" >&2
    return 1
  fi
  wait_ready "$port" "$name" || return 1
}

run_profile() {
  local profile="$1" cpu mem
  case "$profile" in
    1c2g) cpu=1; mem=2048 ;;
    1c4g) cpu=1; mem=4096 ;;
    2c2g) cpu=2; mem=2048 ;;
    2c4g) cpu=2; mem=4096 ;;
    4c2g) cpu=4; mem=2048 ;;
    4c4g) cpu=4; mem=4096 ;;
    *) echo "unknown profile: $profile (use 1c2g|1c4g|2c2g|2c4g|4c2g|4c4g)" >&2; return 1 ;;
  esac
  ensure_image
  ensure_data
  local cache_bytes
  cache_bytes="$(node -e 'const fs = require("node:fs"); console.log(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).mixedArchiveCacheBytes)' "$OUT_DIR/manifest.json")"
  echo "[run] profile=$profile cpu=$cpu memory=${mem}MB archive-cache-bytes=$cache_bytes"
  cleanup_containers
  local main_args=(--archive-cache-bytes "$cache_bytes")
  local extra=()
  if [ -n "${PERF_SERVER_ARGS:-}" ]; then read -r -a extra <<< "$PERF_SERVER_ARGS"; main_args+=("${extra[@]}"); fi
  start_server "$MAIN_NAME" "$PORT" "$cpu" "$mem" "${main_args[@]}" || return 1
  local limits_args=(--archive-extract-concurrency 2 --search-concurrency 2 --package-concurrency 1 --task-queue-limit 2 --task-wait-timeout 2)
  extra=()
  if [ -n "${PERF_LIMITS_ARGS:-}" ]; then read -r -a extra <<< "$PERF_LIMITS_ARGS"; limits_args+=("${extra[@]}"); fi
  start_server "$LIMITS_NAME" "$LIMITS_PORT" "$cpu" "$mem" "${limits_args[@]}" || return 1
  local conn_args=(--max-connections 16 --connection-read-timeout 2)
  extra=()
  if [ -n "${PERF_CONN_ARGS:-}" ]; then read -r -a extra <<< "$PERF_CONN_ARGS"; conn_args+=("${extra[@]}"); fi
  start_server "$CONN_NAME" "$CONN_PORT" "$cpu" "$mem" "${conn_args[@]}" || return 1
  local result_json="$OUT_DIR/result-$profile.json"
  local result_txt="$OUT_DIR/result-$profile.txt"
  local strict_args=()
  if [ "${PERF_STRICT:-0}" = "1" ]; then strict_args=(--strict); fi
  echo "[run] client tests/perf-limits.mjs -> $result_txt"
  set +e
  node "$REPO/tests/perf-limits.mjs" \
    --url "http://127.0.0.1:$PORT" --limits-url "http://127.0.0.1:$LIMITS_PORT" --conn-url "http://127.0.0.1:$CONN_PORT" \
    --manifest "$OUT_DIR/manifest.json" \
    --container "$MAIN_NAME" --limits-container "$LIMITS_NAME" --conn-container "$CONN_NAME" \
    --server-memory-mb "$mem" --limits-memory-mb "$mem" --conn-memory-mb "$mem" \
    --tps "${PERF_TPS:-20}" --duration "${PERF_DURATION:-60}" --sweep "${PERF_SWEEP:-1,2,4,8,16}" \
    --clients "${PERF_CLIENTS:-40}" --sockets-per-client "${PERF_SOCKETS_PER_CLIENT:-4}" \
    --background-tps "${PERF_BACKGROUND_TPS:-20}" --sweep-window "${PERF_SWEEP_WINDOW:-8}" \
    --overload-window "${PERF_OVERLOAD_WINDOW:-12}" --task-timeout "${PERF_TASK_TIMEOUT:-120}" \
    --scenarios "${PERF_SCENARIOS:-baseline,mixed,sweep,overload,connection}" \
    --server-args "--archive-cache-bytes $cache_bytes ${PERF_SERVER_ARGS:-}" \
    --limits-args "${limits_args[*]}" --conn-args "${conn_args[*]}" \
    "${strict_args[@]}" --json "$result_json" 2>&1 | tee "$result_txt"
  local status="${PIPESTATUS[0]}"
  set -e
  cleanup_containers
  echo "[done] profile=$profile exit=$status json=$result_json text=$result_txt"
  return "$status"
}

cmd_main() {
  local command="${1:-help}"
  [ $# -gt 0 ] && shift
  case "$command" in
    build)
      build_image
      echo "[done] image $IMAGE built"
      ;;
    data)
      ensure_image
      docker volume rm "$VOLUME" >/dev/null 2>&1 || true
      ensure_data
      echo "[done] dataset volume $VOLUME regenerated; manifest $OUT_DIR/manifest.json"
      ;;
    run)
      local profiles=("$@")
      if [ ${#profiles[@]} -eq 0 ]; then profiles=("${PERF_PROFILE:-1c2g}"); fi
      local profile
      for profile in "${profiles[@]}"; do
        run_profile "$profile"
      done
      ;;
    clean)
      cleanup_containers
      docker volume rm "$VOLUME" >/dev/null 2>&1 || true
      if [ "${1:-}" = "--image" ] || [ "${1:-}" = "--all" ]; then docker rmi -f "$IMAGE" >/dev/null 2>&1 || true; fi
      if [ "${1:-}" = "--all" ]; then docker builder prune -f >/dev/null 2>&1 || true; fi
      echo "[clean] containers and dataset volume removed${1:+ ($1)}"
      ;;
    help|-h|--help)
      usage
      ;;
    *)
      usage >&2
      exit 1
      ;;
  esac
}

trap cleanup_all EXIT
trap 'exit 130' INT TERM
cmd_main "$@"
