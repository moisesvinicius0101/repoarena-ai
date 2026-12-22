import re
from dataclasses import dataclass, field
from urllib.parse import quote, urlsplit

import httpx
from fastapi import HTTPException

from app.config import (
    GITHUB_REQUEST_TIMEOUT_SECONDS,
    GITHUB_TOKEN,
    MAX_CONTEXT_CHARS,
    MAX_FILE_CHARS,
    MAX_FILES_PER_AUDIT,
)


API_HOST = "api.github.com"
RAW_HOST = "raw.githubusercontent.com"
OWNER_REPO_PATTERN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?$")


@dataclass
class RepositoryEvidence:
    repository: str
    files_analyzed: list[str]
    code_context: str
    files_discovered: list[str] = field(default_factory=list)
    files_excluded: list[str] = field(default_factory=list)
    files_truncated: list[str] = field(default_factory=list)
    files_not_available: list[str] = field(default_factory=list)


def parse_github_url(repo_url: str) -> tuple[str, str]:
    try:
        parsed = urlsplit(repo_url.strip())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Invalid GitHub repository URL.") from exc

    if parsed.scheme not in ("http", "https") or parsed.hostname not in ("github.com", "www.github.com"):
        raise HTTPException(status_code=422, detail="Invalid GitHub repository URL.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise HTTPException(status_code=422, detail="Invalid GitHub repository URL.")

    parts = [part for part in parsed.path.split("/") if part]
    if len(parts) != 2:
        raise HTTPException(status_code=422, detail="Invalid GitHub repository URL.")

    owner, repo = parts
    repo = repo.removesuffix(".git")
    if not OWNER_REPO_PATTERN.fullmatch(owner) or not re.fullmatch(r"^[A-Za-z0-9_.-]{1,100}$", repo):
        raise HTTPException(status_code=422, detail="Invalid GitHub repository URL.")
    return owner, repo


def _github_headers() -> dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "RepoArena-AI",
    }
    if GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    return headers


def _raise_github_error(response: httpx.Response) -> None:
    if response.status_code == 401:
        raise HTTPException(status_code=401, detail="Invalid GitHub token.")
    if response.status_code == 403:
        raise HTTPException(status_code=403, detail="GitHub access is forbidden or its API rate limit was reached.")
    if response.status_code == 404:
        raise HTTPException(status_code=404, detail="Repository not found or not public.")
    if response.status_code == 429:
        raise HTTPException(status_code=429, detail="GitHub API rate limit reached.")
    if response.status_code >= 500:
        raise HTTPException(status_code=502, detail="GitHub is temporarily unavailable.")


async def fetch_repository_files(repo_url: str) -> RepositoryEvidence:
    owner, repo = parse_github_url(repo_url)
    full_name = f"{owner}/{repo}"
    repo_endpoint = f"https://{API_HOST}/repos/{full_name}"

    try:
        async with httpx.AsyncClient(
            timeout=GITHUB_REQUEST_TIMEOUT_SECONDS,
            headers=_github_headers(),
            follow_redirects=False,
        ) as client:
            repo_resp = await client.get(repo_endpoint)
            _raise_github_error(repo_resp)
            if repo_resp.status_code != 200:
                raise HTTPException(status_code=502, detail="Failed to reach GitHub.")
            try:
                repo_data = repo_resp.json()
            except ValueError as exc:
                raise HTTPException(status_code=502, detail="GitHub returned an invalid response.") from exc

            default_branch = repo_data.get("default_branch")
            if not isinstance(default_branch, str) or not default_branch:
                raise HTTPException(status_code=502, detail="GitHub returned an invalid repository response.")

            tree_endpoint = f"https://{API_HOST}/repos/{full_name}/git/trees/{quote(default_branch, safe='')}"
            tree_resp = await client.get(tree_endpoint, params={"recursive": "1"})
            _raise_github_error(tree_resp)
            if tree_resp.status_code != 200:
                raise HTTPException(status_code=502, detail="Could not read repository file tree.")
            try:
                tree_data = tree_resp.json()
            except ValueError as exc:
                raise HTTPException(status_code=502, detail="GitHub returned an invalid file tree.") from exc

            if tree_data.get("truncated"):
                raise HTTPException(status_code=422, detail="Repository tree is too large to audit safely.")

            tree = tree_data.get("tree")
            if not isinstance(tree, list):
                raise HTTPException(status_code=502, detail="GitHub returned an invalid file tree.")

            allowed_ext = (".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".java", ".md")
            ignored_prefixes = (
                "node_modules/",
                ".git/",
                "venv/",
                ".venv/",
                "__pycache__/",
                "dist/",
                "build/",
            )
            discovered_files: list[str] = []
            candidate_files = []
            excluded_files: list[str] = []
            for item in tree:
                if not isinstance(item, dict):
                    continue
                path = item.get("path")
                if not isinstance(path, str):
                    continue
                lowered = path.lower()
                if item.get("type") != "blob":
                    continue
                discovered_files.append(path)
                if (
                    not lowered.endswith(allowed_ext)
                    or any(path.startswith(prefix) for prefix in ignored_prefixes)
                    or ".." in path
                ):
                    excluded_files.append(path)
                    continue
                candidate_files.append(path)

            readme_files = [path for path in candidate_files if path.lower().endswith("readme.md")][:1]
            code_files = [path for path in candidate_files if not path.lower().endswith("readme.md")]
            selected_paths = (readme_files + code_files)[:MAX_FILES_PER_AUDIT]
            truncated_files = candidate_files[MAX_FILES_PER_AUDIT:]
            if not selected_paths:
                raise HTTPException(status_code=422, detail="No supported source files found in repository.")

            analyzed_files: list[str] = []
            snippets: list[str] = []
            not_available: list[str] = []
            remaining = MAX_CONTEXT_CHARS
            for path in selected_paths:
                if remaining <= 0:
                    truncated_files.append(path)
                    break
                raw_url = f"https://{RAW_HOST}/{full_name}/{quote(default_branch, safe='')}/{quote(path, safe='/')}"
                file_resp = await client.get(raw_url)
                if file_resp.status_code == 200:
                    text = file_resp.text[:min(MAX_FILE_CHARS, remaining)]
                    if len(file_resp.text) > len(text):
                        truncated_files.append(path)
                    analyzed_files.append(path)
                    snippets.append(f"--- FILE: {path} ---\n{text}")
                    remaining -= len(text)
                else:
                    not_available.append(path)

            if not snippets:
                raise HTTPException(status_code=502, detail="Unable to download repository file contents.")
            return RepositoryEvidence(
                repository=full_name,
                files_analyzed=analyzed_files,
                code_context="\n\n".join(snippets),
                files_discovered=discovered_files,
                files_excluded=excluded_files,
                files_truncated=list(dict.fromkeys(truncated_files)),
                files_not_available=not_available,
            )
    except HTTPException:
        raise
    except (httpx.TimeoutException, httpx.RequestError):
        raise HTTPException(status_code=502, detail="Could not reach GitHub.")
