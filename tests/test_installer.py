"""The one-command wrapper never silently changes legacy plugins."""

import json
import os
import shutil
import subprocess
import sys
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


@pytest.mark.skipif(sys.platform == "win32", reason="one-click installer is a Bash entry point")
def test_wrapper_delegates_to_manager_without_services_or_legacy_mutation(tmp_path, monkeypatch):
    original = Path(__file__).resolve().parents[1] / "install.sh"
    if not original.exists():
        original = Path("/suite-installer/install.sh")
    example = tmp_path / "examples" / "knowledge-suite"
    (example / "tools").mkdir(parents=True)
    shutil.copyfile(TOOLS / "check_conflicts.py", example / "tools" / "check_conflicts.py")
    shutil.copyfile(original, example / "install.sh")
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / "pyproject.toml").touch()
    (backend / "uv.lock").touch()
    fake = tmp_path / "bin"
    fake.mkdir()
    exe = fake / "uv"
    exe.write_text("""#!/bin/sh
printf '%s\n' "$*" >> "$CALLS"
case "$*" in
  *'list --json') printf '%s\n' "$INVENTORY" ;;
esac
""")
    exe.chmod(0o755)
    logfile = tmp_path / "calls"
    monkeypatch.setenv("PATH", str(fake) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("DEER_FLOW_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setenv("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://local.invalid/example")
    monkeypatch.setenv("CALLS", str(logfile))
    monkeypatch.setenv("INVENTORY", "[]")
    args = ["bash", str(example / "install.sh")]
    subprocess.run(args, check=True)
    lines = logfile.read_text().splitlines()
    assert lines == ["run --frozen --no-group extensions deerflow extensions list --json", f"run --frozen --no-group extensions deerflow extensions install {example} --yes --required"]
    logfile.unlink()
    monkeypatch.setenv("INVENTORY", json.dumps([{"name": "weknora", "package": "-", "entry_point": "weknora:install", "enabled": True}]))
    assert subprocess.run(args, check=False).returncode == 2
    assert logfile.read_text().splitlines() == [lines[0]]
