"""Line-oriented bridge between the local WKWebView and BB."""

import json
import sys
import os
import threading
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bb import Workspace, context, usage, transcript, require, redact, recent_updates  # noqa: E402


output = threading.Lock()


def emit(kind, **fields):
    with output:
        print(
            json.dumps(
                dict(kind=kind, **fields), ensure_ascii=True, separators=(",", ":")
            ),
            flush=True,
        )


def handle(ws, p):
    kind = p.get("kind")
    tid = p.get("id")
    key = p.get("key")
    try:
        row = ws.get(tid)
        if kind == "history":
            limit = p.get("limit", 12)
            require(limit in (12, 40, 100))
            result = transcript(tid, limit)
        elif kind == "recap":
            result = recent_updates(tid)
        elif kind == "settings":
            result = ws.settings(row)
        elif kind == "catalog":
            result = ws.pickers(row, p["provider"])
        elif kind == "context":
            result = context(tid)
        elif kind == "usage":
            result = usage(row["host"])
        elif kind == "send":
            require(not os.getenv("BB_LIVE_VERIFY"))
            result = ws.send(p)
            result["display"] = redact(p["text"])
        else:
            return
        emit(kind, id=tid, key=key, data=result)
    except Exception:
        emit(kind, id=tid, key=key, error=True)


def main():
    ws = Workspace()
    refresh = threading.Event()
    stopped = threading.Event()
    pool = ThreadPoolExecutor(5)

    def commands():
        for line in sys.stdin:
            try:
                p = json.loads(line)
                if p["kind"] == "refresh":
                    refresh.set()
                else:
                    pool.submit(handle, ws, p)
            except (ValueError, KeyError, TypeError):
                continue
        stopped.set()
        refresh.set()

    threading.Thread(target=commands, daemon=True).start()
    # Optional machine-local, read-only feeds are packaged separately.
    if Path(__file__).with_name("extras.py").exists():
        import extras

        ws.checkpoint_loader = getattr(extras, "get_checkpoints", None)
        if hasattr(extras, "start"):
            extras.start(emit, stopped)
    while not stopped.is_set():
        start = time.monotonic()
        refresh.clear()
        try:
            data = ws.board(lambda items: emit("board", data=items, partial=True))
            emit("board", data=data)
        except Exception:
            emit("board", error=True)
        refresh.wait(max(5, 30 - (time.monotonic() - start)))
    pool.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
