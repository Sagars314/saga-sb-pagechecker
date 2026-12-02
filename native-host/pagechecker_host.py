#!/usr/bin/env python3
"""Saga PageChecker output helper (Chrome "native messaging" host).

Chrome starts this script when the extension asks it to save a file, and it writes the file
into <project>/output (override with the PAGECHECKER_OUTPUT environment variable).
Protocol: every message is a 4-byte native-endian length followed by UTF-8 JSON, on stdin/stdout.

Messages:  {"type": "ping"}
           {"type": "write", "name": "file.csv", "sub": "" | "screenshots",
            "encoding": "utf8" | "base64", "data": "..."}
Only plain file names inside output/ or output/screenshots/ are accepted.
"""
import base64
import json
import os
import re
import struct
import sys
from pathlib import Path

OUT = Path(os.environ.get("PAGECHECKER_OUTPUT") or Path(__file__).resolve().parent.parent / "output")
SUBDIRS = {"", "screenshots"}
SAFE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._ -]{0,150}$")   # no slashes, no leading dot
MAX_BYTES = 50 * 1024 * 1024


def read_message():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    (length,) = struct.unpack("=I", raw)
    return json.loads(sys.stdin.buffer.read(length).decode("utf-8"))


def send(obj):
    data = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def handle(msg):
    kind = msg.get("type")
    if kind == "ping":
        OUT.mkdir(parents=True, exist_ok=True)
        return {"ok": True, "dir": str(OUT)}
    if kind != "write":
        return {"ok": False, "error": "unknown message type"}

    name, sub = str(msg.get("name", "")), str(msg.get("sub", ""))
    if sub not in SUBDIRS:
        return {"ok": False, "error": "folder not allowed"}
    if not SAFE_NAME.match(name):
        return {"ok": False, "error": "file name not allowed"}

    encoding = msg.get("encoding", "utf8")
    if encoding == "base64":
        payload = base64.b64decode(str(msg.get("data", "")), validate=True)
    elif encoding == "utf8":
        payload = str(msg.get("data", "")).encode("utf-8")
    else:
        return {"ok": False, "error": "unknown encoding"}
    if len(payload) > MAX_BYTES:
        return {"ok": False, "error": "file too large"}

    folder = OUT / sub if sub else OUT
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / (name + ".tmp")
    tmp.write_bytes(payload)
    os.replace(tmp, folder / name)          # atomic: never leaves a half-written file
    return {"ok": True, "path": str(folder / name)}


def main():
    while True:
        msg = read_message()
        if msg is None:
            break
        try:
            send(handle(msg))
        except Exception as exc:            # report, never crash silently
            send({"ok": False, "error": f"{type(exc).__name__}: {exc}"})


if __name__ == "__main__":
    main()