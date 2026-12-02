#!/usr/bin/env python3
"""Registers the PageChecker output helper with Chromium-based browsers on Linux.

Usage:  python3 native-host/install.py <extension-id>
(the id is shown on chrome://extensions under the extension's name; Developer mode must be on)
"""
import json
import re
import stat
import sys
from pathlib import Path

NAME = "com.saga.pagechecker"
HOST = Path(__file__).resolve().parent / "pagechecker_host.py"
BROWSERS = {
    "Google Chrome": ".config/google-chrome",
    "Chromium": ".config/chromium",
    "Brave": ".config/BraveSoftware/Brave-Browser",
    "Microsoft Edge": ".config/microsoft-edge",
    "Vivaldi": ".config/vivaldi",
}


def main(argv):
    ids = argv[1:]
    if not ids or not all(re.fullmatch(r"[a-p]{32}", i) for i in ids):
        print(__doc__)
        print("Error: give the 32-letter extension id (letters a-p only).")
        return 2

    HOST.chmod(HOST.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    manifest = {
        "name": NAME,
        "description": "Saga PageChecker: saves results into the project's output folder",
        "path": str(HOST),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{i}/" for i in ids],
    }
    done = []
    for label, rel in BROWSERS.items():
        profile_root = Path.home() / rel
        if profile_root.is_dir():
            target = profile_root / "NativeMessagingHosts"
            target.mkdir(parents=True, exist_ok=True)
            (target / f"{NAME}.json").write_text(json.dumps(manifest, indent=2))
            done.append(f"{label}: {target / (NAME + '.json')}")

    if not done:
        print("No supported browser profile folder found under ~/.config. Nothing installed.")
        return 1
    print("Installed for:")
    print("\n".join("  " + d for d in done))
    print(f"\nFiles will be saved to: {HOST.parent.parent / 'output'}")
    print("Now reload the extension on chrome://extensions.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))