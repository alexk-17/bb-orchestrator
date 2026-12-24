"""Small BB CLI adapter. Text from threads is display data, never an instruction."""

import json
import os
import re
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from signals import signals, progress

HOME = Path.home()
CLI = HOME / ".bb/bin/bb"


def require(value):
    if not value:
        raise ValueError("Invalid or outdated request")


def run(*args, text=None, timeout=40):
    result = subprocess.run(
        [str(CLI), *args],
        input=text,
        capture_output=True,
        timeout=timeout,
        stdin=subprocess.DEVNULL if text is None else None,
        cwd=HOME,
        env={**os.environ, "NO_COLOR": "1"},
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode:
        raise RuntimeError("BB command failed")
    return result.stdout


def read(*args):
    return json.loads(run(*args, "--json"))


def board_rows(raw):
    pattern = r"((?:lead|thread):[A-Za-z0-9_:.~-]+|cos)\s+(lead|thread|cos)\s+([\w-]+)\s+(thr_[a-zA-Z0-9_-]+)\s+parent=([\w-]+)"
    rows = {}
    for line in raw.splitlines():
        m = re.fullmatch(pattern, line.strip())
        if not m:
            continue
        addr, role, status, tid, parent = m.groups()
        if status != "archived":
            rows[tid] = dict(
                id=tid, address=addr, role=role, parent=parent, state=status
            )
    require(any(r["role"] == "cos" for r in rows.values()))
    count = re.search(r"Needs you: (\d+) card\(s\)", raw)
    if count:
        next(r for r in rows.values() if r["role"] == "cos")["decisions"] = int(
            count[1]
        )
    return rows


def redact(text):
    text = re.sub(
        r"(?i)\b(bearer|token|secret|api[_ -]?key|password|access[_ -]?key|authorization)\s*[:= ]\s*\S+",
        r"\1 [redacted]",
        text,
    )
    return re.sub(r"(https?://\S+?)\?[^\s]+", r"\1?[redacted]", text)


def project_plan(status):
    """Keep the lead's exact states. A skipped or current step is never done."""
    updated = status.get("updatedAt")
    steps = status.get("steps")
    if type(updated) is not int or not 0 < updated <= time.time() * 1000 + 60000:
        return None
    if not isinstance(steps, list) or not 1 <= len(steps) <= 8:
        return None
    items = []
    for step in steps:
        if not isinstance(step, dict):
            return None
        title, state = step.get("title"), step.get("state")
        if not isinstance(title, str) or not title.strip():
            return None
        if state not in ("done", "current", "next", "skipped"):
            return None
        items.append(dict(title=redact(title.strip())[:80], state=state))
    if sum(s["state"] == "current" for s in items) > 1:
        return None
    if all(s["state"] == "skipped" for s in items):
        return None
    plan = dict(steps=items, updated=updated)
    # Use explicit dependencies even when a lead did not mention them in chat.
    # Never copy a reference or the contents of a decision into the board.
    waits = status.get("waits") or [status.get("waitingOn")]
    if isinstance(waits, list):
        labels = []
        for wait in waits[:3]:
            if not isinstance(wait, dict) or wait.get("kind") not in (
                "external", "owner", "quota", "deploy", "qa", "colleague", "lead",
            ):
                continue
            label = wait.get("label")
            if isinstance(label, str) and label.strip():
                labels.append(redact(label.strip())[:80])
        if labels:
            plan["wait"] = " · ".join(dict.fromkeys(labels))
    # BB retains the last update card even when the steps change. Never give an
    # old job counter a new timestamp. Only accept the skill's explicit format.
    update = status.get("update")
    if isinstance(update, dict) and update.get("updateAt") == updated:
        at = update.get("at")
        if isinstance(at, str) and re.fullmatch(
            r"Run processed \d{1,8}/\d{1,8} cases\.?", at.strip(), re.I
        ):
            count = progress(at.strip().rstrip("."))
            if count:
                plan["run"] = count
    return plan


def project_plans(rows):
    """Read all plans once per board refresh, independently of thread output."""
    try:
        projects = json.loads(
            run("plugin", "rpc", "call", "orchestrator", "projects", "--json", timeout=10)
        )
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired):
        return {}
    plans = {}
    if not isinstance(projects, list):
        return plans
    for project in projects:
        if not isinstance(project, dict) or project.get("archivedAt"):
            continue
        lead, status = project.get("lead"), project.get("status")
        if not isinstance(lead, dict) or not isinstance(status, dict):
            continue
        tid = lead.get("threadId")
        row = rows.get(tid) if isinstance(tid, str) else None
        if not row or row["role"] != "lead" or row["address"] != lead.get("address"):
            continue
        if status.get("by") not in (None, tid, row["address"]):
            continue
        plan = project_plan(status)
        if plan:
            plans[tid] = {**plan, "held": bool(project.get("heldAt"))}
    return plans


