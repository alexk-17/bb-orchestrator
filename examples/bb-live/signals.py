"""Conservative, display-only signals extracted from the latest lead message."""

import re

# Only explicit job counters. A check ratio or a model score is not a run.
_JOB = re.compile(
    r"\b(?:run|benchmark|batch|evaluation|progress|cases|samples)\b",
    re.I,
)
_EXCLUDE = re.compile(
    r"\b(?:example|expected|target|plan|if|would|estimate|forecast|score|accuracy|recall|remaining|checks?|tokens?|budget|faster|slower|pass rate|failed cases)\b",
    re.I,
)
_COUNT = re.compile(
    r"\b(?:processed|completed|finished|progress)\s*[:=]?\s*(\d{1,8})\s*(?:/|of)\s*(\d{1,8})(?![\d.,%]|\s*(?:tests?|approvals?|PRs?))",
    re.I,
)
_TRAILING = re.compile(
    r"\b(\d{1,8})\s*(?:/|of)\s*(\d{1,8})\s*(?:cases|samples|items|jobs|prompts|runs)\s+(?:processed|completed|finished|done)\b",
    re.I,
)
_RATE = re.compile(
    r"\b(?:run|progress|batch|benchmark)\s*[:=-]?\s*(?:(?:is|at|progress:?)\s+)?(\d{1,3})\s*%",
    re.I,
)


def progress(raw):
    for line in reversed(raw.splitlines()):
        if not _JOB.search(line) or _EXCLUDE.search(line):
            continue
        clean = re.sub(r"(?<=\d)[,.](?=\d{3}\b)", "", line)
        m = _COUNT.search(clean) or _TRAILING.search(clean)
        if m:
            n, total = map(int, m.groups())
            if total and n <= total:
                return dict(
                    percent=n * 100 // total,
                    count=f"{n:,} / {total:,}",
                    source=line[:340],
                )
        elif (m := _RATE.search(clean)) and int(m[1]) <= 100:
            return dict(percent=int(m[1]), count="Reported", source=line[:340])


def signals(message):
    facts = {}
    for raw in re.split(r"(?<=[.!?;])\s+|\n+", message.replace("**", "")):
        text = raw.strip("-*• ")

        def match(pattern):
            return re.search(pattern, text, re.I)

        if not text:
            continue
        if match(
            r"\b(?:unblocked|no (?:more )?blockers?|not (?:currently )?blocked|no longer waiting)\b"
        ):
            facts.pop("block", None)
            if not match(r"\b(?:but|except)\b"):
                facts["result"] = text[:340]
                continue
        if match(
            r"\b(?:blocked on|blocked by|blocked until|blocker|waiting (?:on|for)|awaiting|on hold|needs? (?:your|database access|approval)|is stuck)\b"
        ) and not match(
            r"\b(?:could|might|was blocked|if|no action needed)\b"
        ):
            facts["block"] = text[:340]
        elif match(
            r"\b(?:next(?: step)?\s*[:,]|i['’]ll|we['’]ll|will retry)"
        ):
            facts["next"] = text[:340]
        elif match(
            r"\b(?:processed|completed|finished|ready|confirmed|published|passed|approved|merged|deployed)\b"
        ) and not match(r"\b(?:not|never|if|would|target)\b"):
            facts["result"] = text[:340]
    return facts
