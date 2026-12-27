import os
from pathlib import Path

from dotenv import load_dotenv


# Load configuration from the project root rather than the process working directory.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_BASE_URL = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
fallback_models_value = os.getenv(
    "GROQ_FALLBACK_MODELS",
    "openai/gpt-oss-20b,qwen/qwen3.8-27b",
)
GROQ_FALLBACK_MODELS = [m.strip() for m in fallback_models_value.split(",") if m.strip()]
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN", "").strip()
API_ACCESS_TOKEN = os.getenv("API_ACCESS_TOKEN", "").strip()
REQUIRE_API_AUTH = os.getenv("REQUIRE_API_AUTH", os.getenv("RENDER", "false")).lower() == "true"

# Absolute paths keep storage and configuration stable under different launch directories.
MEMORY_FILE = Path(os.getenv("MEMORY_FILE", str(PROJECT_ROOT / "feedback_memory.db")))

cors_origins_value = os.getenv("CORS_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
CORS_ALLOWED_ORIGINS = [origin.strip() for origin in cors_origins_value.split(",") if origin.strip()]

GITHUB_REQUEST_TIMEOUT_SECONDS = float(os.getenv("GITHUB_REQUEST_TIMEOUT_SECONDS", "20"))
LLM_REQUEST_TIMEOUT_SECONDS = float(os.getenv("LLM_REQUEST_TIMEOUT_SECONDS", "90"))
LLM_MAX_RETRIES = int(os.getenv("LLM_MAX_RETRIES", "3"))
LLM_RETRY_INITIAL_SECONDS = float(os.getenv("LLM_RETRY_INITIAL_SECONDS", "1"))
LLM_RETRY_MAX_SECONDS = float(os.getenv("LLM_RETRY_MAX_SECONDS", "60"))
LLM_MIN_INTERVAL_SECONDS = float(os.getenv("LLM_MIN_INTERVAL_SECONDS", "0.25"))
LLM_MAX_CONCURRENT_REQUESTS = int(os.getenv("LLM_MAX_CONCURRENT_REQUESTS", "2"))
LLM_MAX_CALLS_PER_DAY = max(1, int(os.getenv("LLM_MAX_CALLS_PER_DAY", "200")))
LLM_CIRCUIT_COOLDOWN_SECONDS = float(os.getenv("LLM_CIRCUIT_COOLDOWN_SECONDS", "60"))
LLM_DAILY_COOLDOWN_SECONDS = float(os.getenv("LLM_DAILY_COOLDOWN_SECONDS", "900"))
LLM_MAX_INPUT_TOKENS_ESTIMATE = int(os.getenv("LLM_MAX_INPUT_TOKENS_ESTIMATE", "12000"))
LLM_SECURITY_MAX_OUTPUT_TOKENS = int(os.getenv("LLM_SECURITY_MAX_OUTPUT_TOKENS", "2500"))
LLM_ARCHITECT_MAX_OUTPUT_TOKENS = int(os.getenv("LLM_ARCHITECT_MAX_OUTPUT_TOKENS", "2500"))
LLM_RECRUITER_MAX_OUTPUT_TOKENS = int(os.getenv("LLM_RECRUITER_MAX_OUTPUT_TOKENS", "2500"))
MAX_FILES_PER_AUDIT = int(os.getenv("MAX_FILES_PER_AUDIT", "10"))
MAX_FILE_CHARS = int(os.getenv("MAX_FILE_CHARS", "3500"))
MAX_CONTEXT_CHARS = int(os.getenv("MAX_CONTEXT_CHARS", "30000"))
MAX_AUDITS_PER_IP_PER_HOUR = int(os.getenv("MAX_AUDITS_PER_IP_PER_HOUR", "10"))
MAX_AUDITS_GLOBAL_PER_HOUR = max(1, int(os.getenv("MAX_AUDITS_GLOBAL_PER_HOUR", "20")))
MAX_AUDITS_GLOBAL_PER_DAY = max(1, int(os.getenv("MAX_AUDITS_GLOBAL_PER_DAY", "100")))
MAX_GITHUB_TREE_BYTES = max(1024, int(os.getenv("MAX_GITHUB_TREE_BYTES", "8388608")))