def parse_log(raw):
    # BB minimal output groups operations, commentary and tool calls under
    # separate headers. Only the two conversation roles enter the transcript.
    messages = []
    current = None
    for line in raw.splitlines():
        if line.startswith("── "):
            current = None
            if m := re.match(r"── (User|Assistant) ─", line):
                current = {"role": m[1].lower(), "lines": []}
                messages.append(current)
        elif current and not line.startswith("(Showing the newest "):
            current["lines"].append(line)
    data = []
    for entry in messages:
        body = redact(chr(10).join(entry["lines"]).strip())
        if body:
            data.append(
                {
                    "role": entry["role"],
                    "text": body[:30000] + ("…" if len(body) > 30000 else ""),
                }
            )
    return data


def transcript(tid, limit):
    raw = run("thread", "log", tid, "--format", "minimal", "--limit", str(limit))
    return {
        "messages": parse_log(raw),
        "older": "(Showing the newest" in raw and limit < 100,
    }


def pending_questions(tid):
    """Extract only the visible question or title. Never copy an approval payload."""
    items = read("thread", "interactions", "list", tid)
    result = []
    for item in items:
        if item.get("status") != "pending" or item.get("threadId") != tid:
            continue
        payload = item.get("payload") or {}
        title = payload.get("title") or ""
        # Plugin requests can be secure forms. Do not expose field names or values.
        if payload.get("kind") == "plugin" or re.search(
            r"(?i)\b(?:secrets?|credentials?|passwords?|login code|otp|verification code|api key)\b",
            str(title),
        ):
            result.append("Private input required · Complete in BB")
            continue
        prompts = [
            q.get("prompt")
            for q in (payload.get("questions") or [])
            if isinstance(q, dict) and q.get("prompt")
        ]
        for title in prompts or [title]:
            if isinstance(title, str) and title.strip():
                result.append(redact(title.strip())[:240])
    return result[:8]


def recent_updates(tid):
    """Only return short, distinct lead excerpts for the project overview."""
    entries = transcript(tid, 8)["messages"]
    updates = []
    for entry in reversed(entries):
        text = entry["text"].strip()
        if entry["role"] != "assistant" or len(text) < 22:
            continue
        if re.fullmatch(r"(?:project |lead )?status updated[.!]?", text, re.I):
            continue
        excerpt = text[:420] + ("…" if len(text) > 420 else "")
        if excerpt not in updates:
            updates.append(excerpt)
        if len(updates) == 3:
            break
    return updates


def catalog(provider, env):
    items = read("provider", "models", provider["id"], "--environment", env)
    result = []
    for m in items:
        tiers = (
            [t["id"] for t in provider.get("serviceTiers") or []]
            if provider.get("capabilities", {}).get("supportsServiceTier")
            else []
        )
        if m.get("supportedServiceTiers") is not None:
            tiers = [
                t
                for t in tiers
                if any(v["id"] == t for v in m["supportedServiceTiers"])
            ]
        result.append(
            dict(
                id=m["id"],
                name=m.get("displayName") or m["id"],
                effort=[
                    v["reasoningEffort"]
                    for v in m.get("supportedReasoningEfforts") or []
                ],
                default=m.get("defaultReasoningEffort"),
                tiers=tiers,
                isDefault=m.get("isDefault", False),
            )
        )
    return result


def context(tid):
    usage = read("thread", "context", tid).get("usage") or {}
    shot = usage.get("snapshot") or {}
    return dict(
        used=shot.get("usedTokens", usage.get("usedTokens")),
        limit=shot.get("contextWindowTokens", usage.get("modelContextWindow")),
        estimated=usage.get("estimated"),
        time=shot.get("capturedAt"),
        categories=[
            {"label": v["label"], "tokens": v["tokens"]}
            for v in shot.get("categories", [])
            if v.get("kind") == "used"
        ],
    )


def usage(host):
    values = read("settings", "usage", "--machine", host)
    return {
        p: {
            "status": v.get("status"),
            "windows": [
                {k: w.get(k) for k in ("label", "usedPercent", "resetsAt")}
                for w in v.get("windows") or []
            ],
        }
        for p, v in values.items()
        if isinstance(v, dict)
    }


