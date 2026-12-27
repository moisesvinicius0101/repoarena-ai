import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

import app.agents as agents
import app.memory as memory
import app.github_client as github_client
from app.main import app
from app.github_client import parse_github_url
from app.github_client import RepositoryEvidence
from app.prompts import ARCHITECT_SYSTEM_PROMPT
from app.schemas import (
    ArchitectureReport,
    AuditRequest,
    FeedbackRequest,
    RecruiterReport,
    SecurityReport,
)


SECURITY_REPORT = {
    "summary": "Evidence-based security overview",
    "findings": [
        {
            "finding_id": "sec_001",
            "severity": "high",
            "confidence": "high",
            "title": "Unsafe input",
            "file": "app/main.py",
            "line": 1,
            "cwe": "CWE-20",
            "evidence": "User input is used without validation.",
            "attack_scenario": "An attacker supplies malformed input.",
            "patch": "Validate input at the boundary.",
        }
    ],
}

ARCHITECTURE_REPORT = {
    "summary": "Evidence-based architecture overview",
    "findings": [
        {
            "finding_id": "arc_001",
            "severity": "medium",
            "confidence": "medium",
            "finding_type": "actual_problem",
            "title": "Coupling",
            "file": "app/main.py",
            "evidence": "The route directly calls infrastructure code.",
            "recommendation": "Separate orchestration from infrastructure.",
        }
    ],
}

RECRUITER_REPORT = {
    "portfolio_readiness_score": 70,
    "project_maturity": "Developing",
    "score_explanation": "The weighted rubric indicates development-stage readiness.",
    "rubric": [
        {"criterion": "architecture_organization", "weight_percent": 25, "score": 70, "rationale": "Evidence"},
        {"criterion": "maintainability", "weight_percent": 20, "score": 70, "rationale": "Evidence"},
        {"criterion": "security_practices", "weight_percent": 20, "score": 70, "rationale": "Evidence"},
        {"criterion": "testing_reliability", "weight_percent": 20, "score": 70, "rationale": "Evidence"},
        {"criterion": "documentation", "weight_percent": 15, "score": 70, "rationale": "Evidence"},
    ],
    "strengths": ["FastAPI modularity"],
    "next_steps": ["Add integration tests"],
    "limitations": ["No deployment evidence supplied"],
}


class ApiTests(unittest.TestCase):
    def test_health_endpoint(self):
        with TestClient(app) as client:
            response = client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "online")

    def test_openapi_exposes_audit_and_feedback(self):
        with TestClient(app) as client:
            response = client.get("/openapi.json")
        self.assertEqual(response.status_code, 200)
        paths = response.json()["paths"]
        self.assertIn("/audit", paths)
        self.assertIn("/feedback", paths)

    def test_unknown_feedback_audit_is_controlled(self):
        with TestClient(app) as client:
            response = client.post(
                "/feedback",
                json={
                    "audit_id": "aud_missing",
                    "finding_id": "sec_001",
                    "agent": "security",
                    "vote": 1,
                },
            )
        self.assertEqual(response.status_code, 404)


class GitHubUrlTests(unittest.TestCase):
    def test_accepts_repository_url(self):
        owner, repo = parse_github_url("https://github.com/octocat/Hello-World.git")
        self.assertEqual(owner, "octocat")
        self.assertEqual(repo, "Hello-World")

    def test_rejects_non_github_host(self):
        with self.assertRaises(HTTPException):
            parse_github_url("https://github.com.evil.example/octocat/Hello-World")

    def test_rejects_query(self):
        with self.assertRaises(HTTPException):
            parse_github_url("https://github.com/octocat/Hello-World?tab=readme")


class FakeHttpResponse:
    def __init__(self, status_code, payload=None, text=""):
        self.status_code = status_code
        self._payload = payload
        self.text = text

    def json(self):
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


class FakeAsyncGitHubClient:
    response = None

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    def build_request(self, method, url, **kwargs):
        return github_client.httpx.Request(method, url, params=kwargs.get("params"))

    async def send(self, request, **kwargs):
        response = FakeAsyncGitHubClient.response
        payload = response._payload
        if isinstance(payload, Exception):
            return github_client.httpx.Response(response.status_code, content=b"invalid json", request=request)
        if payload is not None:
            return github_client.httpx.Response(response.status_code, json=payload, request=request)
        return github_client.httpx.Response(response.status_code, text=response.text, request=request)


class GitHubApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_repository_not_found_is_controlled(self):
        FakeAsyncGitHubClient.response = FakeHttpResponse(404)
        with patch.object(github_client.httpx, "AsyncClient", FakeAsyncGitHubClient):
            with self.assertRaises(HTTPException) as ctx:
                await github_client.fetch_repository_files("https://github.com/owner/missing")
        self.assertEqual(ctx.exception.status_code, 404)

    async def test_invalid_json_is_controlled(self):
        FakeAsyncGitHubClient.response = FakeHttpResponse(200, ValueError("bad json"))
        with patch.object(github_client.httpx, "AsyncClient", FakeAsyncGitHubClient):
            with self.assertRaises(HTTPException) as ctx:
                await github_client.fetch_repository_files("https://github.com/octocat/Hello-World")
        self.assertEqual(ctx.exception.status_code, 502)


