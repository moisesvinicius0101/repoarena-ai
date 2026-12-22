

from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class AuditRequest(BaseModel):
    repo_url: str = Field(..., examples=["https://github.com"])


class SecurityFinding(BaseModel):
    finding_id: str
    severity: Literal["low", "medium", "high", "critical"]
    title: str
    file: str
    line: Optional[int] = None
    attack_scenario: str
    patch: str


class SecurityReport(BaseModel):
    summary: str
    findings: List[SecurityFinding]


class ArchitectureFinding(BaseModel):
    finding_id: str
    severity: Literal["low", "medium", "high"]
    title: str
    file: str
    recommendation: str


class ArchitectureReport(BaseModel):
    summary: str
    findings: List[ArchitectureFinding]


class RecruiterReport(BaseModel):
    portfolio_readiness_score: int = Field(..., ge=0, le=100)
    candidate_level: str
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
    audit_id: str
    finding_id: str
    agent: Literal["security", "architect", "recruiter"]
    vote: Literal[-1, 1]
    comment: Optional[str] = None


class FeedbackResponse(BaseModel):
    status: str
    finding_id: str
    signal: Literal["reward", "penalty"]
