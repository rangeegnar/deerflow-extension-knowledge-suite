# Review the standalone Knowledge Suite

The package and its Python and browser tests live in this repository. No copy
under DeerFlow's `examples/` is needed. Keep the Suite checkout separate from the
DeerFlow checkout; use the [README](README.md) for operator installation.

## Test the wheel against a DeerFlow checkout

Run from the Suite checkout with Python 3.12, uv, and Node.js. Set
`DEERFLOW_ROOT` to the absolute path of a compatible DeerFlow checkout (the
migration was checked against
[`55576b2`](https://github.com/bytedance/deer-flow/commit/55576b21875ea9733d9c86b332d6d25b998574b9),
with harness 2.3.0-dev and extension API 0.2.13).

```bash
set -euo pipefail
: "${DEERFLOW_ROOT:?Set DEERFLOW_ROOT to the absolute path of a DeerFlow checkout}"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
uv build --wheel --out-dir "$scratch/dist"
wheel=$(find "$scratch/dist" -maxdepth 1 -name '*.whl' -print -quit)
uv venv --python 3.12 "$scratch/venv"
uv export --project "$DEERFLOW_ROOT/backend" --locked --no-dev \
  --no-emit-workspace --no-hashes --format requirements-txt \
  | grep '^mcp==' > "$scratch/constraints.txt"
uv pip install --python "$scratch/venv/bin/python" \
  --constraint "$scratch/constraints.txt" \
  -e "$DEERFLOW_ROOT/backend/packages/extension-api" \
  -e "$DEERFLOW_ROOT/backend/packages/harness" "${wheel}[dev]"
PATH="$scratch/venv/bin:$PATH" python "$DEERFLOW_ROOT/scripts/check_extension.py" "$PWD"
"$scratch/venv/bin/ruff" check .
"$scratch/venv/bin/ruff" format --check .
env -u RANGE_KNOWLEDGE_TEST_DSN -u KNOWLEDGE_SUITE_ISOLATED_TEST \
  "$scratch/venv/bin/python" -m pytest -q
node --test tests/browser/*.test.mjs
```

The Python tests verify wheel installation and real DeerFlow loader registration
without the four legacy packages. Tests that reset PostgreSQL state are skipped
without an explicitly isolated database. To run those cases, use
`tests/run-isolated.sh` with a disposable test image as described in the README.
Do not point tests at an operator database or use real WeKnora credentials.

Keep the suite's existing resource, tenant, and credential boundaries when
editing the extension. Installing the package is not authorization.
