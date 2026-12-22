from typing import List, Literal, Optional

from pydantic import BaseModel, Field, HttpUrl, field_validator


class AuditRequest(BaseModel):
    repo_url: HttpUrl

    @field_validator("repo_url")
    @classmethod
    def validate_github_repository_url(cls, value: HttpUrl) -> HttpUrl:
        if value.scheme not in ("http", "https") or value.host not in ("github.com", "www.github.com"):
            raise ValueError("repo_url must point to github.com")
        if value.query or value.fragment:
            raise ValueError("repo_url must not contain a query or fragment")
        if value.username or value.password:
            raise ValueError("repo_url must not contain credentials")
        parts = [part for part in value.path.split("/") if part]
        if len(parts) != 2:
            raise ValueError("repo_url must have the owner/repository format")
        return value


class SecurityFinding(BaseModel):
    finding_id: str = Field(min_length=1, max_length=64)
    severity: Literal["low", "medium", "high", "critical"]
    title: str = Field(min_length=1, max_length=200)
    file: str = Field(min_length=1, max_length=500)
    line: Optional[int] = Field(default=None, ge=1)
    attack_scenario: str = Field(min_length=1, max_length=3000)
    patch: str = Field(min_length=1, max_length=5000)


class SecurityReport(BaseModel):
    summary: str = Field(min_length=1, max_length=2000)
    findings: List[SecurityFinding]


class ArchitectureFinding(BaseModel):
    finding_id: str = Field(min_length=1, max_length=64)
    severity: Literal["low", "medium", "high"]
    title: str = Field(min_length=1, max_length=200)
    file: str = Field(min_length=1, max_length=500)
    recommendation: str = Field(min_length=1, max_length=3000)


class ArchitectureReport(BaseModel):
    summary: str = Field(min_length=1, max_length=2000)
    findings: List[ArchitectureFinding]


class RecruiterReport(BaseModel):
    portfolio_readiness_score: int = Field(ge=0, le=100)
    candidate_level: str = Field(min_length=1, max_length=100)
    strengths: List[str]
    next_steps: List[str]


class AuditResponse(BaseModel):
    audit_id: str
    repository: str
    files_analyzed: List[str]
    security: SecurityReport
    architecture: ArchitectureReport
    recruiter: RecruiterReport


class FeedbackRequest(BaseModel):
    audit_id: str = Field(min_length=1, max_length=64)
    finding_id: str = Field(min_length=1, max_length=64)
    agent: Literal["security", "architect", "recruiter"]
    vote: Literal[-1, 1]
    comment: Optional[str] = Field(default=None, max_length=500)


class FeedbackResponse(BaseModel):
    status: str
    finding_id: str
    signal: Literal["reward", "penalty"]
