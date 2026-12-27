import posixpath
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
    MAX_GITHUB_TREE_BYTES,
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
    files_not_analyzed: list[str] = field(default_factory=list)
    file_contents: dict[str, str] = field(default_factory=dict)


MANIFESTS = ("package.json", "requirements.txt", "pyproject.toml")
IGNORED_DIRS = {"node_modules", ".git", "venv", ".venv", "__pycache__", "dist", "build"}
ENTRY_POINTS = {"main", "app", "server", "index"}
SECURITY_WORDS = ("auth", "security", "permission", "token", "limit")
ROUTE_WORDS = ("route", "router", "controller", "api", "middleware", "layout")


def _priority(path: str) -> tuple[int, int, str]:
    """Lower values are read first."""
    lowered = path.lower()
    name = posixpath.basename(lowered)
    stem = name.split(".")[0]
    parts = lowered.split("/")[:-1]
    if lowered == "readme.md":
        rank = 0
    elif {"test", "tests", "__tests__"} & set(parts) or stem.startswith("test_") or ".test." in name:
        rank = 7
    elif {"alembic", "migrations", "docs"} & set(parts) or name.endswith(".md"):
        rank = 8
    elif any(word in stem for word in SECURITY_WORDS):
        rank = 1
    elif stem in ENTRY_POINTS:
        rank = 2
    elif any(word in lowered for word in ROUTE_WORDS):
        rank = 3
    elif name in MANIFESTS:
        rank = 4
    elif stem in ("config", "settings", "database", "db"):
        rank = 5
    else:
        rank = 6
    return rank, len(parts), path


def _select(candidates: list[str]) -> list[str]:
    ordered = sorted(candidates, key=_priority)
    selected = ordered[:MAX_FILES_PER_AUDIT]
    # Keep one test in the sample so testing is not judged without seeing any.
    tests = [path for path in ordered if _priority(path)[0] == 7]
    if tests and selected and not set(tests) & set(selected):
        selected[-1] = tests[0]
    return selected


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
    if repo in {".", ".."} or not OWNER_REPO_PATTERN.fullmatch(owner) or not re.fullmatch(r"^[A-Za-z0-9_.-]{1,100}$", repo):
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


async def _bounded_get(
    client: httpx.AsyncClient,
    request: httpx.Request,
    limit: int,
    *,
    allow_truncation: bool = False,
) -> tuple[httpx.Response, bool]:
    """Read at most limit bytes from a GitHub response and always close the stream."""
    response = await client.send(request, stream=True)
    data = bytearray()
    truncated = False
    try:
        if response.status_code == 200:
            async for chunk in response.aiter_bytes(chunk_size=8192):
                available = limit - len(data)
                data.extend(chunk[:available])
                if len(chunk) > available:
                    if not allow_truncation:
                        raise HTTPException(status_code=422, detail="Repository response is too large to audit safely.")
                    truncated = True
                    break
        return httpx.Response(response.status_code, content=bytes(data), request=request), truncated
    finally:
        await response.aclose()


async def fetch_repository_files(repo_url: str) -> RepositoryEvidence:
    owner, repo = parse_github_url(repo_url)
    full_name = f"{owner}/{repo}"
    repo_endpoint = f"https://{API_HOST}/repos/{full_name}"

    try:
        async with httpx.AsyncClient(
            timeout=GITHUB_REQUEST_TIMEOUT_SECONDS,
            headers={**_github_headers(), "Accept-Encoding": "identity"},
            follow_redirects=False,
        ) as client:
            repo_resp, _ = await _bounded_get(client, client.build_request("GET", repo_endpoint), 131072)
            _raise_github_error(repo_resp)
            if repo_resp.status_code != 200:
                raise HTTPException(status_code=502, detail="Failed to reach GitHub.")
            try:
                repo_data = repo_resp.json()
            except ValueError as exc:
                raise HTTPException(status_code=502, detail="GitHub returned an invalid response.") from exc

            if repo_data.get("private") or repo_data.get("visibility", "public") != "public":
                raise HTTPException(status_code=404, detail="Repository not found or not public.")

            default_branch = repo_data.get("default_branch")
            if not isinstance(default_branch, str) or not default_branch:
                raise HTTPException(status_code=502, detail="GitHub returned an invalid repository response.")

            tree_endpoint = f"https://{API_HOST}/repos/{full_name}/git/trees/{quote(default_branch, safe='')}"
            tree_resp, _ = await _bounded_get(
                client, client.build_request("GET", tree_endpoint, params={"recursive": "1"}), MAX_GITHUB_TREE_BYTES
            )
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
                    not (lowered.endswith(allowed_ext) or posixpath.basename(lowered) in MANIFESTS)
                    or IGNORED_DIRS & set(lowered.split("/")[:-1])
                    or ".." in path
                ):
                    excluded_files.append(path)
                    continue
                candidate_files.append(path)

            selected_paths = _select(candidate_files)
            truncated_files: list[str] = []
            if not selected_paths:
                raise HTTPException(status_code=422, detail="No supported source files found in repository.")

            analyzed_files: list[str] = []
            snippets: list[str] = []
            contents: dict[str, str] = {}
            not_available: list[str] = []
            remaining = MAX_CONTEXT_CHARS
            for path in selected_paths:
                if remaining <= 0:
                    break
                raw_url = f"https://{RAW_HOST}/{full_name}/{quote(default_branch, safe='')}/{quote(path, safe='/')}"
                # The raw content host serves public files. Never send the API token there.
                raw_request = client.build_request("GET", raw_url)
                raw_request.headers.pop("Authorization", None)
                char_limit = min(MAX_FILE_CHARS, remaining)
                file_resp, byte_truncated = await _bounded_get(
                    client, raw_request, char_limit * 4 + 4, allow_truncation=True
                )
                if file_resp.status_code == 200:
                    text = file_resp.text[:char_limit]
                    if byte_truncated or len(file_resp.text) > len(text):
                        truncated_files.append(path)
                        text = text[:text.rfind("\n") + 1] or text
                    analyzed_files.append(path)
                    contents[path] = text
                    marker = "\n[TRUNCATED: the rest of this file was not analyzed]" if path in truncated_files else ""
                    snippets.append(f"--- FILE: {path} ---\n{text}{marker}")
                    remaining -= len(text)
                else:
                    not_available.append(path)

            if not snippets:
                raise HTTPException(status_code=502, detail="Unable to download repository file contents.")
            return RepositoryEvidence(
                repository=full_name,
                files_analyzed=analyzed_files,
                file_contents=contents,
                code_context="\n\n".join(snippets),
                files_discovered=discovered_files,
                files_excluded=excluded_files,
                files_truncated=truncated_files,
                files_not_available=not_available,
                files_not_analyzed=[p for p in candidate_files if p not in analyzed_files and p not in not_available],
            )
    except HTTPException:
        raise
    except (httpx.TimeoutException, httpx.RequestError):
        raise HTTPException(status_code=502, detail="Could not reach GitHub.")