class Workspace:
    def __init__(self):
        self.threads = {}
        self.outputs = {}
        self.models = {}
        self.providers = {}
        self.lock = threading.Lock()
        self.seen = set()
        self.busy = set()
        self.checkpoint_loader = None

    def checkpoints(self, rows):
        """Optional local reader. Only validated, time-stamped integer counters enter the UI."""
        if self.checkpoint_loader is None:
            return {}
        try:
            # Supply a snapshot. The reader runs alongside the excerpt refresh.
            samples = self.checkpoint_loader({tid: dict(row) for tid, row in rows.items()})
        except Exception:
            # A failed optional feed must not suppress the ordinary plan.
            return {}
        if not isinstance(samples, dict):
            return {}

        result = {}
        now = time.time() * 1000
        for tid, sample in samples.items():
            if not isinstance(sample, dict) or rows.get(tid, {}).get("role") != "lead":
                continue
            done, total, when = (sample.get(k) for k in ("done", "total", "at"))
            if not all(type(v) is int for v in (done, total, when)):
                continue
            if not 0 <= done <= total <= 10**9 or not total:
                continue
            if not -60_000 <= now - when < 7_200_000:
                continue
            source = sample.get("source")
            if not isinstance(source, str) or not source.strip():
                continue
            result[tid] = dict(
                percent=done * 100 // total,
                count=f"{done:,} / {total:,} units",
                source=redact(source.strip())[:120],
                updated=when,
            )
        return result

    def discover(self):
        rows = board_rows(run("orchestrator", "status"))
        ids = list(rows)
        found = {}
        for offset in range(0, len(ids), 80):
            flags = [s for tid in ids[offset : offset + 80] for s in ("--thread", tid)]
            for t in read("thread", "list", "--include-hidden", *flags):
                tid = t["id"]
                if tid not in rows or t.get("archivedAt") or t.get("deletedAt"):
                    continue
                a = t.get("activity") or {}
                row = rows[tid]
                title = t.get("title") or row["address"]
                row.update(
                    title=redact(title[:180]),
                    updated=t.get("updatedAt"),
                    env=t.get("environmentId"),
                    host=t.get("environmentHostId"),
                    provider=t.get("providerId"),
                    pending=bool(t.get("hasPendingInteraction")),
                    commands=a.get("activeBackgroundCommandCount") or 0,
                    agents=a.get("activeBackgroundAgentCount") or 0,
                    workflows=a.get("activeWorkflowCount") or 0,
                    active=bool(
                        t.get("status") in ("active", "running", "busy")
                        or a.get("activeBackgroundCommandCount")
                        or a.get("activeBackgroundAgentCount")
                        or a.get("activeWorkflowCount")
                    ),
                )
                found[tid] = row
        require(any(r["role"] == "cos" for r in found.values()))
        self.threads = found
        return found

    def excerpt(self, row):
        tid = row["id"]
        prev = self.outputs.get(tid)
        if (
            not prev
            or row["updated"] != prev[0]
            or row["active"]
            or time.monotonic() - prev[1] > 600
        ):
            try:
                raw = redact(read("thread", "output", tid).get("output") or "")
                result = dict(
                    summary=raw[:2400],
                    facts=signals(raw[:2400]),
                    progress=progress(raw),
                )
                self.outputs[tid] = (row["updated"], time.monotonic(), result)
            except Exception:
                return {"stale": True}
        return self.outputs[tid][2]

    def board(self, publish):
        rows = self.discover()

        def snapshot():
            return [
                {
                    **r,
                    **(
                        self.outputs[tid][2]
                        if tid in self.outputs and self.outputs[tid][0] == r["updated"]
                        else {}
                    ),
                }
                for tid, r in rows.items()
            ]

        publish(snapshot())

        def enrich(row):
            if row["pending"]:
                try:
                    row["questions"] = pending_questions(row["id"])
                except Exception:
                    row["questions"] = []
            if row["role"] == "cos":
                return {}
            return self.excerpt(row)

        with ThreadPoolExecutor(3) as pool:
            plans = pool.submit(project_plans, rows)
            checkpoints = pool.submit(self.checkpoints, rows)
            targets = [
                r
                for r in rows.values()
                if r["role"] == "lead" or r["active"] or r["pending"]
            ]
            results = list(pool.map(enrich, targets))
            for tid, value in checkpoints.result().items():
                rows[tid]["checkpoint"] = value
            for tid, plan in plans.result().items():
                rows[tid]["plan"] = plan
            for r, detail in zip(targets, results):
                if detail.get("stale"):
                    self.outputs.pop(r["id"], None)
                    r["stale"] = True
        return snapshot()

    def get(self, tid):
        row = self.threads.get(tid)
        require(row and row["role"] in ("lead", "cos", "thread"))
        return row

    def pickers(self, row, pid):
        env = row["env"]
        now = time.monotonic()
        if env not in self.providers or now - self.providers[env][0] > 300:
            visible = [
                p
                for p in read("provider", "list", "--environment", env)
                if p.get("available")
            ]
            self.providers[env] = (now, visible)
        providers = self.providers[env][1]
        p = next(v for v in providers if v["id"] == pid)
        key = (env, pid)
        if key not in self.models or now - self.models[key][0] > 300:
            self.models[key] = (now, catalog(p, env))
        return {
            "providers": [{"id": v["id"], "name": v["displayName"]} for v in providers],
            "models": self.models[key][1],
            "provider": pid,
        }

    def settings(self, row):
        data = read("thread", "show", row["id"])
        opts = data["executionOptions"] or {}
        require(data["thread"]["providerId"] == row["provider"])
        return {
            **self.pickers(row, row["provider"]),
            "current": {
                "model": opts.get("model"),
                "effort": opts.get("reasoningLevel"),
                "tier": opts.get("serviceTier") or "default",
            },
        }

    def send(self, packet):
        from delivery import deliver

        tid = packet["id"]
        nonce = packet["nonce"]
        require(isinstance(nonce, str) and re.fullmatch("[a-f0-9-]{32,40}", nonce))
        with self.lock:
            require(tid not in self.busy and nonce not in self.seen)
            self.busy.add(tid)
            self.seen.add(nonce)
        try:
            return deliver(self, packet)
        finally:
            with self.lock:
                self.busy.discard(tid)
