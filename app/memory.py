import sqlite3
import threading
from contextlib import contextmanager

from fastapi import HTTPException

from app.config import MEMORY_FILE
from app.schemas import FeedbackRequest


_database_lock = threading.Lock()


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(MEMORY_FILE, timeout=30)
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


def _initialize() -> None:
    MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    with _database_lock:
        with _connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS audits (
                    audit_id TEXT PRIMARY KEY,
                    repository TEXT NOT NULL,
                    findings_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS feedback (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    audit_id TEXT NOT NULL,
                    finding_id TEXT NOT NULL,
                    agent TEXT NOT NULL,
                    vote INTEGER NOT NULL,
                    comment TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (audit_id) REFERENCES audits(audit_id)
                );

                CREATE INDEX IF NOT EXISTS idx_feedback_audit ON feedback(audit_id);
                """
            )


_initialize()


@contextmanager
def _database():
    with _database_lock:
        connection = _connect()
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()


def register_audit(audit_id: str, repository: str, security, architecture, recruiter) -> None:
    import json

    findings = {
        "security": [finding.finding_id for finding in security.findings],
        "architect": [finding.finding_id for finding in architecture.findings],
        "recruiter": ["recruiter_report"],
    }
    with _database() as connection:
        connection.execute(
            "INSERT OR REPLACE INTO audits (audit_id, repository, findings_json) VALUES (?, ?, ?)",
            (audit_id, repository, json.dumps(findings)),
        )


def record_feedback(payload: FeedbackRequest) -> str:
    import json

    with _database() as connection:
        audit = connection.execute(
            "SELECT findings_json FROM audits WHERE audit_id = ?",
            (payload.audit_id,),
        ).fetchone()
        if audit is None:
            raise HTTPException(status_code=404, detail="Audit not found.")
        findings = json.loads(audit[0])
        valid_findings = findings.get(payload.agent, [])
        if payload.finding_id not in valid_findings:
            raise HTTPException(status_code=422, detail="Finding does not belong to this audit.")

        connection.execute(
            """
            INSERT INTO feedback (audit_id, finding_id, agent, vote, comment)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                payload.audit_id,
                payload.finding_id,
                payload.agent,
                payload.vote,
                payload.comment,
            ),
        )
    return "reward" if payload.vote == 1 else "penalty"


def get_learning_context() -> str:
    with _database() as connection:
        rows = connection.execute(
            """
            SELECT agent, vote, COUNT(*) FROM feedback
            GROUP BY agent, vote
            ORDER BY agent, vote
            """
        ).fetchall()

    if not rows:
        return "No prior validated user feedback is available."

    parts = ["Validated feedback counts:"]
    for agent, vote, count in rows:
        parts.append(f"agent={agent}; vote={vote}; count={count}")
    return "\n".join(parts)
