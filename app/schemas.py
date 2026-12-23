from typing import List, Literal, Optional

from pydantic import BaseModel, Field, HttpUrl, field_validator, model_validator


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


EvidenceClassification = Literal["verified", "documented", "unverified", "contradicted"]


class RepositoryCoverage(BaseModel):
    files_discovered: List[str] = Field(default_factory=list)
    files_analyzed: List[str] = Field(default_factory=list)
    files_excluded: List[str] = Field(default_factory=list)
    files_truncated: List[str] = Field(default_factory=list)
    files_not_available: List[str] = Field(default_factory=list)
    files_not_analyzed: List[str] = Field(default_factory=list)


class SecurityFinding(BaseModel):
    finding_id: str = Field(min_length=1, max_length=64)
    severity: Literal["low", "medium", "high", "critical"]
    confidence: Literal["low", "medium", "high"]
    title: str = Field(min_length=1, max_length=200)
    file: str = Field(min_length=1, max_length=500)
    line: Optional[int] = Field(default=None, ge=1)
    cwe: Optional[str] = Field(default=None, max_length=32)
    evidence_classification: EvidenceClassification = "verified"
    evidence: str = Field(min_length=1, max_length=3000)
    attack_scenario: str = Field(min_length=1, max_length=3000)
    patch: str = Field(min_length=1, max_length=5000)


class SecurityReport(BaseModel):
    summary: str = Field(min_length=1, max_length=2000)
    findings: List[SecurityFinding]


class ArchitectureFinding(BaseModel):
    finding_id: str = Field(min_length=1, max_length=64)
    severity: Literal["low", "medium", "high"]
    confidence: Literal["low", "medium", "high"]
    finding_type: Literal["actual_problem", "improvement_opportunity"]
    title: str = Field(min_length=1, max_length=200)
    file: str = Field(min_length=1, max_length=500)
    evidence_classification: EvidenceClassification = "verified"
    evidence: str = Field(min_length=1, max_length=3000)
    recommendation: str = Field(min_length=1, max_length=3000)


class ArchitectureReport(BaseModel):
    summary: str = Field(min_length=1, max_length=2000)
    findings: List[ArchitectureFinding]


class RubricCriterion(BaseModel):
    criterion: Literal[
        "architecture_organization",
        "maintainability",
        "security_practices",
        "testing_reliability",
        "documentation",
    ]
    weight_percent: int = Field(ge=0, le=100)
    score: int = Field(ge=0, le=100)
    evidence_classification: EvidenceClassification = "unverified"
    rationale: str = Field(min_length=1, max_length=2000)


class RecruiterReport(BaseModel):
    portfolio_readiness_score: int = Field(ge=0, le=100)
    project_maturity: Literal["Prototype", "Developing", "Production-oriented"]
    score_explanation: str = Field(min_length=1, max_length=3000)
    rubric: List[RubricCriterion]
    strengths: List[str]
    next_steps: List[str]
    limitations: List[str]

    @model_validator(mode="after")
    def validate_rubric(self):
        required = {
            "architecture_organization",
            "maintainability",
            "security_practices",
            "testing_reliability",
            "documentation",
        }
        criteria = {item.criterion for item in self.rubric}
        if criteria != required or len(self.rubric) != 5:
            raise ValueError("rubric must contain each of the five scoring criteria exactly once")
        if sum(item.weight_percent for item in self.rubric) != 100:
            raise ValueError("rubric weights must total 100 percent")
        return self


class AuditResponse(BaseModel):
    audit_id: str
    repository: str
    files_analyzed: List[str]
    security: SecurityReport
    architecture: ArchitectureReport
    recruiter: RecruiterReport
    coverage: RepositoryCoverage = Field(default_factory=RepositoryCoverage)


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
