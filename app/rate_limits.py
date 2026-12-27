import hashlib
import sqlite3
import time

from fastapi import HTTPException

from app.config import MEMORY_FILE


def reserve_event(kind: str, client: str, limits: list[tuple[int, int, bool]]) -> None:
    """Atomically reserve an event. Limits contain seconds, count and whether to scope to the client."""
    now = time.time()
    client_id = hashlib.sha256(client.encode()).hexdigest()
    MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(MEMORY_FILE, timeout=5, isolation_level=None)
    try:
        connection.execute("CREATE TABLE IF NOT EXISTS rate_events (kind TEXT NOT NULL, client TEXT NOT NULL, ts REAL NOT NULL)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_rate_events_kind_ts ON rate_events(kind, ts)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_rate_events_client_ts ON rate_events(kind, client, ts)")
        connection.execute("BEGIN IMMEDIATE")
        connection.execute("DELETE FROM rate_events WHERE ts <= ?", (now - 86400,))
        for seconds, maximum, per_client in limits:
            if per_client:
                count = connection.execute(
                    "SELECT COUNT(*) FROM rate_events WHERE kind = ? AND client = ? AND ts > ?",
                    (kind, client_id, now - seconds),
                ).fetchone()[0]
            else:
                count = connection.execute(
                    "SELECT COUNT(*) FROM rate_events WHERE kind = ? AND ts > ?", (kind, now - seconds)
                ).fetchone()[0]
            if count >= maximum:
                raise HTTPException(status_code=429, detail="Request limit reached. Try again later.")
        connection.execute("INSERT INTO rate_events (kind, client, ts) VALUES (?, ?, ?)", (kind, client_id, now))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()
