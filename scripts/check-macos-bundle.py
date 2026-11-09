"""Verify the packaged app's identity, signature and permission declarations without requesting access."""

import json
import plistlib
import sys
from pathlib import Path

from macos.bundle_signature import verify_bundle_signature


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: check-macos-bundle.py <TodoBall.app>")
    root = Path(__file__).resolve().parent.parent
    config = json.loads((root / "src-tauri/tauri.conf.json").read_text())
    app = Path(sys.argv[1])
    with (app / "Contents/Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    expected = "com.threavity.todoball"
    if config["identifier"] != expected or info.get("CFBundleIdentifier") != expected:
        raise SystemExit("Built app and Tauri configuration must use the TodoBall bundle identifier")
    for key in ("NSRemindersUsageDescription", "NSRemindersFullAccessUsageDescription"):
        if not isinstance(info.get(key), str) or not info[key].strip():
            raise SystemExit(f"Built app is missing {key}")
    executable = app / "Contents/MacOS" / info["CFBundleExecutable"]
    if not executable.is_file():
        raise SystemExit("Built app executable is missing")
    architectures = verify_bundle_signature(app, executable, expected)
    print(f"Built app identity and signature verified: {expected} ({', '.join(architectures)}).")
    print("Both Reminders permission declarations present; actual notification/reminder authorization still needs a macOS prompt.")


if __name__ == "__main__":
    main()
