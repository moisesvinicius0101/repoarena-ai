
from pydantic import BaseModel

class AuditRequest(BaseModel):
    repo_url: str

class FeedbackRequest(BaseModel):
    repo_url: str
    agent_name: str
    finding_text: str
    reward: int  # +1 (helpful) ou -1 (false positive)