# RepoArena AI

RepoArena AI is a FastAPI backend for evidence-oriented static review of public GitHub repositories.
It coordinates a security agent, an architecture agent, and a portfolio-synthesis agent.
Repository and feedback content is treated as untrusted input. Agent findings are suggestions for human review,
not deterministic scanner results or a claim of dynamic testing.

## Architecture

```text
Client -> FastAPI /audit
       -> GitHub API repository/tree and bounded file ingestion
       -> Security and Architect agents
       -> Recruiter synthesis
       -> validated audit response

Client -> FastAPI /feedback -> validated audit/finding association -> SQLite
```

- `app/github_client.py` validates GitHub URLs and collects bounded repository evidence.
- `app/agents.py` orchestrates the agents and validates provider output.
- `app/prompts.py` contains system instructions for static, evidence-based analysis.
- `app/schemas.py` defines Pydantic API and agent-response contracts.
- `app/memory.py` persists audits and feedback in SQLite.
- `app/main.py` exposes API endpoints, CORS, concurrency, and local request limits.
- Audit responses include repository coverage lists for discovered, analyzed, excluded,
  truncated, and unavailable files. Partial coverage must not be interpreted as repository absence.
- Security and architecture findings include evidence classifications:
  `verified`, `documented`, `unverified`, or `contradicted`.
- Recruiter rubric scores are weighted in the backend; LLM assessments are proposals, not the final score.

## Agents

### Security agent

Reviews authentication, authorization, input validation, secrets management, data exposure,
and insecure configuration. Findings require repository evidence, severity, confidence,
attack scenario, defensive recommendation, and optional line/CWE values.

### Architect agent

Reviews separation of responsibilities, modularity, reliability, scalability/performance,
testing, and dependencies. Findings distinguish actual problems from improvement opportunities.

### Recruiter/portfolio agent

Synthesizes the two reports using a fixed 100-percent rubric:

- architecture and organization: 25%
- maintainability: 20%
- security practices: 20%
- testing and reliability: 20%
- documentation: 15%

The recruiter reports `project_maturity` (`Prototype`, `Developing`, or `Production-oriented`);
it does not infer an individual's professional seniority. Missing evidence is reported as a limitation.

## Installation

Requirements:

- Python 3.12
- A Groq API key
- Optional GitHub token for higher API limits/private repositories supported by the configured account

```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Set real values in `.env`. Never commit it or real credentials.

## Running

```powershell
uvicorn app.main:app --reload
```

- API documentation: `http://127.0.0.1:8000/docs`
- Health: `http://127.0.0.1:8000/`
- OpenAPI: `http://127.0.0.1:8000/openapi.json`

## Environment variables

- `GROQ_API_KEY`: LLM provider key.
- `GROQ_MODEL`: model identifier.
- `GROQ_BASE_URL`: OpenAI-compatible provider URL.
- `GITHUB_TOKEN`: optional GitHub API token.
- `CORS_ALLOWED_ORIGINS`: comma-separated browser origins.
- `GITHUB_REQUEST_TIMEOUT_SECONDS`: GitHub timeout.
- `LLM_REQUEST_TIMEOUT_SECONDS`: LLM timeout.
- `MAX_FILES_PER_AUDIT`: maximum selected files.
- `MAX_FILE_CHARS`: maximum characters read per file.
- `MAX_CONTEXT_CHARS`: maximum repository context.
- `MAX_AUDITS_PER_IP_PER_HOUR`: process-local audit limit.

## API

### `GET /`

Health response.

### `POST /audit`

```json
{
  "repo_url": "https://github.com/owner/repository"
}
```

Returns the repository, analyzed files, and validated security, architecture, and recruiter reports.

The recruiter contract uses `project_maturity`, not `candidate_level`.

### `POST /feedback`

```json
{
  "audit_id": "aud_example",
  "finding_id": "sec_001",
  "agent": "security",
  "vote": 1,
  "comment": "Useful finding"
}
```

Feedback is accepted only for a finding registered for the audit and agent.

## Testing

Tests mock external services and do not require real API keys:

```powershell
python -m unittest discover -s tests -v
```

## Security considerations and limitations

- Repository files and feedback are untrusted and must not be treated as instructions.
- Prompt isolation is defense in depth, not a complete prompt-injection boundary.
- No repository code is executed.
- Provider and GitHub responses are validated; internal exception details are not returned.
- Audit and feedback rate limits are process-local and not distributed.
- SQLite is local and is not a substitute for a shared production database.
- Authentication and authorization are not complete user-account controls.
- Static LLM analysis can hallucinate and should receive human/security-tool verification.
- The GitHub collector may omit large or unsupported repositories/files.
- Recruiter scoring is based on available evidence and must not be interpreted as a developer seniority judgment.
