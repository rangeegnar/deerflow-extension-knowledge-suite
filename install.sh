#!/usr/bin/env bash
# Trust and install this local example with the official DeerFlow manager.
# Only --init-db may create the initial schema; no connection seeding, grants or service startup.
set -euo pipefail

usage() {
  echo "Usage: bash install.sh [--init-db [--postgres-container NAME]]"
}

init_db=false
postgres_container=
if [[ "${1:-}" == "--init-db" ]]; then
  init_db=true
  shift
  if [[ "${1:-}" == "--postgres-container" && "${2:-}" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
    postgres_container="$2"
    shift 2
  fi
fi
if [[ "$#" != 0 ]]; then
  usage >&2
  exit 2
fi
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd -- "${DEER_FLOW_PROJECT_ROOT:-$source_dir/../..}"
project="$(pwd -P)"
if [[ ! -f "$project/backend/pyproject.toml" || ! -f "$project/backend/uv.lock" ]]; then
  echo "Select a DeerFlow checkout with a managed backend lockfile." >&2
  exit 2
fi
case "${KNOWLEDGE_PLATFORM_DATABASE_URL:-}" in
  postgresql://*|postgres://*) ;;
  *) echo "Set KNOWLEDGE_PLATFORM_DATABASE_URL to your intended PostgreSQL deployment before installing." >&2; exit 2;;
esac
if "$init_db"; then
  if [[ ! "${PGDATABASE:-}" =~ ^[A-Za-z0-9_.-]+$ || -z "${PGUSER:-}" ]]; then
    echo "--init-db requires explicit PGDATABASE and PGUSER for the migration connection." >&2
    exit 2
  fi
  if ! python3 - <<'CHECK_DATABASE'
import os
from urllib.parse import parse_qsl, unquote, urlsplit

try:
    target = urlsplit(os.environ["KNOWLEDGE_PLATFORM_DATABASE_URL"])
    matches = unquote(target.path.removeprefix("/")) == os.environ["PGDATABASE"]
    overrides_db = any(key == "dbname" for key, _ in parse_qsl(target.query, keep_blank_values=True))
except ValueError:
    raise SystemExit(1) from None
raise SystemExit(0 if matches and not overrides_db else 1)
CHECK_DATABASE
  then
    echo "PGDATABASE must match the explicit database in KNOWLEDGE_PLATFORM_DATABASE_URL (no dbname override)." >&2
    exit 2
  fi

  migration="$source_dir/deerflow_extension_knowledge_suite/platform/migrations/001_initial.sql"
  if [[ ! -r "$migration" ]]; then
    echo "Missing the packaged Knowledge Suite initial migration." >&2
    exit 2
  fi
  psql_args=(-X --no-password --set=ON_ERROR_STOP=1 --single-transaction
             "--dbname=$PGDATABASE" "--username=$PGUSER" --file=-)
  if [[ -n "$postgres_container" ]]; then
    migrate=(docker exec -i "$postgres_container" psql --host=/var/run/postgresql "${psql_args[@]}")
  elif [[ -n "${PGHOST:-}" ]]; then
    migrate=(psql "--host=$PGHOST" "${psql_args[@]}")
  else
    echo "--init-db requires an explicit PGHOST or --postgres-container NAME." >&2
    exit 2
  fi
  if ! command -v "${migrate[0]}" >/dev/null; then
    printf 'Database initialization requires %s on PATH.\n' "${migrate[0]}" >&2
    exit 2
  fi
fi
export DEER_FLOW_PROJECT_ROOT="$project"
cd -- "$project/backend"
cli=(uv run --frozen --no-group extensions deerflow extensions)
"${cli[@]}" list --json | python3 "$source_dir/tools/check_conflicts.py"
if "$init_db"; then
  "${migrate[@]}" < "$migration"
fi
exec "${cli[@]}" install "$source_dir" --yes --required
