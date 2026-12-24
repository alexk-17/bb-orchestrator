import json
import unittest
from unittest.mock import patch

from bb import Workspace, board_rows, parse_log, redact, catalog, usage
from signals import signals, progress
import main

STATUS = "cos cos idle thr_example parent=none\nlead:test lead active thr_project parent=thr_example"
ROW = dict(id="thr_project", providerId="test", environmentId="env_test")
PACKET = dict(
    kind="send",
    id=ROW["id"],
    nonce="a" * 32,
    provider="test",
    model="model-a",
    effort="high",
    tier="fast",
    text="First line\nSecond line ' \" --mode steer",
)


class Reading(unittest.TestCase):
    def test_parses_only_supported_rows(self):
        data = board_rows(
            STATUS
            + "\nlead:old lead archived thr_old parent=none\nlead:x lead active bad-id parent=none"
        )
        self.assertEqual(set(data), {"thr_example", "thr_project"})
        self.assertEqual(data["thr_project"]["address"], "lead:test")
        with self.assertRaises(ValueError):
            board_rows("unrelated output")

    def test_conversation_boundaries(self):
        log = "── User ────\nQuestion\n── Thought ────\nPrivate\n── Ran tool ────\nIgnored\n── Assistant ────\nAnswer\n(Showing the newest 1 user-message turns; older history omitted)"
        self.assertEqual(
            parse_log(log),
            [dict(role="user", text="Question"), dict(role="assistant", text="Answer")],
        )

    def test_display_filter(self):
        for phrase in (
            "password: hidden",
            "token=hidden",
            "https://example.org/?token=hidden",
        ):
            self.assertNotIn("hidden", redact(phrase))

    def test_counts(self):
        for msg in [
            "Run processed 640 of 1,000 cases.",
            "640/1000 cases completed",
            "Run at 64% completion",
            "Benchmark 64% complete",
            "Run progress 64%",
        ]:
            with self.subTest(msg=msg):
                self.assertEqual(progress(msg)["percent"], 64)
        for msg in [
            "Run 64% accuracy",
            "Run 100% faster",
            "Benchmark target 64%",
            "Run completed 15/15 checks",
            "Run 110%",
            "Run processed 30/20 cases",
            "Run progress 1/0 cases",
            "Run 64% remaining",
            "Run completed 3/3 approvals",
            "A PR was approved",
        ]:
            with self.subTest(msg=msg):
                self.assertIsNone(progress(msg))

    def test_completed_review_is_not_a_next_step(self):
        self.assertNotIn("next", signals("Reviewed 30 cases, then another 20."))
        self.assertIn("next", signals("Next step: review the results."))

    def test_observations(self):
        self.assertEqual(
            set(signals("Build ready. Blocked on the database. I’ll retry.")),
            {"block", "result", "next"},
        )
        for text in [
            "No blockers.",
            "Blocked on CI. Unblocked.",
            "This might be a blocker.",
            "Not blocked.",
        ]:
            self.assertNotIn("block", signals(text))

    @patch("bb.read")
    def test_provider_limits_exclude_identity(self, read):
        read.return_value = {
            "test": {
                "accountEmail": "private",
                "status": "ok",
                "windows": [dict(usedPercent=70, label="Daily")],
            }
        }
        view = usage("host")
        self.assertNotIn("accountEmail", view["test"])
        self.assertEqual(view["test"]["windows"][0]["usedPercent"], 70)

    @patch("bb.read")
    def test_fast_mode_respects_model_restrictions(self, read):
        provider = dict(
            id="test",
            capabilities=dict(supportsServiceTier=True),
            serviceTiers=[dict(id="default"), dict(id="fast")],
        )
        read.return_value = [dict(id="a"), dict(id="b", supportedServiceTiers=[])]
        a, b = catalog(provider, "env_test")
        self.assertIn("fast", a["tiers"])
        self.assertNotIn("fast", b["tiers"])


class Sending(unittest.TestCase):
    def setUp(self):
        self.ws = Workspace()
        self.ws.threads = board_rows(STATUS)
        self.ws.threads[ROW["id"]].update(env="env_test", provider="test")
        self.ws.pickers = lambda row, pid: dict(
            models=[dict(id="model-a", effort=["high"], tiers=["default", "fast"])]
        )
        self.run = patch("delivery.run").start()
        self.read = patch("delivery.read", return_value=dict(thread=ROW)).start()
        self.addCleanup(patch.stopall)
        self.run.side_effect = [
            STATUS,
            json.dumps(dict(threadId=ROW["id"], delivery="queued")),
        ]

    def test_only_explicit_send_and_no_duplicate(self):
        self.assertEqual(self.ws.send(PACKET), dict(state="queued"))
        args, kwargs = self.run.call_args
        self.assertEqual(
            args,
            (
                "thread",
                "tell",
                ROW["id"],
                "--json",
                "--message-file",
                "-",
                "--mode",
                "queue",
                "--model",
                "model-a",
                "--reasoning-level",
                "high",
                "--service-tier",
                "fast",
            ),
        )
        self.assertEqual(kwargs, {"text": PACKET["text"]})
        with self.assertRaises(ValueError):
            self.ws.send(PACKET)
        self.assertEqual(self.run.call_count, 2)

    def test_settings_and_recipient_validation(self):
        self.run.side_effect = None
        self.run.return_value = STATUS
        for i, change in enumerate(
            [
                dict(provider="wrong"),
                dict(effort="unsupported"),
                dict(tier="other"),
                dict(id="thr_unseen"),
                dict(model="fake"),
                dict(text="  "),
            ]
        ):
            with self.subTest(i=i), self.assertRaises(ValueError):
                self.ws.send({**PACKET, **change, "nonce": str(i) * 32})
        self.assertTrue(
            all(
                call.args == ("orchestrator", "status")
                for call in self.run.call_args_list
            )
        )

    def test_replaced_lead(self):
        self.run.side_effect = [STATUS.replace("thr_project", "thr_changed")]
        with self.assertRaises(ValueError):
            self.ws.send(PACKET)
        self.read.assert_not_called()

    def test_stale_environment(self):
        self.read.return_value = {"thread": dict(ROW, environmentId="other")}
        with self.assertRaises(ValueError):
            self.ws.send(PACKET)
        self.assertEqual(self.run.call_count, 1)

    def test_ambiguous_ack(self):
        self.run.side_effect = [STATUS, TimeoutError()]
        self.assertEqual(self.ws.send(PACKET), dict(state="unknown"))
        self.assertEqual(self.run.call_count, 2)

    @patch.dict("os.environ", BB_LIVE_VERIFY="1")
    @patch("main.emit")
    def test_native_read_check_forbids_delivery(self, emit):
        main.handle(self.ws, PACKET)
        self.run.assert_not_called()
        self.assertTrue(emit.call_args.kwargs["error"])