class SchemaTests(unittest.TestCase):
    def test_accepts_repository_request(self):
        request = AuditRequest(repo_url="https://github.com/octocat/Hello-World")
        self.assertEqual(request.repo_url.host, "github.com")

    def test_rejects_invalid_repository_request(self):
        with self.assertRaises(ValidationError):
            AuditRequest(repo_url="https://example.com/octocat/Hello-World")

    def test_feedback_vote_is_bounded(self):
        with self.assertRaises(ValidationError):
            FeedbackRequest(audit_id="aud_test", finding_id="sec_001", agent="security", vote=0)

    def test_valid_agent_reports(self):
        SecurityReport(**SECURITY_REPORT)
        ArchitectureReport(**ARCHITECTURE_REPORT)
        RecruiterReport(**RECRUITER_REPORT)

    def test_invalid_severity(self):
        report = json.loads(json.dumps(SECURITY_REPORT))
        report["findings"][0]["severity"] = "severe"
        with self.assertRaises(ValidationError):
            SecurityReport(**report)

    def test_invalid_confidence(self):
        report = json.loads(json.dumps(ARCHITECTURE_REPORT))
        report["findings"][0]["confidence"] = "certain"
        with self.assertRaises(ValidationError):
            ArchitectureReport(**report)

    def test_score_out_of_range(self):
        report = json.loads(json.dumps(RECRUITER_REPORT))
        report["portfolio_readiness_score"] = 101
        with self.assertRaises(ValidationError):
            RecruiterReport(**report)

    def test_empty_findings_are_valid(self):
        SecurityReport(summary="No evidence", findings=[])
        ArchitectureReport(summary="No evidence", findings=[])

    def test_missing_required_field(self):
        report = json.loads(json.dumps(SECURITY_REPORT))
        del report["findings"][0]["evidence"]
        with self.assertRaises(ValidationError):
            SecurityReport(**report)

    def test_recruiter_project_maturity_and_weight_validation(self):
        report = json.loads(json.dumps(RECRUITER_REPORT))
        report["project_maturity"] = "Senior"
        with self.assertRaises(ValidationError):
            RecruiterReport(**report)

    def test_evidence_classification_is_validated(self):
        report = json.loads(json.dumps(SECURITY_REPORT))
        report["findings"][0]["evidence_classification"] = "documented"
        SecurityReport(**report)
        report["findings"][0]["evidence_classification"] = "invented"
        with self.assertRaises(ValidationError):
            SecurityReport(**report)


class EvidenceCoverageTests(unittest.TestCase):
    def test_partial_repository_coverage_is_explicit(self):
        coverage = RepositoryEvidence(
            repository="owner/repo",
            files_analyzed=["README.md"],
            code_context="README",
            files_discovered=["README.md", "tests/test_app.py"],
            files_excluded=["image.png"],
            files_truncated=["large.py"],
            files_not_available=["private.py"],
        )
        self.assertEqual(coverage.files_analyzed, ["README.md"])
        self.assertIn("tests/test_app.py", coverage.files_discovered)

    def test_architect_prompt_requires_cross_file_evidence_checks(self):
        self.assertIn("threadpool-compatible", ARCHITECT_SYSTEM_PROMPT)
        self.assertIn("rate-limit", ARCHITECT_SYSTEM_PROMPT)
        self.assertIn("logging", ARCHITECT_SYSTEM_PROMPT)
        self.assertIn("partial", ARCHITECT_SYSTEM_PROMPT.lower())
        report = json.loads(json.dumps(RECRUITER_REPORT))
        report["rubric"][0]["weight_percent"] = 26
        with self.assertRaises(ValidationError):
            RecruiterReport(**report)


class FakeClient:
    def __init__(self, content):
        self.content = content

    def generate(self, system_prompt, user_prompt, max_output_tokens):
        from app.llm_provider import ProviderResult
        return ProviderResult(content=self.content)


class FailingClient:
    def generate(self, system_prompt, user_prompt, max_output_tokens):
        raise RuntimeError("provider failure")


class AgentTests(unittest.TestCase):
    def test_malformed_json_is_rejected(self):
        with patch.object(agents, "GROQ_API_KEY", "test-key"):
            with self.assertRaises(HTTPException) as ctx:
                agents._call_llm_sync("system", "user", FakeClient("not json"))
        self.assertEqual(ctx.exception.status_code, 502)

    def test_valid_json_is_parsed(self):
        with patch.object(agents, "GROQ_API_KEY", "test-key"):
            parsed = agents._call_llm_sync("system", "user", FakeClient(json.dumps(SECURITY_REPORT)))
        self.assertEqual(parsed["summary"], SECURITY_REPORT["summary"])

    def test_provider_failure_is_controlled(self):
        with patch.object(agents, "GROQ_API_KEY", "test-key"):
            with self.assertRaises(HTTPException) as ctx:
                agents._call_llm_sync("system", "user", FailingClient())
        self.assertEqual(ctx.exception.status_code, 502)


