

import httpx
from fastapi import HTTPException
from app.config import GITHUB_TOKEN


def parse_github_url(repo_url: str) -> tuple[str, str]:
    clean = repo_url.strip().rstrip("/").removesuffix(".git")
    parts = clean.split("/")
    if len(parts) < 2 or "github.com" not in clean.lower():
        raise HTTPException(status_code=422, detail="Invalid GitHub repository URL.")
    return parts[-2], parts[-1]


async def fetch_repository_files(repo_url: str) -> tuple[str, list[str], str]:
    owner, repo = parse_github_url(repo_url)
    full_name = f"{owner}/{repo}"

    headers = {"Accept": "application/vnd.github.v3+json"}
    if GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"

    async with httpx.AsyncClient(timeout=20.0, headers=headers) as client:
        repo_resp = await client.get(f"https://github.com{full_name}")
        if repo_resp.status_code == 404:
            raise HTTPException(status_code=404, detail="Repository not found or not public.")
        if repo_resp.status_code == 429:
            raise HTTPException(status_code=429, detail="GitHub API rate limit reached.")
        if repo_resp.status_code != 200:
            raise HTTPException(status_code=502, detail="Failed to reach GitHub API.")

        default_branch = repo_resp.json().get("default_branch", "main")
        tree_resp = await client.get(
            f"https://github.com{full_name}/git/trees/{default_branch}?recursive=1"
        )
        if tree_resp.status_code != 200:
            raise HTTPException(status_code=502, detail="Could not read repository file tree.")

        tree = tree_resp.json().get("tree", [])
        allowed_ext = (".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".java", ".md")
        ignored_prefixes = ("node_modules/", ".git/", "venv/", ".venv/", "__pycache__/", "dist/", "build/")

        candidate_files = [
            item["path"]
            for item in tree
            if item.get("type") == "blob"
            and item["path"].lower().endswith(allowed_ext)
            and not any(item["path"].startswith(prefix) for prefix in ignored_prefixes)
        ]

        readme_files = [f for f in candidate_files if f.lower().endswith("readme.md")][:1]
        code_files = [f for f in candidate_files if not f.lower().endswith("readme.md")][:5]
        selected_paths = readme_files + code_files

        if not selected_paths:
            raise HTTPException(status_code=422, detail="No supported source files found in repository.")

        analyzed_files: list[str] = []
        snippets: list[str] = []

        for path in selected_paths:
            raw_url = f"https://githubusercontent.com{full_name}/{default_branch}/{path}"
            file_resp = await client.get(raw_url)
            if file_resp.status_code == 200:
                analyzed_files.append(path)
                snippets.append(f"--- FILE: {path} ---\n{file_resp.text[:3500]}")

        if not snippets:
            raise HTTPException(status_code=502, detail="Unable to download repository file contents.")

        return full_name, analyzed_files, "\n\n".join(snippets)
