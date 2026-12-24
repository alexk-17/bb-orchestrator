import json
import time
import subprocess
import unittest
from unittest.mock import patch

from bb import Workspace, project_plan, project_plans


class Plans(unittest.TestCase):
    def setUp(self):
        self.lead = dict(threadId="thr_1", address="lead:test")
        self.row = dict(
            id="thr_1", address="lead:test", role="lead",
            active=False, pending=False, updated=9000,
        )
        self.rows = {"thr_1": self.row}
        self.status = dict(
            updatedAt=9000,
            by="lead:test",
            steps=[
                dict(title="Setup", state="done"),
                dict(title="Measure", state="current"),
                dict(title="Extra cohort", state="skipped"),
                dict(title="QA", state="next"),
            ],
        )
        self.project = dict(lead=self.lead, status=self.status)

    @patch("bb.run")
    def test_isolate_projects_and_discard_private_fields(self, run):
        self.status["steps"][0].update(title="Token: private", blocker="private")
        self.status.update(waits=["private"], goal="private")
        run.return_value = json.dumps([None, {}, dict(self.project, heldAt=8000)])
        result = project_plans(self.rows)
        self.assertNotIn("private", json.dumps(result))
        self.assertTrue(result["thr_1"]["held"])
        self.assertEqual(result["thr_1"]["steps"][2]["state"], "skipped")
        for change in [
            dict(archivedAt=6000),
            dict(lead=dict(self.lead, threadId="thr_2")),
            dict(lead=dict(self.lead, address="lead:other")),
            dict(status=dict(self.status, by="lead:old")),
            dict(lead=None),
        ]:
            run.return_value = json.dumps([{**self.project, **change}])
            self.assertEqual(project_plans(self.rows), {})

    def test_invalid_steps_never_shrink_the_denominator(self):
        steps = self.status["steps"]
        for invalid in [
            [None], [], steps * 3, [steps[2]], [steps[1], steps[1]],
            steps + [dict(state="partial", title="in progress")],
            steps + [dict(state="done", title="  ")],
        ]:
            self.assertIsNone(project_plan(dict(self.status, steps=invalid)))
        self.assertIsNone(project_plan(dict(self.status, updatedAt=None)))

    def test_counters_require_evidence_from_same_status(self):
        def parse(at, when=9000):
            update = dict(at=at, updateAt=when)
            return project_plan(dict(self.status, update=update)).get("run")

        checkpoint = "Run processed 17/50 cases"
        self.assertEqual(parse(checkpoint)["percent"], 34)
        self.assertIsNone(parse(checkpoint, 5000))
        for text in [
            "QA 4/8", "Run processed 11/10 cases", "Run processed 0/0 cases",
            "Run target 80%", "Run processed 4/5 cases if ready",
        ]:
            self.assertIsNone(parse(text))

    @patch("bb.run")
    def test_rpc_failure_preserves_other_signals(self, run):
        for exc in [RuntimeError(), subprocess.TimeoutExpired("bb", 10)]:
            run.side_effect = exc
            self.assertEqual(project_plans(self.rows), {})
        run.side_effect = None
        for raw in ["", "null", "{}", "[false]"]:
            run.return_value = raw
            self.assertEqual(project_plans(self.rows), {})

    @patch("bb.run")
    def test_refresh_reads_plan_even_with_unchanged_chat(self, run):
        ws = Workspace()
        ws.discover = lambda: {"thr_1": dict(self.row)}
        ws.excerpt = lambda row: {}
        for state in ("current", "done"):
            self.status["steps"][1]["state"] = state
            run.return_value = json.dumps([self.project])
            snapshots = []
            result = ws.board(snapshots.append)
            self.assertNotIn("plan", snapshots[0][0])
            self.assertEqual(result[0]["plan"]["steps"][1]["state"], state)
        self.assertEqual(run.call_count, 2)
        run.assert_called_with(
            "plugin", "rpc", "call", "orchestrator", "projects", "--json", timeout=10
        )

    def test_external_wait_uses_only_public_label(self):
        self.status["waitingOn"] = dict(kind="external", label="Waiting for QA", ref="private")
        self.assertEqual(project_plan(self.status)["wait"], "Waiting for QA")
        self.status["waits"] = [
            dict(kind="thread", label="Routine report"),
            dict(kind="quota", label="Token: hidden"),
            dict(kind="qa", label="Preview needed"),
        ]
        result = project_plan(self.status)
        self.assertEqual(result["wait"], "Token [redacted] · Preview needed")
        self.assertNotIn("private", json.dumps(result))

    def test_checkpoint_is_fresh_scoped_and_requires_exact_counts(self):
        now = int(time.time() * 1000)
        ws = Workspace()
        for n, percent in ((0, 0), (640, 64), (1000, 100)):
            sample = dict(done=n, total=1000, at=now, source="Job checkpoint")
            ws.checkpoint_loader = lambda rows: {"thr_1": sample, "other": sample}
            result = ws.checkpoints(self.rows)
            self.assertEqual(set(result), {"thr_1"})
            self.assertEqual(result["thr_1"]["percent"], percent)
        for bad in (dict(done=True), dict(done=1001), dict(total=0), dict(done=-1),
                    dict(at=now-7200001), dict(at=now+65000)):
            ws.checkpoint_loader = lambda rows: {"thr_1": {**sample, **bad}}
            self.assertEqual(ws.checkpoints(self.rows), {})
        ws.checkpoint_loader = lambda rows: 1 / 0
        self.assertEqual(ws.checkpoints(self.rows), {})

    def test_bad_record_does_not_hide_other_leads(self):
        ws = Workspace()
        good = dict(done=820, total=1000, at=int(time.time() * 1000), source="Counter")
        rows = {**self.rows, "bad": dict(role="lead"), "worker": dict(role="thread")}
        for bad in [None, {}, {**good, "source": ["invalid"]}]:
            ws.checkpoint_loader = lambda _: {"thr_1": good, "bad": bad, "worker": good}
            self.assertEqual(set(ws.checkpoints(rows)), {"thr_1"})

    @patch("bb.project_plans")
    def test_runner_progress_without_a_new_message(self, plans):
        ws = Workspace()
        ws.discover = lambda: {"thr_1": dict(self.row)}
        ws.excerpt = lambda row: {}
        plans.return_value = {"thr_1": project_plan(self.status)}
        samples = iter([640, 820, None])

        def load(rows):
            n = next(samples)
            if n is None:
                return {}
            sample = dict(done=n, total=1000, at=int(time.time() * 1000), source="Counter")
            return {"thr_1": sample}

        ws.checkpoint_loader = load
        for expected in (64, 82, None):
            row = ws.board(lambda snapshot: None)[0]
            self.assertEqual(row.get("checkpoint", {}).get("percent"), expected)
            self.assertEqual(row["updated"], self.row["updated"])
            self.assertEqual(row["plan"], plans.return_value["thr_1"])
