import json
import os
import sys
import time
import urllib.error
import urllib.request


API_URL = os.getenv("REPOARENA_API_URL", "http://127.0.0.1:8000")

CASES = [
    {
        "name": "good-practices",
        "repository": "pallets/flask",
        "repo_url": "https://github.com/pallets/flask",
        "expected_status": 200,
    },
    {
        "name": "known-problems",
        "repository": "OWASP/NodeGoat",
        "repo_url": "https://github.com/OWASP/NodeGoat",
        "expected_status": 200,
    },
    {
        "name": "incomplete-context",
        "repository": "octocat/Hello-World",
        "repo_url": "https://github.com/octocat/Hello-World",
        "expected_status": 422,
    },
]


def post_audit(repo_url: str, timeout: int = 180):
    payload = json.dumps({"repo_url": repo_url}).encode("utf-8")
    request = urllib.request.Request(
        f"{API_URL}/audit",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8")
            return response.status, time.monotonic() - started, json.loads(body)
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8")
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError:
            parsed = {"detail": body}
        return error.code, time.monotonic() - started, parsed
    except (urllib.error.URLError, TimeoutError) as error:
        return None, time.monotonic() - started, {"detail": str(error)}


def summarize(case, status, elapsed, body):
    summary = {
        "case": case["name"],
        "repository": case["repository"],
        "expected_status": case["expected_status"],
        "actual_status": status,
        "elapsed_seconds": round(elapsed, 2),
        "status_match": status == case["expected_status"],
    }
    if isinstance(body, dict):
        if status == 200:
            summary.update(
                {
                    "audit_id": body.get("audit_id"),
                    "files_analyzed": body.get("files_analyzed", []),
                    "security_findings": len(body.get("security", {}).get("findings", [])),
                    "architecture_findings": len(body.get("architecture", {}).get("findings", [])),
                    "coverage": body.get("coverage"),
                }
            )
        else:
            summary["detail"] = body.get("detail")
    print(json.dumps(summary, ensure_ascii=False))


def main():
    results = []
    for case in CASES:
        status, elapsed, body = post_audit(case["repo_url"])
        summary = {
            "case": case["name"],
            "repository": case["repository"],
            "expected_status": case["expected_status"],
            "actual_status": status,
            "elapsed_seconds": round(elapsed, 2),
            "status_match": status == case["expected_status"],
        }
        if isinstance(body, dict):
            if status == 200:
                summary.update(
                    {
                        "audit_id": body.get("audit_id"),
                        "files_analyzed": body.get("files_analyzed", []),
                        "security_findings": len(body.get("security", {}).get("findings", [])),
                        "architecture_findings": len(body.get("architecture", {}).get("findings", [])),
                        "coverage": body.get("coverage"),
                    }
                )
            else:
                summary["detail"] = body.get("detail")
        results.append(summary)
        print(json.dumps(summary, ensure_ascii=False))

    failures = [item for item in results if not item["status_match"]]
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
