
# RepoArena AI

**Event:** Hackathon Build (December 2026)  
**Stack:** Python 3.12 • FastAPI • React • TypeScript • Vite • Groq LLM • SQLite

An evidence-oriented multi-agent auditor and portfolio benchmarker for public GitHub repositories.

Given a repository URL, it collects bounded source files, runs parallel Security Red-Team and Senior Architect reviews, verifies quoted code lines deterministically, and synthesizes a weighted Portfolio Readiness Score — helping developers and students uncover real vulnerabilities, architectural bottlenecks, and concrete next steps in seconds.

**Status:** Active MVP. Both the FastAPI backend and React/TypeScript dashboard are integrated on `main` and validated end-to-end.

---

## Table of Contents

1. [The Problem](#1-the-problem)
2. [What We Are Building](#2-what-we-are-building)
3. [How It Works](#3-how-it-works)
4. [Example](#4-example)
5. [Project Structure](#5-project-structure)
6. [Design Decisions](#6-design-decisions)
7. [Installation and Running](#7-installation-and-running)
8. [Environment Variables](#8-environment-variables)
9. [Team and Responsibilities](#9-team-and-responsibilities)
10. [Team Workflow (Git Rules)](#10-team-workflow-git-rules)
11. [Security Rules and Limitations](#11-security-rules-and-limitations)
12. [Roadmap and Status](#12-roadmap-and-status)

---

## 1. The Problem

Developers and students publish repositories on GitHub every day, but getting fast, structured, and honest engineering feedback is hard:

- Generic LLM chats often hallucinate vulnerabilities, invent line numbers, or penalize projects for files they never read.
- Static linters catch syntax issues, not architectural trade-offs, attack scenarios, or portfolio readiness.
- Reviewing security, modularity, testing, and documentation together takes hours of senior engineering time.

## 2. What We Are Building

RepoArena AI coordinates three specialized AI agents backed by deterministic Python verification:

- **Security Red-Team Agent:** Audits authentication, authorization, input validation, secrets management, data exposure, and insecure configurations with realistic attack scenarios and defensive patches.
- **Senior Architect Agent:** Evaluates separation of responsibilities, modularity, reliability, error handling, scalability, testing strategy, and dependencies — distinguishing actual problems from optional improvements.
- **Portfolio Recruiter Agent:** Synthesizes both technical reports and the `README.md` into a weighted 0–100 Portfolio Readiness Score and project maturity level (`Prototype`, `Developing`, or `Production-oriented`).

**What we are not building:**

- We do not execute untrusted repository code.
- We do not perform live dynamic penetration testing.
- We do not infer a person's professional seniority from repository quality.

## 3. How It Works

Every audit runs through a bounded, verifiable pipeline:

| Step | What It Does | Who Does the Work |
|---|---|---|
| **GitHub Collector** | Validates `github.com/owner/repo`, fetches the file tree, ranks files by engineering priority (README, security, entry points, routes, manifests, configs, and at least one test), and reads bounded snippets. | Plain Python + httpx |
| **Security & Architect Agents** | Analyze the untrusted code context in parallel using `asyncio.gather` and return strict JSON findings. | Groq LLM (`openai/gpt-oss-120b`) + Pydantic |
| **Evidence Verifier** | Strips whitespace to locate exact quoted code fragments in the real files, populates line numbers, and downgrades hallucinated quotes to unverified (low confidence). | Plain Python (`app/evidence.py`) |
| **Recruiter Synthesis** | Reads the `README.md` plus the two validated reports and scores five weighted criteria. Python recomputes the final weighted integer score. | Groq LLM + Deterministic Python |
| **Feedback Loop** | Users upvote (`1`) or downvote (`-1`) specific findings; aggregated counts (never raw user comments) inform future runs. | FastAPI + SQLite (WAL mode) |

### Evidence Classification Rules

Every security and architecture finding is tagged with one of four classifications:

- **`verified`:** Directly supported by exact quoted code in the analyzed files.
- **`documented`:** Mentioned in documentation (`README.md`) without verified implementation in sampled files.
- **`unverified`:** Insufficient evidence (automatically assigned if a quote cannot be matched in source files).
- **`contradicted`:** Available repository evidence contradicts the claim.

## 4. Example

### Incoming Request (`POST /audit`)

```json
{
  "repo_url": "https://github.com/owner/repository"
}
```

### Response Structure (Abbreviated)

```json
{
  "audit_id": "aud_a1b2c3d4e5f6",
  "repository": "owner/repository",
  "files_analyzed": [
    "README.md",
    "app/main.py",
    "app/agents.py",
    "tests/test_backend.py"
  ],
  "security": {
    "summary": "Evidence-based security overview of the sampled files.",
    "findings": [
      {
        "finding_id": "sec_001",
        "severity": "medium",
        "confidence": "high",
        "title": "Unauthenticated public endpoint",
        "file": "app/main.py",
        "line": 71,
        "cwe": "CWE-306",
        "evidence_classification": "verified",
        "evidence": "@app.post(\"/audit\", response_model=AuditResponse)",
        "attack_scenario": "When deployed publicly without auth, anyone within IP rate limits can trigger LLM audits.",
        "patch": "Add token-based authentication or API gateway authorization for public deployments."
      }
    ]
  },
  "architecture": {
    "summary": "Modular FastAPI service with clear separation between provider, schemas, and persistence.",
    "findings": []
  },
  "recruiter": {
    "portfolio_readiness_score": 82,
    "project_maturity": "Production-oriented",
    "score_explanation": "Backend-calculated weighted score: 82. Repository coverage: 10 analyzed files."
  }
}
```

## 5. Project Structure

Three files matter most:

- **`app/schemas.py`** — The strict contract shared across the backend, LLM JSON outputs, and frontend UI.
- **`app/evidence.py`** — The deterministic anti-hallucination guard that verifies LLM code quotes against real files.
- **`app/llm_provider.py`** — The resilient LLM wrapper managing rate limits, exponential backoff, and circuit cooldowns.

## 6. Design Decisions

### 1. Deterministic Python Over Blind LLM Trust

LLMs propose findings and rubric criteria, while Python validates JSON schemas with Pydantic, matches quoted code lines in `app/evidence.py`, and computes the final weighted score in `app/agents.py`.

### 2. Explicit Coverage Transparency

Every response lists:

- `files_discovered`
- `files_analyzed`
- `files_excluded`
- `files_truncated`
- `files_not_available`
- `files_not_analyzed`

Partial snapshots are explicitly treated as limitations, never as proof that a feature or test suite is absent.

### 3. Defense in Depth Against Prompt Injection

Repository source code and feedback data are wrapped in explicit `<UNTRUSTED_*_BEGIN/END>` boundaries.

No repository code is executed, and `get_learning_context()` passes only numeric vote aggregates (never raw user comments) back to the LLM.

### 4. Resilience and Cost Guardrails

The system enforces:

- Per-agent output token caps.
- Input token budget checks (`413` instead of silent truncation).
- `asyncio.Semaphore` concurrency limits.
- Sliding-window IP rate limits.
- A daily-limit circuit breaker.

### 5. Zero-Friction MVP UX

Works out of the box with any public GitHub URL, local browser history, and SQLite persistence — no mandatory user sign-up required for evaluation.

## 7. Installation and Running

### Requirements

- Python 3.12
- Node.js 20+ and npm (for the frontend)
- A Groq API key (`GROQ_API_KEY`)
- Optional GitHub token (`GITHUB_TOKEN`) for higher GitHub API rate limits

### 1. Backend Setup & Run

```powershell
# 1. Clone the repository
git clone https://github.com/moisesvinicius0101/repoarena-ai.git

# 2. Navigate to the project directory
cd repoarena-ai

# 3. Create a virtual environment
python -m venv .venv

# 4. Activate the virtual environment
.\.venv\Scripts\Activate.ps1

# 5. Install backend dependencies
pip install -r requirements.txt

# 6. Configure environment variables
Copy-Item .env.example .env

# 7. Start the FastAPI server
uvicorn app.main:app --reload
```

The backend will be available at:

- API: `http://127.0.0.1:8000`
- Swagger documentation: `http://127.0.0.1:8000/docs`

### 2. Frontend Setup & Run

```powershell
# Open another terminal

# Navigate to the frontend directory
cd frontend

# Install dependencies
npm install

# Start the development server
npm run dev
```

The frontend will be available at:

`http://localhost:5173`

---

## 8. Environment Variables

Create a `.env` file based on `.env.example`.

| Variable | Description | Required |
|---|---|---|
| `GROQ_API_KEY` | API key used to access the Groq LLM provider. | Yes |
| `GITHUB_TOKEN` | Optional GitHub personal access token for higher API rate limits. | No |

Additional application configuration can be defined through the environment variables documented in `app/config.py`.

**Important:** Never commit your `.env` file or expose API keys in the repository.

## 9. Team and Responsibilities

_Add team members, roles, and responsibilities here._

## 10. Team Workflow (Git Rules)

_Add the team's branching strategy, pull request requirements, code review rules, and merge policies here._

## 11. Security Rules and Limitations

- Only public GitHub repositories are supported.
- Repository source code is treated as untrusted input.
- Repository code is never executed.
- AI findings are supported by evidence classification.
- A `verified` classification confirms that the quoted code exists, not that the LLM's security interpretation is necessarily correct.
- The analysis is based on bounded source snapshots, not the entire runtime behavior of an application.
- The system does not replace professional security audits, penetration testing, or human code review.

## 12. Roadmap and Status

**Current status:** Active MVP.

- [x] FastAPI backend.
- [x] React + TypeScript dashboard.
- [x] GitHub repository collection.
- [x] Parallel Security and Architect agents.
- [x] Deterministic evidence verification.
- [x] Portfolio Readiness scoring.
- [x] SQLite persistence and feedback.
- [x] Backend and frontend integration.

**Future improvements:**

- [ ] Distributed rate limiting with Redis.
- [ ] Persistent circuit breaker state.
- [ ] Expanded integration and load testing.
- [ ] Improved analysis of large repositories.
- [ ] Additional LLM providers.
- [ ] More detailed audit history and reporting.

---

**RepoArena AI — Turning GitHub repositories into actionable engineering insights.**