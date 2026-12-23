import unittest
from types import SimpleNamespace

from app.evidence import locate, verify_findings

SOURCE = "const KEY = 'token';\n\nexport const getToken = () => localStorage.getItem(KEY);\n"


class EvidenceTests(unittest.TestCase):
    def test_real_quote_gets_its_line_even_inside_markdown(self):
        self.assertEqual(locate("```js\nlocalStorage.getItem(KEY);\n```", SOURCE), 3)

    def test_invented_fragment_is_rejected(self):
        self.assertIsNone(locate("localStorage.getItem(KEY) ... rm -rf /", SOURCE))

    def test_reversed_fragments_are_rejected(self):
        self.assertIsNone(locate("localStorage.getItem ... const KEY = 'token';", SOURCE))

    def test_missing_quote_is_downgraded(self):
        finding = SimpleNamespace(
            file="api.js", line=9, confidence="high",
            evidence_classification="verified", evidence="eval(userInput + payload)",
        )
        verify_findings([finding], {"api.js": SOURCE})
        self.assertEqual((finding.line, finding.evidence_classification, finding.confidence),
                         (None, "unverified", "low"))
