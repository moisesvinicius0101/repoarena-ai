
import uuid
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.agents import run_multi_agent_audit
from app.github_client import fetch_repository_files
from app.memory import record_feedback
from app.schemas import (
    AuditRequest,
    AuditResponse,
    FeedbackRequest,
    FeedbackResponse,
)

app = FastAPI(
    title="RepoArena AI",
    description="Multi-Agent GitHub Repository Auditor, Ethical Red-Team Simulator & Portfolio Benchmarker",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def health_check():
    return {"status": "online", "service": "RepoArena AI"}


@app.post("/audit", response_model=AuditResponse)
async def audit_repository(payload: AuditRequest):
    repository, files_analyzed, code_context = await fetch_repository_files(payload.repo_url)
    security, architecture, recruiter = await run_multi_agent_audit(code_context)

    return AuditResponse(
        audit_id=f"aud_{uuid.uuid4().hex[:8]}",
        repository=repository,
        files_analyzed=files_analyzed,
        security=security,
        architecture=architecture,
        recruiter=recruiter,
    )


@app.post("/feedback", response_model=FeedbackResponse)
def submit_feedback(payload: FeedbackRequest):
    signal = record_feedback(payload)
    return FeedbackResponse(
        status="recorded",
        finding_id=payload.finding_id,
        signal=signal,
    )
