
import uuid
import asyncio

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from app.agents import run_multi_agent_audit
from app.auth import current_uid
from app.config import (
    CORS_ALLOWED_ORIGINS,
    MAX_AUDITS_PER_IP_PER_HOUR,
    MAX_AUDITS_PER_USER_PER_HOUR,
    MAX_FEEDBACK_PER_USER_PER_HOUR,
)
from app.rate_limit import HourlyLimit
from app.github_client import fetch_repository_files
from app.memory import record_feedback, register_audit
from app.schemas import (
    AuditRequest,
    AuditResponse,
    FeedbackRequest,
    FeedbackResponse,
    RepositoryCoverage,
)

app = FastAPI(
    title="RepoArena AI",
    description="Multi-Agent GitHub Repository Auditor, Ethical Red-Team Simulator & Portfolio Benchmarker",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


_audit_semaphore = asyncio.Semaphore(3)
_audit_limit = HourlyLimit("Audit", MAX_AUDITS_PER_IP_PER_HOUR, MAX_AUDITS_PER_USER_PER_HOUR)
_feedback_limit = HourlyLimit("Feedback", 30, MAX_FEEDBACK_PER_USER_PER_HOUR)


@app.get("/")
def health_check():
    return {"status": "online", "service": "RepoArena AI"}


@app.post("/audit", response_model=AuditResponse)
async def audit_repository(payload: AuditRequest, request: Request, uid: str | None = Depends(current_uid)):
    _audit_limit.check(request, uid)
    audit_id = f"aud_{uuid.uuid4().hex[:12]}"
    async with _audit_semaphore:
        evidence = await fetch_repository_files(str(payload.repo_url))
        security, architecture, recruiter = await run_multi_agent_audit(
            evidence.code_context,
            coverage=evidence,
        )
    coverage = RepositoryCoverage(
        files_discovered=evidence.files_discovered,
        files_analyzed=evidence.files_analyzed,
        files_excluded=evidence.files_excluded,
        files_truncated=evidence.files_truncated,
        files_not_available=evidence.files_not_available,
    )
    register_audit(audit_id, evidence.repository, security, architecture, recruiter)
    return AuditResponse(
        audit_id=audit_id,
        repository=evidence.repository,
        files_analyzed=evidence.files_analyzed,
        security=security,
        architecture=architecture,
        recruiter=recruiter,
        coverage=coverage,
    )


@app.post("/feedback", response_model=FeedbackResponse)
def submit_feedback(payload: FeedbackRequest, request: Request, uid: str | None = Depends(current_uid)):
    _feedback_limit.check(request, uid)
    signal = record_feedback(payload)
    return FeedbackResponse(
        status="recorded",
        finding_id=payload.finding_id,
        signal=signal,
    )
