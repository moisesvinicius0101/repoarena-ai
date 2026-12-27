
import uuid
import asyncio
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from app.agents import run_multi_agent_audit
from app.config import (
    CORS_ALLOWED_ORIGINS,
    API_ACCESS_TOKEN,
    REQUIRE_API_AUTH,
    MAX_AUDITS_GLOBAL_PER_DAY,
    MAX_AUDITS_GLOBAL_PER_HOUR,
    MAX_AUDITS_PER_IP_PER_HOUR,
)
from app.github_client import fetch_repository_files
from app.memory import record_feedback, register_audit
from app.rate_limits import reserve_event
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

def _authorize(request: Request) -> None:
    if not API_ACCESS_TOKEN and not REQUIRE_API_AUTH:
        return
    if len(API_ACCESS_TOKEN) < 32:
        raise HTTPException(status_code=503, detail="API access is not configured.")
    supplied = request.headers.get("authorization", "")
    expected = "Bearer " + API_ACCESS_TOKEN
    if not secrets.compare_digest(supplied.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="A valid access token is required.")


@asynccontextmanager
async def _audit_slot():
    try:
        await asyncio.wait_for(_audit_semaphore.acquire(), timeout=1)
    except TimeoutError:
        raise HTTPException(status_code=503, detail="Audit service is busy. Try again later.")
    try:
        yield
    finally:
        _audit_semaphore.release()


def _check_audit_rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    reserve_event("audit", client_ip, [
        (3600, MAX_AUDITS_PER_IP_PER_HOUR, True),
        (3600, MAX_AUDITS_GLOBAL_PER_HOUR, False),
        (86400, MAX_AUDITS_GLOBAL_PER_DAY, False),
    ])


def _check_feedback_rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    reserve_event("feedback", client_ip, [(3600, 30, True), (3600, 1000, False)])


@app.get("/")
def health_check():
    return {"status": "online", "service": "RepoArena AI"}


@app.get("/internal/proxy-check")
def proxy_check(request: Request):
    # This diagnostic must never be available without a configured token.
    if not API_ACCESS_TOKEN or len(API_ACCESS_TOKEN) < 32:
        raise HTTPException(status_code=404, detail="Not Found")
    supplied = request.headers.get("authorization", "")
    if not secrets.compare_digest(supplied.encode(), ("Bearer " + API_ACCESS_TOKEN).encode()):
        raise HTTPException(status_code=401, detail="A valid access token is required.")
    forwarded = request.headers.get("x-forwarded-for", "")
    client = request.client.host if request.client else ""
    return {
        "client_ip": client,
        "forwarded_header_present": bool(forwarded),
        "matches_first_forwarded_ip": bool(forwarded) and client == forwarded.split(",")[0].strip(),
    }


@app.post("/audit", response_model=AuditResponse)
async def audit_repository(payload: AuditRequest, request: Request):
    _authorize(request)
    await asyncio.to_thread(_check_audit_rate_limit, request)
    audit_id = f"aud_{uuid.uuid4().hex[:12]}"
    async with _audit_slot():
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
    _authorize(request)
    _check_feedback_rate_limit(request)
    signal = record_feedback(payload)
    return FeedbackResponse(
        status="recorded",
        finding_id=payload.finding_id,
        signal=signal,
    )