class AgentFallbackTests(unittest.TestCase):
    def test_invalid_schema_falls_back_to_next_model(self):
        from types import SimpleNamespace

        from app.llm_provider import GroqProvider

        answers = {"first": '{"summary": "no findings key"}', "second": json.dumps(SECURITY_REPORT)}

        def create(**kwargs):
            message = SimpleNamespace(content=answers[kwargs["model"]])
            return SimpleNamespace(choices=[SimpleNamespace(message=message)])

        provider = GroqProvider(
            api_key="test",
            base_url="https://api.groq.com/openai/v1",
            model="first",
            fallback_models=["second"],
            timeout_seconds=5,
            min_interval_seconds=0,
        )
        provider._client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
        with patch.object(agents, "GROQ_API_KEY", "test-key"):
            parsed = agents._call_llm_sync(agents.SECURITY_SYSTEM_PROMPT, "user", provider)
        self.assertEqual(parsed["summary"], SECURITY_REPORT["summary"])


class AsyncAgentTests(unittest.IsolatedAsyncioTestCase):
    async def test_shared_llm_semaphore_limits_concurrent_calls(self):
        import threading
        import time
        from app.llm_provider import ProviderResult

        active = 0
        maximum = 0
        lock = threading.Lock()

        class ConcurrentProvider:
            def generate(self, system_prompt, user_prompt, max_output_tokens):
                nonlocal active, maximum
                with lock:
                    active += 1
                    maximum = max(maximum, active)
                time.sleep(0.05)
                with lock:
                    active -= 1
                return ProviderResult(content="{}")

        provider = ConcurrentProvider()
        with patch.object(agents, "GROQ_API_KEY", "test-key"):
            await asyncio.gather(
                *(agents._run_agent("system", "user", provider, 100) for _ in range(5))
            )
        self.assertLessEqual(maximum, agents.LLM_MAX_CONCURRENT_REQUESTS)
        self.assertGreater(maximum, 1)

    async def test_context_over_limit_is_not_silently_truncated(self):
        with patch.object(agents, "LLM_MAX_INPUT_TOKENS_ESTIMATE", 1):
            with self.assertRaises(HTTPException) as ctx:
                await agents.run_multi_agent_audit("repository evidence that exceeds limit")
        self.assertEqual(ctx.exception.status_code, 413)

    async def test_complete_multi_agent_workflow(self):
        async def fake_run(prompt, content, llm_client=None, max_output_tokens=2500):
            if "ethical red-team" in prompt.lower():
                return SECURITY_REPORT
            if "senior software architect" in prompt.lower():
                return ARCHITECTURE_REPORT
            return RECRUITER_REPORT

        with patch.object(agents, "_run_agent", side_effect=fake_run):
            security, architecture, recruiter = await agents.run_multi_agent_audit("repository evidence")
        self.assertIsInstance(security, SecurityReport)
        self.assertIsInstance(architecture, ArchitectureReport)
        self.assertIsInstance(recruiter, RecruiterReport)

    async def test_recruiter_score_is_calculated_by_backend(self):
        proposed = json.loads(json.dumps(RECRUITER_REPORT))
        proposed["portfolio_readiness_score"] = 99

        async def fake_run(prompt, content, llm_client=None, max_output_tokens=2500):
            if "ethical red-team" in prompt.lower():
                return SECURITY_REPORT
            if "senior software architect" in prompt.lower():
                return ARCHITECTURE_REPORT
            return proposed

        coverage = RepositoryEvidence(
            repository="owner/repo",
            files_analyzed=["README.md"],
            code_context="README",
            files_discovered=["README.md", "tests/test_app.py"],
        )
        with patch.object(agents, "_run_agent", side_effect=fake_run):
            _, _, recruiter = await agents.run_multi_agent_audit("repository evidence", coverage=coverage)
        self.assertEqual(recruiter.portfolio_readiness_score, 70)


class MemoryTests(unittest.TestCase):
    def test_audit_and_feedback_persistence(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
            database = Path(directory) / "feedback.db"
            with patch.object(memory, "MEMORY_FILE", database):
                memory._initialize()
                security = SecurityReport(**SECURITY_REPORT)
                architecture = ArchitectureReport(**ARCHITECTURE_REPORT)
                recruiter = RecruiterReport(**RECRUITER_REPORT)
                memory.register_audit("aud_test", "owner/repo", security, architecture, recruiter)
                payload = FeedbackRequest(
                    audit_id="aud_test",
                    finding_id="sec_001",
                    agent="security",
                    vote=1,
                    comment="Useful",
                )
                self.assertEqual(memory.record_feedback(payload), "reward")

                import sqlite3
                connection = sqlite3.connect(database)
                rows = connection.execute("select audit_id, finding_id, agent, vote from feedback").fetchall()
                connection.close()
                self.assertEqual(rows, [("aud_test", "sec_001", "security", 1)])


if __name__ == "__main__":
    unittest.main()
