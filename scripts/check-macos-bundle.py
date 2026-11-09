"""Verify the built app identity and required permission declarations, without requesting access."""

import json
import plistlib
import sys
from pathlib import Path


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
    if not (app / "Contents/MacOS" / info["CFBundleExecutable"]).is_file():
        raise SystemExit("Built app executable is missing")
    print(f"Built app identity verified: {expected}; both Reminders permission declarations present.")
    print("This checks package metadata; actual permission still requires a user-approved macOS prompt.")


if __name__ == "__main__":
    main()
