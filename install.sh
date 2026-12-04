#!/usr/bin/env bash
# Trust and install this local example with the official DeerFlow manager.
# Does not start services, migrate the DB, edit retrieval settings or disable legacy packages.
set -euo pipefail

if [[ "$#" != 0 ]]; then
  echo "Usage: bash examples/deerflow-extension-knowledge-suite/install.sh" >&2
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
export DEER_FLOW_PROJECT_ROOT="$project"
cd -- "$project/backend"
cli=(uv run --frozen --no-group extensions deerflow extensions)
"${cli[@]}" list --json | python3 "$source_dir/tools/check_conflicts.py"
exec "${cli[@]}" install "$source_dir" --yes --required
