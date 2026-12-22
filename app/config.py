import os
from pathlib import Path

from dotenv import load_dotenv


# Load configuration from the project root rather than the process working directory.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_BASE_URL = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN", "").strip()

# Absolute paths keep storage and configuration stable under different launch directories.
MEMORY_FILE = PROJECT_ROOT / "feedback_memory.db"

cors_origins_value = os.getenv("CORS_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
CORS_ALLOWED_ORIGINS = [origin.strip() for origin in cors_origins_value.split(",") if origin.strip()]

GITHUB_REQUEST_TIMEOUT_SECONDS = float(os.getenv("GITHUB_REQUEST_TIMEOUT_SECONDS", "20"))
LLM_REQUEST_TIMEOUT_SECONDS = float(os.getenv("LLM_REQUEST_TIMEOUT_SECONDS", "90"))
MAX_FILES_PER_AUDIT = int(os.getenv("MAX_FILES_PER_AUDIT", "6"))
MAX_FILE_CHARS = int(os.getenv("MAX_FILE_CHARS", "3500"))
MAX_CONTEXT_CHARS = int(os.getenv("MAX_CONTEXT_CHARS", "30000"))
MAX_AUDITS_PER_IP_PER_HOUR = int(os.getenv("MAX_AUDITS_PER_IP_PER_HOUR", "10"))
