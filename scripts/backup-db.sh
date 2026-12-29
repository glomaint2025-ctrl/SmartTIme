#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/Users/deshansiriwardhana/Documents/GitHub/SmartTIme"
BACKUP_DIR="$HOME/Documents/SmartTime-Backups"
ENV_FILE="$PROJECT_DIR/.env"
PG_DUMP="/opt/homebrew/opt/libpq/bin/pg_dump"

mkdir -p "$BACKUP_DIR"

if [ ! -f "$ENV_FILE" ]; then
  echo "[$(date)] ERROR: .env file not found at $ENV_FILE" >> "$BACKUP_DIR/backup.log"
  exit 1
fi

DATABASE_URL=$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -n 1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^["'\'']//' -e 's/["'\'']$//')

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[$(date)] ERROR: DATABASE_URL is empty in .env" >> "$BACKUP_DIR/backup.log"
  exit 1
fi

OUT_FILE="$BACKUP_DIR/smarttime-$(date +%Y-%m-%d_%H-%M).sql"
"$PG_DUMP" "$DATABASE_URL" --no-owner --no-acl -f "$OUT_FILE"

# Keep only the last 30 backups
find "$BACKUP_DIR" -name "smarttime-*.sql" -type f -mtime +30 -delete

echo "[$(date)] OK: Saved backup to $OUT_FILE" >> "$BACKUP_DIR/backup.log"
