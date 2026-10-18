#!/usr/bin/env bash
# Nightly backup of everything the queue system can't regenerate:
#   - the MariaDB database (all tickets, users, departments, displays, playlists…)
#   - MeshCentral's data volume (server certificates + accounts; losing it means
#     reinstalling the agent on every TV PC)
#   - backend/.env (APP_KEY and the relay/DB settings)
# Keeps KEEP_DAYS days in backups/daily/. Set BACKUP_COPY_DIR to also copy each
# backup off this PC, e.g. BACKUP_COPY_DIR=/mnt/z/mmg-queue-backups (a mapped share).
#
# Run from Windows: wsl -d Ubuntu --cd ~/projects/mwc_queueing -- bash tools/backup/backup.sh
set -euo pipefail

cd "$(dirname "$0")/../.."
DEST=backups/daily
KEEP_DAYS=${KEEP_DAYS:-14}
COPY_DIR=${BACKUP_COPY_DIR:-}
TS=$(date +%Y%m%d-%H%M)
LOG="$DEST/backup.log"

mkdir -p "$DEST"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" | tee -a "$LOG"; }
fail() { log "FAILED: $*"; exit 1; }

# 1. Database: a consistent snapshot without locking the live tables.
db="$DEST/mwc_queueing-$TS.sql.gz"
docker compose exec -T mysql sh -c 'exec mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction --routines --triggers mwc_queueing' \
  | gzip > "$db.part" || fail "database dump"
zcat "$db.part" | tail -n 1 | grep -q 'Dump completed' || fail "database dump is incomplete"
mv "$db.part" "$db"

# 2. MeshCentral data (NeDB files, certificates).
mesh="$DEST/meshcentral-data-$TS.tar.gz"
docker compose exec -T meshcentral tar czf - -C /opt/meshcentral/meshcentral-data . > "$mesh.part" || fail "meshcentral archive"
[ -s "$mesh.part" ] || fail "meshcentral archive is empty"
mv "$mesh.part" "$mesh"

# 3. App settings.
cp backend/.env "$DEST/backend.env-$TS"

# 4. Keep KEEP_DAYS days.
find "$DEST" -maxdepth 1 -type f \( -name '*.sql.gz' -o -name '*.tar.gz' -o -name 'backend.env-*' \) -mtime +"$KEEP_DAYS" -delete

# 5. Optional copy off this PC.
if [ -n "$COPY_DIR" ]; then
  mkdir -p "$COPY_DIR" && cp "$db" "$mesh" "$DEST/backend.env-$TS" "$COPY_DIR"/ || fail "copy to $COPY_DIR"
fi

log "OK $(basename "$db") ($(du -h "$db" | cut -f1)), $(basename "$mesh") ($(du -h "$mesh" | cut -f1))${COPY_DIR:+, copied to $COPY_DIR}"
