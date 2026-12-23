"""Check that the code quoted by an agent really exists in the file it cites.

A match proves the quote is real. It does not prove the conclusion is right.
"""
import re

MIN_FRAGMENT_CHARS = 8


def _squash(text: str) -> tuple[str, list[int]]:
    """Drop whitespace, keeping the source line of every remaining character."""
    chars: list[str] = []
    lines: list[int] = []
    for number, line in enumerate(text.split("\n"), start=1):
        for char in line:
            if not char.isspace():
                chars.append(char)
                lines.append(number)
    return "".join(chars), lines


def locate(evidence: str, source: str) -> int | None:
    """Return the first line of the quote. Every fragment must appear, in order."""
    quote = re.sub(r"^\s*```[\w+-]*\s*$", "", evidence, flags=re.MULTILINE).strip().strip("`")
    haystack, lines = _squash(source)
    start, first = 0, None
    for fragment in re.split(r"\.\.\.|…", quote):
        needle = _squash(fragment)[0]
        if not needle:
            continue
        position = haystack.find(needle, start)
        if len(needle) < MIN_FRAGMENT_CHARS or position < 0:
            return None
        first = position if first is None else first
        start = position + len(needle)
    return None if first is None else lines[first]


def verify_findings(findings: list, files: dict[str, str]) -> None:
    for finding in findings:
        line = locate(finding.evidence, files.get(finding.file, ""))
        if hasattr(finding, "line"):
            finding.line = line
        if line is None and finding.evidence_classification == "verified":
            finding.evidence_classification = "unverified"
            finding.confidence = "low"
