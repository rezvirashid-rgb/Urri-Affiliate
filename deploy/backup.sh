#!/usr/bin/env bash
# Writes the whole database to one dated file in the folder you name.
set -euo pipefail
folder=${1:?Usage: backup.sh <folder> [project]}
mkdir -p "$folder"
file=$(realpath "$folder")/$(date +%F_%H%M).dump
cd "$(dirname "$0")"
docker compose -p "${2:-platform}" --env-file "${ENV_FILE:-.env}" -f compose.yaml exec -T db pg_dump -U postgres --format=custom partner_platform > "$file.part"
mv "$file.part" "$file"
echo "$file"
