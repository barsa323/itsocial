#!/usr/bin/env bash
# Backup drill: the real backup image dumps the database, encrypts it, uploads it, then restores
# it into a temporary database and compares every table's row count and the migrations
# (apps/backup). Runs against the development stack (docker compose up) in CI and locally.
#
#   scripts/backup-drill.sh            builds the image first
#   SKIP_BUILD=1 scripts/backup-drill.sh
#
# A throwaway age key pair is made for the drill and deleted afterwards. The backups go to a
# drill bucket in the local SeaweedFS; production sends them to another provider (deploy/README.md).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
image=itp/backup:drill
network="${COMPOSE_NETWORK:-itp_default}"

value() { grep -E "^$1=" .env | head -n1 | cut -d= -f2-; }
pg_user="$(value POSTGRES_USER)"
pg_password="$(value POSTGRES_PASSWORD)"
pg_db="$(value POSTGRES_DB)"

if [ "${SKIP_BUILD:-}" != "1" ]; then
  docker build --target backup -t "$image" .
fi

keys="$(mktemp -d)"
trap 'rm -rf "$keys"' EXIT
chmod 755 "$keys"
docker run --rm --entrypoint age-keygen "$image" 2>/dev/null > "$keys/key.txt"
chmod 644 "$keys/key.txt"
recipient="$(grep -o 'age1[0-9a-z]*' "$keys/key.txt" | head -n1)"

# Git Bash on Windows: give Docker a Windows path and leave container paths alone.
host_keys="$keys"
if command -v cygpath >/dev/null 2>&1; then host_keys="$(cygpath -w "$keys")"; fi
export MSYS_NO_PATHCONV=1

run() {
  docker run --rm --network "$network" \
    -e DATABASE_URL="postgresql://${pg_user}:${pg_password}@postgres:5432/${pg_db}" \
    -e BACKUP_S3_ENDPOINT=http://seaweedfs:8333 \
    -e BACKUP_S3_BUCKET="itp-backup-drill-$(date +%s)" \
    -e BACKUP_S3_ACCESS_KEY_ID="$(value S3_ACCESS_KEY_ID)" \
    -e BACKUP_S3_SECRET_ACCESS_KEY="$(value S3_SECRET_ACCESS_KEY)" \
    -e BACKUP_AGE_RECIPIENT="$recipient" \
    -e BACKUP_AGE_IDENTITY_FILE=/run/backup-key/key.txt \
    -e BACKUP_WORK_DIR=/tmp/work \
    -v "$host_keys:/run/backup-key:ro" \
    --entrypoint sh "$image" -c "$1"
}

# One container: the bucket name is fixed for the whole drill.
run 'set -e
  node dist/main.js create-bucket
  node dist/main.js backup
  node dist/main.js restore-check'
echo "Backup drill passed."
