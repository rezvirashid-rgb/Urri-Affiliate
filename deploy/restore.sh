#!/usr/bin/env bash
# Loads a backup into a new, empty database. It stops at the first error and refuses a database that holds data.
set -euo pipefail
file=$(realpath "${1:?Usage: restore.sh <file> [project]}")
cd "$(dirname "$0")"
compose=(docker compose -p "${2:-platform}" --env-file "${ENV_FILE:-.env}" -f compose.yaml)
sql() { "${compose[@]}" exec -T db psql -U postgres -d partner_platform -v ON_ERROR_STOP=1 -Atc "$1"; }
"${compose[@]}" up -d --wait db
[ -z "$(sql "SELECT 1 FROM pg_namespace WHERE nspname = 'core'")" ] || { echo "This database already holds data. Restore into an empty one." >&2; exit 1; }
for role in app_system app_partner app_supplier app_customer; do
  [ -n "$(sql "SELECT 1 FROM pg_roles WHERE rolname = '$role'")" ] || sql "CREATE ROLE $role NOLOGIN"
done
"${compose[@]}" exec -T db pg_restore -U postgres --exit-on-error --single-transaction -d partner_platform < "$file"
echo "Restored. Now run deploy.sh."
