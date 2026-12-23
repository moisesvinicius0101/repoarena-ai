
import uuid
import asyncio
import time
from collections import defaultdict
from threading import Lock

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from app.agents import run_multi_agent_audit
from app.config import CORS_ALLOWED_ORIGINS, MAX_AUDITS_PER_IP_PER_HOUR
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
_rate_lock = Lock()
_audit_requests: dict[str, list[float]] = defaultdict(list)
_feedback_requests: dict[str, list[float]] = defaultdict(list)


def _check_audit_rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    cutoff = now - 3600
    with _rate_lock:
        recent = [timestamp for timestamp in _audit_requests[client_ip] if timestamp > cutoff]
        if len(recent) >= MAX_AUDITS_PER_IP_PER_HOUR:
            raise HTTPException(status_code=429, detail="Audit request limit reached.")
        recent.append(now)
        _audit_requests[client_ip] = recent


def _check_feedback_rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    cutoff = now - 3600
    with _rate_lock:
        recent = [timestamp for timestamp in _feedback_requests[client_ip] if timestamp > cutoff]
        if len(recent) >= 30:
            raise HTTPException(status_code=429, detail="Feedback request limit reached.")
        recent.append(now)
        _feedback_requests[client_ip] = recent


@app.get("/")
def health_check():
    return {"status": "online", "service": "RepoArena AI"}


@app.post("/audit", response_model=AuditResponse)
async def audit_repository(payload: AuditRequest, request: Request):
    _check_audit_rate_limit(request)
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
        files_not_analyzed=evidence.files_not_analyzed,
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
def submit_feedback(payload: FeedbackRequest, request: Request):
    _check_feedback_rate_limit(request)
    signal = record_feedback(payload)
    return FeedbackResponse(
        status="recorded",
        finding_id=payload.finding_id,
        signal=signal,
    )
