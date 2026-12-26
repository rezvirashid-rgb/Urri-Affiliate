#!/usr/bin/env bash
# Puts the current code live. New copies start beside the old ones, and the old ones stop only when the new ones answer.
# For a test site, run a second copy with its own settings:  ./deploy.sh test   (uses .env in a folder named by ENV_FILE)
set -euo pipefail
cd "$(dirname "$0")"
project=${1:-platform}
compose=(docker compose -p "$project" --env-file "${ENV_FILE:-.env}" -f compose.yaml)
export VERSION=${VERSION:-$(git rev-parse --short HEAD)}

docker build -t "partner-platform:$VERSION" -t partner-platform:latest ${BUILD_ARGS:-} -f "${DOCKERFILE:-../Dockerfile}" ..
"${compose[@]}" up -d --wait db
# Changes to the database must work with the version still running until it is replaced.
"${compose[@]}" run --rm migrate

roll() { # service
  local old
  old=$("${compose[@]}" ps -q "$1")
  if [ -z "$old" ]; then "${compose[@]}" up -d --no-deps --wait "$1"; return; fi
  "${compose[@]}" up -d --no-deps --no-recreate --wait --scale "$1=2" "$1"
  sleep 3 # for the proxy to see the new copy
  docker stop $old >/dev/null && docker rm $old >/dev/null
}
roll api
roll web
"${compose[@]}" up -d --no-deps worker proxy
echo "Version $VERSION is live."
