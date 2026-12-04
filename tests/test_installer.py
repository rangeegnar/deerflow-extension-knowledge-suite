"""The one-command wrapper never silently changes legacy plugins."""

import json
import os
import shutil
import subprocess
import sys
from importlib import resources
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1] / "tools"
if not TOOLS.is_dir():
    TOOLS = Path("/suite-tools")


def check(items):
    return subprocess.run([sys.executable, str(TOOLS / "check_conflicts.py")], text=True, input=json.dumps(items), capture_output=True, check=False)


@pytest.mark.parametrize(
    "key,value",
    [
        ("name", "knowledge-platform"),
        ("package", "DEERFLOW_Extension_WeKnora"),
        ("entry_point", "deerflow_extension_knowledge_center:install"),
    ],
)
def test_enabled_legacy_identity_is_rejected(key, value):
    record = dict(name="unrelated", package="-", entry_point="other:install", enabled=True)
    record[key] = value
    assert check([record]).returncode == 2
    record["enabled"] = False
    assert check([record]).returncode == 0


def test_bad_inventory_fails_closed():
    assert check([{"enabled": True}]).returncode == 2
    assert check({}).returncode == 2


@pytest.fixture
def installer(tmp_path, monkeypatch):
    if sys.platform == "win32":
        pytest.skip("installer requires Bash")
    root = Path(__file__).resolve().parents[1]
    original = root / "install.sh"
    if not original.exists():
        original = Path("/suite-installer/install.sh")
    example = tmp_path / "examples" / "knowledge-suite"
    (example / "tools").mkdir(parents=True)
    shutil.copyfile(TOOLS / "check_conflicts.py", example / "tools" / "check_conflicts.py")
    shutil.copyfile(original, example / "install.sh")
    migration = Path("deerflow_extension_knowledge_suite/platform/migrations/001_initial.sql")
    source = root / migration
    if not source.is_file():
        source = resources.files("deerflow_extension_knowledge_suite").joinpath("platform/migrations/001_initial.sql")
    (example / migration).parent.mkdir(parents=True)
    (example / migration).write_bytes(source.read_bytes())
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / "pyproject.toml").touch()
    (backend / "uv.lock").touch()
    fake = tmp_path / "bin"
    fake.mkdir()
    uv = fake / "uv"
    uv.write_text("""#!/bin/sh
printf '%s\\n' "$*" >> "$CALLS"
case "$*" in
  *'list --json') printf '%s\\n' "$INVENTORY" ;;
esac
""")
    uv.chmod(0o755)
    for name in ("psql", "docker"):
        tool = fake / name
        tool.write_text("""#!/bin/sh
printf '%s %s\\n' "${0##*/}" "$*" >> "$CALLS"
cat > "$SQL_INPUT"
exit "${SQL_STATUS:-0}"
""")
        tool.chmod(0o755)
    logfile = tmp_path / "calls"
    sql_input = tmp_path / "sql-input"
    monkeypatch.setenv("PATH", str(fake) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("DEER_FLOW_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setenv("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://app@runtime.invalid/example")
    monkeypatch.setenv("CALLS", str(logfile))
    monkeypatch.setenv("SQL_INPUT", str(sql_input))
    monkeypatch.setenv("INVENTORY", "[]")
    monkeypatch.setenv("PGDATABASE", "example")
    monkeypatch.setenv("PGUSER", "migration_owner")
    monkeypatch.setenv("PGHOST", "postgres.example")
    monkeypatch.setenv("PGPASSWORD", "test_secret_never_in_argv")
    monkeypatch.delenv("SQL_STATUS", raising=False)
    return ["bash", str(example / "install.sh")], logfile, sql_input


def test_wrapper_delegates_to_manager_without_services_or_legacy_mutation(installer, monkeypatch):
    args, logfile, sql_input = installer
    subprocess.run(args, check=True)
    lines = logfile.read_text().splitlines()
    assert lines == [
        "run --frozen --no-group extensions deerflow extensions list --json",
        f"run --frozen --no-group extensions deerflow extensions install {Path(args[1]).parent} --yes --required",
    ]
    assert not sql_input.exists()
    logfile.unlink()
    monkeypatch.setenv("INVENTORY", json.dumps([{"name": "weknora", "package": "-", "entry_point": "weknora:install", "enabled": True}]))
    assert subprocess.run(args, check=False).returncode == 2
    assert logfile.read_text().splitlines() == [lines[0]]
    assert not sql_input.exists()


@pytest.mark.parametrize("docker", [False, True], ids=["native", "docker"])
def test_opt_in_runs_only_first_migration_before_installing_extension(installer, monkeypatch, docker):
    args, logfile, sql_input = installer
    flags = ["--init-db"]
    if docker:
        monkeypatch.delenv("PGHOST")
        flags += ["--postgres-container", "named-postgres"]
    result = subprocess.run(args + flags, capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stderr
    inventory, migrate, install = logfile.read_text().splitlines()
    assert inventory.endswith("extensions list --json")
    assert migrate.startswith("docker exec -i named-postgres psql " if docker else "psql ")
    expected_host = "/var/run/postgresql" if docker else "postgres.example"
    assert f"--host={expected_host}" in migrate
    assert "--dbname=example" in migrate and "--username=migration_owner" in migrate
    assert "--single-transaction" in migrate and "--set=ON_ERROR_STOP=1" in migrate
    assert "--no-password" in migrate and "test_secret_never_in_argv" not in migrate
    assert install.endswith("--yes --required")
    sql = sql_input.read_text()
    assert "CREATE TABLE IF NOT EXISTS knowledge_platform.state" in sql
    assert "ON CONFLICT (singleton) DO NOTHING" in sql
    assert "DROP " not in sql and "GRANT " not in sql and "tenant_id" not in sql


@pytest.mark.parametrize(
    "key,value",
    [
        ("PGDATABASE", "other_database"),
        ("PGDATABASE", "postgresql://wrong.invalid/example"),
        ("PGUSER", None),
        ("PGHOST", None),
        ("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://app@runtime.invalid/example?dbname=other"),
    ],
)
def test_init_db_rejects_an_ambiguous_target_without_running_sql(installer, monkeypatch, key, value):
    args, logfile, sql_input = installer
    if value is None:
        monkeypatch.delenv(key)
    else:
        monkeypatch.setenv(key, value)
    result = subprocess.run([*args, "--init-db"], capture_output=True, text=True, check=False)
    assert result.returncode == 2
    assert not logfile.exists()
    assert not sql_input.exists()
    assert "test_secret_never_in_argv" not in result.stderr


def test_init_db_leaves_database_alone_on_legacy_conflict(installer, monkeypatch):
    args, logfile, sql_input = installer
    monkeypatch.setenv("INVENTORY", json.dumps([{"name": "weknora", "package": "-", "entry_point": "weknora:install", "enabled": True}]))
    result = subprocess.run([*args, "--init-db"], check=False)
    assert result.returncode == 2 and logfile.exists()
    assert logfile.read_text().splitlines() == ["run --frozen --no-group extensions deerflow extensions list --json"]
    assert not sql_input.exists()


def test_failed_migration_does_not_enable_extension(installer, monkeypatch):
    args, logfile, sql_input = installer
    monkeypatch.setenv("SQL_STATUS", "3")
    result = subprocess.run([*args, "--init-db"], check=False)
    assert result.returncode == 3
    inventory, migrate = logfile.read_text().splitlines()
    assert inventory.endswith("extensions list --json")
    assert migrate.startswith("psql ")
    assert sql_input.exists()
