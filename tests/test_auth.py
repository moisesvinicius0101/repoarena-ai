import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from firebase_admin import auth

from app import config, main
from app.rate_limit import HourlyLimit

BODIES = {
    "/audit": {"repo_url": "https://github.com/octocat/example"},
    "/feedback": {"audit_id": "aud_01", "finding_id": "f1", "agent": "security", "vote": 1},
}
# Stop after the authorization and limit checks, without contacting GitHub or the AI provider.
REACHED_HANDLER = {"/audit": 404, "/feedback": 200}


class IdentityTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(config, "AUTH_ENABLED", True))
        self.enterContext(patch.object(config, "FIREBASE_PROJECT_ID", "demo-test"))
        self.app = self.enterContext(patch("app.auth.firebase_admin.get_app"))
        self.verify = self.enterContext(patch("app.auth.auth.verify_id_token", return_value={"uid": "alice"}))
        self.fetch = self.enterContext(
            patch.object(main, "fetch_repository_files", side_effect=HTTPException(404, "fixture"))
        )
        self.record = self.enterContext(patch.object(main, "record_feedback", return_value="reward"))
        self.enterContext(patch.object(main, "_audit_limit", HourlyLimit("Audit", 2, 1)))
        self.enterContext(patch.object(main, "_feedback_limit", HourlyLimit("Feedback", 2, 1)))
        self.first = self.enterContext(TestClient(main.app, client=("192.0.2.1", 12000)))
        self.second = self.enterContext(TestClient(main.app, client=("192.0.2.2", 12000)))

    def post(self, path, header="Bearer test-token", client=None):
        return (client or self.first).post(
            path, json=BODIES[path], headers={"Authorization": header} if header else {}
        )

    def test_demo_skips_firebase_but_keeps_ip_limits(self):
        with patch.object(config, "AUTH_ENABLED", False):
            for path in BODIES:
                self.assertEqual(self.post(path, "").status_code, REACHED_HANDLER[path])
                self.assertEqual(self.post(path).status_code, REACHED_HANDLER[path])
                self.assertEqual(self.post(path, "").status_code, 429)
        self.app.assert_not_called()
        self.verify.assert_not_called()

    def test_bearer_is_required_before_handlers(self):
        for path in BODIES:
            for header in ("", "Basic nope", "Bearer "):
                result = self.post(path, header)
                self.assertEqual(result.status_code, 401)
                self.assertEqual(result.headers["www-authenticate"], "Bearer")
        self.verify.assert_not_called()
        self.fetch.assert_not_called()
        self.record.assert_not_called()

    def test_invalid_expired_or_incomplete_identity(self):
        for path in BODIES:
            for error in (auth.InvalidIdTokenError("private"), auth.ExpiredIdTokenError("private", None), ValueError("private")):
                self.verify.side_effect = error
                result = self.post(path)
                self.assertEqual(result.status_code, 401)
                self.assertNotIn("private", result.text)
            self.verify.side_effect = None
            for claims in ({}, {"uid": ""}, {"uid": 1}):
                self.verify.return_value = claims
                self.assertEqual(self.post(path).status_code, 401)
        self.fetch.assert_not_called()
        self.record.assert_not_called()

    def test_unavailable_verifier_fails_closed(self):
        for path in BODIES:
            with patch.object(config, "FIREBASE_PROJECT_ID", ""):
                self.assertEqual(self.post(path).status_code, 503)
            self.verify.side_effect = auth.CertificateFetchError("private", OSError())
            result = self.post(path)
            self.assertEqual(result.status_code, 503)
            self.assertNotIn("private", result.text)
        self.fetch.assert_not_called()
        self.record.assert_not_called()

    def test_verify_uses_the_configured_project(self):
        self.app.side_effect = ValueError("uninitialized")
        with patch("app.auth.firebase_admin.initialize_app") as initialize:
            self.assertEqual(self.post("/feedback").status_code, 200)
            initialize.assert_called_once_with(options={"projectId": "demo-test"}, name="repoarena")
            self.verify.assert_called_once_with("test-token", app=initialize.return_value)

    def test_uid_and_ip_budgets_are_independent_for_both_routes(self):
        for path in BODIES:
            self.verify.return_value = {"uid": "alice"}
            self.assertEqual(self.post(path).status_code, REACHED_HANDLER[path])
            self.assertEqual(self.post(path, "Bearer refreshed", self.second).status_code, 429)
            self.verify.return_value = {"uid": "bob"}
            self.assertEqual(self.post(path).status_code, REACHED_HANDLER[path])
            self.verify.return_value = {"uid": "carol"}
            self.assertEqual(self.post(path).status_code, 429)
            self.assertEqual(self.post(path, client=self.second).status_code, REACHED_HANDLER[path])

    def test_window_expires(self):
        with patch("app.rate_limit.time") as clock:
            clock.monotonic.return_value = 1
            self.assertEqual(self.post("/feedback").status_code, 200)
            clock.monotonic.return_value = 3600
            self.assertEqual(self.post("/feedback").status_code, 429)
            clock.monotonic.return_value = 3601
            self.assertEqual(self.post("/feedback").status_code, 200)

    def test_health_docs_and_cors_preflight_stay_public(self):
        self.assertEqual(self.first.get("/").status_code, 200)
        self.assertEqual(self.first.get("/docs").status_code, 200)
        response = self.first.options("/audit", headers={
            "Origin": config.CORS_ALLOWED_ORIGINS[0],
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        })
        self.assertEqual(response.status_code, 200)
        self.verify.assert_not_called()
