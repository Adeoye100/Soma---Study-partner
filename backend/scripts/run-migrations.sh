#!/usr/bin/env bash
set -euo pipefail

# Applies Soma production database migrations (007 and 008) to Postgres / Supabase.
# Usage:
#   DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres" pnpm run migrate

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="${SCRIPT_DIR}/../migrations"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "[ERROR] DATABASE_URL is not set."
  echo "[INFO] Export your Supabase Postgres connection string from:"
  echo "       Supabase Dashboard -> Project Settings -> Database -> Connection string (URI)"
  echo "[INFO] Or paste migrations/007_create_material_replicas.sql and"
  echo "       migrations/008_clerk_exams_quotas_and_pins.sql into the Supabase SQL Editor."
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "[ERROR] psql is not installed on this machine."
  exit 1
fi

MIGRATIONS=(
  "007_create_material_replicas.sql"
  "008_clerk_exams_quotas_and_pins.sql"
  "009_study_reminders_and_references.sql"
)

for file in "${MIGRATIONS[@]}"; do
  full_path="${MIGRATIONS_DIR}/${file}"
  echo "[INFO] Applying migration: ${file}"
  psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -f "${full_path}"
  echo "[OK] Applied ${file}"
done

echo "[DONE] All production migrations applied successfully."
