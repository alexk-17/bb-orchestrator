"""The sole write path. No shell, automatic retry, switch, or thread creation."""

import json
from bb import board_rows, read, require, run


def deliver(workspace, packet):
    tid = packet["id"]
    row = workspace.get(tid)
    message = packet["text"]
    require(
        isinstance(message, str)
        and message.strip()
        and len(message) <= 16000
        and chr(0) not in message
    )
    require(packet["provider"] == row["provider"])
    # Do not silently address a replacement lead after an orchestration change.
    fresh = board_rows(run("orchestrator", "status")).get(tid)
    require(
        fresh and fresh["address"] == row["address"] and fresh["role"] == row["role"]
    )
    current = read("thread", "show", tid)["thread"]
    require(
        current["id"] == tid
        and current["providerId"] == row["provider"]
        and current["environmentId"] == row["env"]
        and not current.get("archivedAt")
        and not current.get("deletedAt")
    )
    models = workspace.pickers(row, row["provider"])["models"]
    model = next((m for m in models if m["id"] == packet["model"]), None)
    require(model and not model["id"].startswith("-"))
    effort = packet.get("effort")
    tier = packet.get("tier")
    require((not model["effort"] and effort is None) or effort in model["effort"])
    require(tier == "default" or tier in model["tiers"])
    args = [
        "thread",
        "tell",
        tid,
        "--json",
        "--message-file",
        "-",
        "--mode",
        "queue",
        "--model",
        model["id"],
    ]
    if effort:
        args.extend(["--reasoning-level", effort])
    if model["tiers"]:
        args.extend(["--service-tier", tier])
    try:
        reply = json.loads(run(*args, text=message))
        require(
            reply.get("threadId") == tid
            and not reply.get("error")
            and reply.get("ok") is not False
        )
        return {"state": "queued" if reply.get("delivery") == "queued" else "sent"}
    except Exception:
        # The server could have accepted the message before the connection broke.
        return {"state": "unknown"}