class Worker(unittest.TestCase):
    def test_stdio_and_one_write_for_replayed_packets(self):
        """Exercise the entire worker command path with a temporary CLI stand-in."""
        from tempfile import TemporaryDirectory
        from pathlib import Path
        import os
        import sys

        script = """import json,sys
cmd = sys.argv[1:3]
if cmd == ['orchestrator','status']:
    print(%r)
elif cmd == ['thread','show']:
    print(json.dumps({'thread':%r}))
elif cmd == ['provider','list']:
    print(json.dumps([dict(id='test',displayName='Test',available=True)]))
elif cmd == ['provider','models']:
    print(json.dumps([dict(id='model-a',supportedReasoningEfforts=[{'reasoningEffort':'high'}])]))
elif cmd == ['thread','tell']:
    with open('accepted','a') as f:
        print(json.dumps([sys.argv[1:],sys.stdin.read()]),file=f)
    print(json.dumps(dict(threadId='thr_project',delivery='sent')))
else:
    sys.exit(1)
""" % (STATUS, ROW)
        ws = Workspace()
        ws.threads = board_rows(STATUS)
        ws.threads[ROW["id"]].update(env="env_test", provider="test")
        with TemporaryDirectory() as temp:
            home = Path(temp)
            cli = home / "bb"
            cli.write_text("#!" + sys.executable + "\n" + script)
            cli.chmod(0o700)
            packet = {**PACKET, "tier": "default", "key": 1}
            with (
                patch("bb.CLI", cli),
                patch("bb.HOME", home),
                patch.dict(os.environ, BB_LIVE_VERIFY=""),
                patch("main.emit") as emitted,
            ):
                main.handle(ws, packet)
                self.assertEqual(emitted.call_args.kwargs["data"]["state"], "sent")
                main.handle(ws, packet)
                self.assertTrue(emitted.call_args.kwargs["error"])
            args, body = json.loads((home / "accepted").read_text())
            self.assertEqual(body, PACKET["text"])
            self.assertNotIn(body, args)
            self.assertNotIn("--service-tier", args)


class ProjectOverview(unittest.TestCase):
    def test_decisions_exclude_triage_and_deferrals(self):
        rows = board_rows(
            STATUS
            + "\nNeeds you: 2 card(s), 5 being triaged, 7 deferred; dead letters: 1"
        )
        self.assertEqual(rows["thr_example"]["decisions"], 2)
        self.assertNotIn("decisions", rows["thr_project"])

    @patch("bb.transcript")
    def test_overview_only_keeps_short_distinct_lead_updates(self, history):
        from bb import recent_updates

        response = "The test run is ready to review."
        history.return_value = {
            "messages": [
                {"role": "user", "text": "private draft " * 8},
                {"role": "assistant", "text": "x" * 450},
                {"role": "assistant", "text": response},
                {"role": "assistant", "text": response},
                {"role": "assistant", "text": "Project status updated."},
            ]
        }
        self.assertEqual(recent_updates("thr_project"), [response, "x" * 420 + "…"])
        history.assert_called_once_with("thr_project", 8)

    @patch("bb.read")
    def test_native_questions_keep_protected_fields_private(self, read):
        from bb import pending_questions

        def item(payload, status="pending", tid="thr_project"):
            return dict(threadId=tid, status=status, payload=payload)

        read.return_value = [
            item(
                {
                    "kind": "plugin",
                    "title": "Sign in",
                    "data": {"fields": ["test field"]},
                }
            ),
            item({"kind": "question", "questions": [{"prompt": "Which sample?"}]}),
            item({"kind": "question", "title": "Other thread"}, tid="other"),
            item({"kind": "question", "title": "Old request"}, status="resolved"),
        ]
        self.assertEqual(
            pending_questions("thr_project"),
            ["Private input required · Complete in BB", "Which sample?"],
        )
        read.assert_called_once_with("thread", "interactions", "list", "thr_project")
