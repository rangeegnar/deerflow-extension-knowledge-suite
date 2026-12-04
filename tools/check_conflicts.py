"""Validate the real extension-manager inventory; never edit operator config."""

import json
import re
import sys

LEGACY = {"knowledge-center", "knowledge-management", "knowledge-platform", "weknora"}


def legacy_key(value: str) -> str:
    return re.sub(r"[-_.]+", "-", value.strip()).lower().removeprefix("deerflow-extension-")


def main() -> int:
    try:
        inventory = json.load(sys.stdin)
        if not isinstance(inventory, list):
            raise ValueError
        conflicts = set()
        for item in inventory:
            if not isinstance(item, dict) or type(item.get("enabled")) is not bool:
                raise ValueError
            keys = ("name", "package", "entry_point")
            if any(not isinstance(item.get(key), str) for key in keys):
                raise ValueError
            if item["enabled"]:
                candidates = [item["name"], item["package"], item["entry_point"].split(":", 1)[0].split(".", 1)[0]]
                conflicts.update(key for value in candidates if (key := legacy_key(value)) in LEGACY)
    except (ValueError, TypeError):
        print("Cannot verify configured extensions; install not started.", file=sys.stderr)
        return 2
    if conflicts:
        print("Disable the enabled legacy knowledge entries explicitly first: " + ", ".join(sorted(conflicts)), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
