"""Unit tests for scripts/dev.py helpers (no git, node or browser needed)."""
from __future__ import annotations

import argparse
import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import dev  # noqa: E402


class RepoRelativeTests(unittest.TestCase):
    def test_keeps_leading_dot_directories(self):
        self.assertEqual(dev.repo_relative('.github/workflows/ci.yml'), '.github/workflows/ci.yml')
        self.assertEqual(dev.repo_relative('./.github/workflows/ci.yml'), '.github/workflows/ci.yml')

    def test_strips_only_a_literal_dot_slash_prefix(self):
        self.assertEqual(dev.repo_relative('./src/01_core.js'), 'src/01_core.js')
        self.assertEqual(dev.repo_relative('././tests/test_core.js'), 'tests/test_core.js')
        self.assertEqual(dev.repo_relative('src/01_core.js'), 'src/01_core.js')

    def test_absolute_path_inside_repo_becomes_relative(self):
        self.assertEqual(dev.repo_relative(str(ROOT / 'scripts' / 'dev.py')), 'scripts/dev.py')

    def test_workflow_change_is_not_mistaken_for_an_unmapped_file(self):
        js, py, notes = dev.plan_for([dev.repo_relative('./.github/workflows/ci.yml')], 'HEAD')
        self.assertEqual((js, py), (set(), set()))
        self.assertFalse(any('unmapped' in n for n in notes), notes)


class SnapshotMoveTests(unittest.TestCase):
    def test_reports_only_files_actually_moved(self):
        with tempfile.TemporaryDirectory() as repo, tempfile.TemporaryDirectory() as dest:
            repo, dest = Path(repo), Path(dest)
            for v in ('v1', 'v2', 'v3'):
                (repo / f'Operation Blackout {v}.html').write_text(v)
            (dest / 'Operation Blackout v2.html').write_text('already archived')
            out = io.StringIO()
            with patch.object(dev, 'ROOT', repo), contextlib.redirect_stdout(out):
                status = dev.cmd_snapshots(argparse.Namespace(move_to=str(dest)))
            self.assertEqual(status, 0)
            self.assertIn('moved 2 files', out.getvalue())
            self.assertIn('skipped 1', out.getvalue())
            self.assertEqual(sorted(p.name for p in repo.glob('*.html')), ['Operation Blackout v2.html'])
            self.assertEqual((dest / 'Operation Blackout v2.html').read_text(), 'already archived')

    def test_refuses_destination_inside_the_repo(self):
        with tempfile.TemporaryDirectory() as repo:
            repo = Path(repo)
            (repo / 'Operation Blackout v1.html').write_text('x')
            with patch.object(dev, 'ROOT', repo), contextlib.redirect_stdout(io.StringIO()):
                status = dev.cmd_snapshots(argparse.Namespace(move_to=str(repo / 'archive')))
            self.assertEqual(status, 1)
            self.assertTrue((repo / 'Operation Blackout v1.html').exists())


if __name__ == '__main__':
    unittest.main()
