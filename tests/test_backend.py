import unittest

from fastapi import HTTPException
from pydantic import ValidationError

from app.github_client import parse_github_url
from app.schemas import AuditRequest, FeedbackRequest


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


class SchemaTests(unittest.TestCase):
    def test_accepts_repository_request(self):
        request = AuditRequest(repo_url="https://github.com/octocat/Hello-World")
        self.assertEqual(request.repo_url.host, "github.com")

    def test_rejects_invalid_repository_request(self):
        with self.assertRaises(ValidationError):
            AuditRequest(repo_url="https://example.com/octocat/Hello-World")

    def test_feedback_vote_is_bounded(self):
        with self.assertRaises(ValidationError):
            FeedbackRequest(
                audit_id="aud_test",
                finding_id="sec_001",
                agent="security",
                vote=0,
            )


if __name__ == "__main__":
    unittest.main()
