
import asyncio
import json
from fastapi import HTTPException
from openai import OpenAI, RateLimitError
from app.config import GROQ_API_KEY, GROQ_BASE_URL, GROQ_MODEL
from app.memory import get_learning_context
from app.prompts import (
    ARCHITECT_SYSTEM_PROMPT,
    RECRUITER_SYSTEM_PROMPT,
    SECURITY_SYSTEM_PROMPT,
)
from app.schemas import (
    ArchitectureReport, 
    RecruiterReport, 
    SecurityReport
)

client = OpenAI(api_key=GROQ_API_KEY, base_url=GROQ_BASE_URL)


def _call_llm_sync(system_prompt: str, user_content: str) -> dict:
    if not GROQ_API_KEY:
        raise HTTPException(status_code=500, detail="GROQ_API_KEY is not configured.")
    try:
        completion = client.chat.completions.create(
            model=GROQ_MODEL,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            temperature=0.3,
        )
        return json.loads(completion.choices[0].message.content)
    except RateLimitError:
        raise HTTPException(status_code=429, detail="Groq API rate limit reached.")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"LLM agent execution failed: {exc}")


async def _run_agent(system_prompt: str, user_content: str) -> dict:
    return await asyncio.to_thread(_call_llm_sync, system_prompt, user_content)


async def run_multi_agent_audit(
    code_context: str,
) -> tuple[SecurityReport, ArchitectureReport, RecruiterReport]:
    learning_context = get_learning_context()
    base_input = f"{learning_context}\n\nREPOSITORY FILES:\n{code_context}"

    
    security_raw, architect_raw = await asyncio.gather(
        _run_agent(SECURITY_SYSTEM_PROMPT, base_input),
        _run_agent(ARCHITECT_SYSTEM_PROMPT, base_input),
    )

    security_report = SecurityReport(**security_raw)
    architect_report = ArchitectureReport(**architect_raw)

    
    recruiter_input = (
        f"{base_input}\n\n"
        f"RED-TEAM SECURITY REPORT:\n{security_report.model_dump_json(indent=2)}\n\n"
        f"SENIOR ARCHITECT REPORT:\n{architect_report.model_dump_json(indent=2)}"
    )
    recruiter_raw = await _run_agent(RECRUITER_SYSTEM_PROMPT, recruiter_input)
    recruiter_report = RecruiterReport(**recruiter_raw)

    return security_report, architect_report, recruiter_report
