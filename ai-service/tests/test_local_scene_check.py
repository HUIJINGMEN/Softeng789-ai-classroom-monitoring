import io
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

import httpx

from app.vision_ai.private_api.scene.ollama import SceneUnavailable
from scripts import check_local_scene


class LocalSceneCheckTest(unittest.TestCase):
    def run_check(self, args, responses):
        elapsed = 0.0

        def sleep(seconds):
            nonlocal elapsed
            elapsed += seconds

        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(check_local_scene.time, "monotonic", side_effect=lambda: elapsed), \
                patch.object(check_local_scene.time, "sleep", side_effect=sleep), \
                patch.object(check_local_scene, "check_model", side_effect=responses) as check, \
                redirect_stdout(stdout), redirect_stderr(stderr):
            status = check_local_scene.main(args)
        return status, check.call_count, elapsed, stdout.getvalue(), stderr.getvalue()

    def test_retries_connection_and_model_catalog_without_false_error(self):
        status, attempts, elapsed, stdout, stderr = self.run_check(
            ["--wait", "30"], [httpx.ConnectError("not listening"), SceneUnavailable("catalog not ready"), None]
        )
        self.assertEqual((status, attempts, elapsed), (0, 3, 2))
        self.assertIn("Visual Ollama: ready", stdout)
        self.assertEqual(stderr, "")

    def test_reports_failure_once_after_the_deadline(self):
        status, attempts, elapsed, stdout, stderr = self.run_check(
            ["--wait", "3"], [SceneUnavailable("missing model")] * 3
        )
        self.assertEqual((status, attempts, elapsed), (1, 3, 3))
        self.assertEqual(stdout, "")
        self.assertEqual(stderr.count("Visual Ollama is not ready"), 1)

    def test_plain_check_still_tries_only_once(self):
        status, attempts, elapsed, _, _ = self.run_check([], [SceneUnavailable("missing model")])
        self.assertEqual((status, attempts, elapsed), (1, 1, 0))
