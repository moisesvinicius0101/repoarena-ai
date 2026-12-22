
import os
import json
import asyncio
import httpx
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from openai import OpenAI
from dotenv import load_dotenv

load_dotenv()

app = FastAPI(title="RepoArena AI - Multi-Agent Red-Team & Portfolio Auditor")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = OpenAI(
    api_key=os.getenv("GROQ_API_KEY"),
    base_url="https://groq.com",
)
MODEL = "llama-3.3-70b-versatile"
MEMORY_FILE = Path("feedback_memory.json")


def load_memory() -> list:
    if MEMORY_FILE.exists():
        try:
            return json.loads(MEMORY_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    return []

def save_memory(records: list):
    MEMORY_FILE.write_text(json.dumps(records[-20:], indent=2), encoding="utf-8")

def get_learning_context() -> str:
    records = load_memory()
    if not records:
        return "No prior user reward/penalty history yet."
    lines = []
    for r in records[-8:]:
        tag = "REWARD (+1 - Helpful/Accurate)" if r["reward"] > 0 else "PENALTY (-1 - False Positive/Avoid)"
        lines.append(f"- [{tag}] ({r['agent_name']}): {r['finding_text']}")
    return "PAST USER FEEDBACK & REWARD SIGNALS:\n" + "\n".join(lines)

async def fetch_github_context(repo_url: str) -> str:
    parts = repo_url.rstrip("/").replace(".git", "").split("/")
    if len(parts) < 2:
        raise HTTPException(status_code=400, detail="Invalid GitHub repository URL.")
    owner, repo = parts[-2], parts[-1]

    headers = {"Accept": "application/vnd.github.v3+json"}
    if os.getenv("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {os.getenv('GITHUB_TOKEN')}"

    async with httpx.AsyncClient(timeout=20.0, headers=headers) as http:
        repo_info = await http.get(f"https://github.com{owner}/{repo}")
        if repo_info.status_code != 200:
            raise HTTPException(status_code=404, detail="Repository not found or private.")

        default_branch = repo_info.json().get("default_branch", "main")
        tree_resp = await http.get(
            f"https://github.com{owner}/{repo}/git/trees/{default_branch}?recursive=1"
        )
        if tree_resp.status_code != 200:
            raise HTTPException(status_code=400, detail="Could not read repository file tree.")

        tree = tree_resp.json().get("tree", [])
        allowed_ext = (".py", ".js", ".ts", ".tsx", ".md")
        ignored_dirs = ("node_modules/", ".git/", "venv/", "__pycache__/", "dist/", "build/")

        files = [
            item["path"]
            for item in tree
            if item["type"] == "blob"
            and item["path"].lower().endswith(allowed_ext)
            and not any(item["path"].startswith(d) for d in ignored_dirs)
        ]

        readme = [f for f in files if f.lower().endswith("readme.md")][:1]
        code_files = [f for f in files if not f.lower().endswith("readme.md")][:5]
        selected_paths = readme + code_files

        if not selected_paths:
            raise HTTPException(status_code=400, detail="No supported code files found in repository.")

        snippets = []
        for path in selected_paths:
            raw_url = f"https://githubusercontent.com{owner}/{repo}/{default_branch}/{path}"
            file_resp = await http.get(raw_url)
            if file_resp.status_code == 200:
                snippets.append(f"--- FILE: {path} ---\n{file_resp.text[:3000]}")

        return "\n\n".join(snippets)

def _call_llm_sync(system_prompt: str, user_content: str) -> dict:
    completion = client.chat.completions.create(
        model=MODEL,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
        temperature=0.3,
    )
    return json.loads(completion.choices[0].message.content)

async def run_agent(system_prompt: str, user_content: str) -> dict:
    return await asyncio.to_thread(_call_llm_sync, system_prompt, user_content)

@app.get("/")
def health_check():
    return {"status": "online", "project": "RepoArena AI"}

@app.post("/audit")
async def audit_repository(payload: AuditRequest):
    code_context = await fetch_github_context(payload.repo_url)
    learning_context = get_learning_context()

    red_team_task = run_agent(
        system_prompt=(
            "You are an Ethical Red-Team Security Agent. Simulate how an attacker could breach this repository "
            "(exposed secrets, SQL/NoSQL injection, open CORS, weak auth, unsafe inputs) and provide exact code fixes. "
            "Adapt based on past user reward/penalty feedback. "
            "Return strictly JSON with keys: 'score' (int 0-100), 'risk_level' ('Low', 'Medium', or 'High'), "
            "'attack_simulations' (list of 2 objects with 'vector', 'impact', and 'patch_fix'), "
            "and 'findings' (list of 3 short security bullet points)."
        ),
        user_content=f"{learning_context}\n\nREPOSITORY CODE:\n{code_context}",
    )

    architect_task = run_agent(
        system_prompt=(
            "You are a Senior Software Architect Agent reviewing a GitHub repo for design patterns, modularity, and scalability. "
            "Adapt based on past user reward/penalty feedback. "
            "Return strictly JSON with keys: 'score' (int 0-100), 'verdict' (short phrase), "
            "and 'findings' (list of 3 short, actionable architecture bullet points)."
        ),
        user_content=f"{learning_context}\n\nREPOSITORY CODE:\n{code_context}",
    )

    security_report, architect_report = await asyncio.gather(red_team_task, architect_task)

    recruiter_input = (
        f"{learning_context}\n\n"
        f"REPOSITORY CODE:\n{code_context}\n\n"
        f"RED-TEAM SECURITY REPORT:\n{json.dumps(security_report)}\n\n"
        f"SENIOR ARCHITECT REPORT:\n{json.dumps(architect_report)}"
    )

    recruiter_report = await run_agent(
        system_prompt=(
            "You are a Tech Recruiter Agent evaluating if this repository will impress hiring managers. "
            "Synthesize the code, Red-Team Security report, and Senior Architect report. "
            "Return strictly JSON with keys: 'overall_score' (int 0-100), 'candidate_level' (short label), "
            "'findings' (list of 3 portfolio strengths/improvements), and 'next_steps' (list of 3 action items)."
        ),
        user_content=recruiter_input,
    )

    return {
        "repo_url": payload.repo_url,
        "overall_score": recruiter_report.get("overall_score", 75),
        "candidate_level": recruiter_report.get("candidate_level", "Portfolio Ready"),
        "reward_signals_applied": len(load_memory()),
        "agents": {
            "security": security_report,
            "architect": architect_report,
            "recruiter": recruiter_report,
        },
        "next_steps": recruiter_report.get("next_steps", []),
    }

@app.post("/feedback")
def submit_feedback(payload: FeedbackRequest):
    if payload.reward not in (-1, 1):
        raise HTTPException(status_code=400, detail="Reward must be +1 or -1.")
    records = load_memory()
    records.append(payload.model_dump())
    save_memory(records)
    return {
        "message": "Reward signal recorded. Agents will adapt in future audits.",
        "total_signals": len(records),
    }
