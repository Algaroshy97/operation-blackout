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


ROADMAP_FIXTURE = """# Roadmap

## Stage 5

### Card index

#### S5-01 First card
- [ ] Status: open
- body one

#### S5-02 Second card
- body two
  - nested line

---

## Later stage

#### S5-10 Not a stage heading child
- tail
"""


class CardTests(unittest.TestCase):
    def card(self, card_id):
        with tempfile.TemporaryDirectory() as repo:
            repo = Path(repo)
            (repo / 'ROADMAP.md').write_text(ROADMAP_FIXTURE, encoding='utf-8')
            out, err = io.StringIO(), io.StringIO()
            with patch.object(dev, 'ROOT', repo), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                status = dev.cmd_card(argparse.Namespace(id=card_id))
            return status, out.getvalue(), err.getvalue()

    def test_prints_exactly_one_card(self):
        status, out, _ = self.card('S5-01')
        self.assertEqual(status, 0)
        self.assertEqual(out, '#### S5-01 First card\n- [ ] Status: open\n- body one\n')

    def test_stops_at_a_higher_level_heading_and_drops_trailing_rule(self):
        status, out, _ = self.card('S5-02')
        self.assertEqual(status, 0)
        self.assertEqual(out, '#### S5-02 Second card\n- body two\n  - nested line\n')

    def test_last_card_runs_to_end_of_file(self):
        self.assertEqual(self.card('S5-10')[1], '#### S5-10 Not a stage heading child\n- tail\n')

    def test_id_is_normalised(self):
        self.assertEqual(self.card('s5-2')[1], self.card('S5-02')[1])

    def test_missing_id_fails_and_lists_valid_ids(self):
        status, out, err = self.card('S5-99')
        self.assertEqual(status, 1)
        self.assertEqual(out, '')
        self.assertIn('S5-99', err)
        self.assertIn('S5-01 S5-02 S5-10', err)

    def test_real_roadmap_cards_are_small(self):
        status, out, _ = self.card_from_repo('S5-01')
        self.assertEqual(status, 0)
        self.assertTrue(out.startswith('#### S5-01 '))
        self.assertLess(len(out), 8 * 1024)

    def card_from_repo(self, card_id):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            status = dev.cmd_card(argparse.Namespace(id=card_id))
        return status, out.getvalue(), None


class MapCapTests(unittest.TestCase):
    def map(self, path, verbose=False):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            status = dev.cmd_map(argparse.Namespace(file=str(path), verbose=verbose, private=False))
        self.assertEqual(status, 0)
        return out.getvalue()

    def test_small_outline_is_unchanged(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'small.js'
            f.write_text('// --- Alpha ---\nfunction one() {}\nfunction two() {}\n', encoding='utf-8')
            out = self.map(f)
            self.assertIn('## Alpha: one:2 two:3', out)
            self.assertNotIn('truncated', out)

    def test_long_js_outline_falls_back_to_section_headings(self):
        body = ''.join(f'// --- Section {s} ---\n' + ''.join(f'function fn{s}_{i}() {{}}\n' for i in range(40))
                       for s in range(30))
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'big.js'
            f.write_text(body, encoding='utf-8')
            out = self.map(f)
            self.assertLessEqual(len(out.encode('utf-8')), dev.MAP_CAP)
            self.assertIn('Section 29 (40)', out)
            self.assertNotIn('fn0_0', out)
            self.assertIn('--verbose', out.splitlines()[-1])
            verbose = self.map(f, verbose=True)
            self.assertGreater(len(verbose.encode('utf-8')), dev.MAP_CAP)
            self.assertIn('fn29_39', verbose)

    def test_outline_still_too_long_is_cut_with_a_hint(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'many.py'
            f.write_text(''.join(f'def function_number_{i}():\n    pass\n' for i in range(600)), encoding='utf-8')
            out = self.map(f)
            self.assertLessEqual(len(out.encode('utf-8')), dev.MAP_CAP)
            last = out.splitlines()[-1]
            self.assertIn('truncated', last)
            self.assertIn('--verbose', last)
            self.assertIn('grep', last)
            self.assertIn('function_number_599', self.map(f, verbose=True))

    def test_real_core_outline_fits_the_cap(self):
        out = self.map(ROOT / 'src' / '01_core.js')
        self.assertLessEqual(len(out.encode('utf-8')), dev.MAP_CAP)


if __name__ == '__main__':
    unittest.main()
