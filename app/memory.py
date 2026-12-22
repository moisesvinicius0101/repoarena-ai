

import json
from app.config import MEMORY_FILE
from app.schemas import FeedbackRequest


def load_memory() -> list[dict]:
    if MEMORY_FILE.exists():
        try:
            return json.loads(MEMORY_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    return []


def record_feedback(payload: FeedbackRequest) -> str:
    records = load_memory()
    signal = "reward" if payload.vote == 1 else "penalty"
    entry = payload.model_dump()
    entry["signal"] = signal
    records.append(entry)
    MEMORY_FILE.write_text(json.dumps(records[-30:], indent=2), encoding="utf-8")
    return signal


def get_learning_context() -> str:
    records = load_memory()
    if not records:
        return "No prior user reward or penalty feedback recorded yet."

    lines = []
    for item in records[-10:]:
        tag = "REWARD (+1 - Helpful/Accurate)" if item["vote"] == 1 else "PENALTY (-1 - False Positive/Avoid)"
        comment = f" | Note: {item['comment']}" if item.get("comment") else ""
        lines.append(f"- [{tag}] Agent={item['agent']} Finding={item['finding_id']}{comment}")

    return "PAST USER FEEDBACK & REWARD SIGNALS:\n" + "\n".join(lines)
