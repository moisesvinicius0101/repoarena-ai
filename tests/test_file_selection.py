import unittest

from app.github_client import _select


class FileSelectionTests(unittest.TestCase):
    def test_sensitive_files_come_before_migrations(self):
        files = ["README.md", *[f"alembic/versions/{n}.py" for n in range(20)],
                 "back/main.py", "back/security.py", "back/routes/auth.py", "tests/test_auth.py"]
        selected = _select(files)
        for path in ("back/main.py", "back/security.py", "back/routes/auth.py", "tests/test_auth.py"):
            self.assertIn(path, selected)
