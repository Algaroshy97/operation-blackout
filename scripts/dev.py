#!/usr/bin/env python3
"""Fast, quiet developer loop for humans and AI agents. Stdlib only.

    python3 scripts/dev.py test            run only the tests affected by your change
    python3 scripts/dev.py test --all      every quick test (= the CI fast lane, ~10 s)
    python3 scripts/dev.py test --list     show what would run, run nothing
    python3 scripts/dev.py gate            build + the two ship gates (~6 s)
    python3 scripts/dev.py map FILE        outline of a file (sections, functions, tests), <=6 KB
    python3 scripts/dev.py card S5-NN      print one ROADMAP.md card
    python3 scripts/dev.py grep REGEX      git grep over code, long lines cut, capped
    python3 scripts/dev.py snapshots       list versioned HTML copies in the repo root

Output is deliberately short: one line per step when green, only the failing
tests' details when red. The raw `node --test tests/*.js` spec output is ~70 KB
(~18k tokens) per run; this prints a few hundred bytes. See AGENTS.md.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PY = sys.executable or "python3"
NODE = shutil.which("node") or "node"

CORE_SRC = "src/01_core.js"
CORE_DIR = "tests/core"
# Python suites that need no browser and finish in seconds (the CI fast lane).
FAST_PY = ["tests.test_release_build", "tests.test_probe_matrix",
           "tests.test_probe_shards", "tests.test_accept_receipts",
           # Browser-free evidence/guard suites (each well under 1 s).
           "tests.test_movement_music_evidence", "tests.test_movement_paired_cues",
           "tests.test_music_evidence_guards", "tests.test_probe_movement_masking_matched",
           "tests.test_dev_tool"]
SHIP_PY = ["tests.test_release_build"]
# Non-src files whose tests are known by name.
FIXED = {
    "tools/lan-host.mjs": ["tests/test_lan_host.mjs"],
    "scripts/movement_audio_clock.js": ["tests/test_movement_audio_clock.js"],
}
DOC_SUFFIXES = {".md", ".txt", ".json"}
# Huge single-line data files: never print their lines.
DATA_FILES = {"src/05_assets.js", "src/06_menu_assets.js"}
GREP_EXCLUDES = [":(exclude)src/05_assets.js", ":(exclude)src/06_menu_assets.js",
                 ":(exclude)vendor", ":(exclude)assets", ":(exclude)*.min.js"]


def rel(p: Path) -> str:
    return p.relative_to(ROOT).as_posix()


def repo_relative(arg: str) -> str:
    """A user-supplied path as a repo-relative POSIX path. Only a literal leading "./"
    is removed: `str.lstrip("./")` would also eat the dot of `.github/...`."""
    p = Path(arg)
    if p.is_absolute():
        try:
            return p.resolve().relative_to(ROOT).as_posix()
        except ValueError:
            return p.as_posix()
    s = p.as_posix()
    while s.startswith("./"):
        s = s[2:]
    return s


def git(*args: str) -> str:
    proc = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True,
                          encoding="utf-8", errors="replace")
    return proc.stdout if proc.returncode == 0 else ""


# ----------------------------------------------------------------------------- change detection
def merge_base(base: str | None) -> str:
    for ref in ([base] if base else ["origin/master", "master", "HEAD"]):
        mb = git("merge-base", "HEAD", ref).strip()
        if mb:
            return mb
    return "HEAD"


def changed_files(base: str) -> list[str]:
    names = set(git("diff", "--name-only", base).split())          # committed + staged + unstaged
    names |= set(git("ls-files", "--others", "--exclude-standard").split())  # untracked
    return sorted(n for n in names if n)


def core_changed_names(base: str) -> set[str] | None:
    """CORE functions/consts whose lines changed. None = couldn't attribute (run all)."""
    path = ROOT / CORE_SRC
    if not path.exists():
        return None
    lines = path.read_text(encoding="utf-8").split("\n")
    diff = git("diff", "-U0", base, "--", CORE_SRC)
    touched: list[int] = []
    for m in re.finditer(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", diff, re.M):
        start, count = int(m.group(1)), int(m.group(2) or "1")
        touched.extend(range(start, start + max(count, 1)))
    if not touched:
        return set()
    decl = re.compile(r"^  (?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=)")
    names: set[str] = set()
    for ln in touched:
        i = min(ln, len(lines)) - 1
        while i >= 0:
            m = decl.match(lines[i])
            if m:
                names.add(m.group(1) or m.group(2))
                break
            if lines[i].startswith("  return {") or i == 0:
                return None  # export table or file prelude: anything may be affected
            i -= 1
        else:
            return None
    if any(n.startswith("_") for n in names):
        return None  # private helper shared by many rules
    return names


def all_js_tests() -> list[str]:
    files = sorted(ROOT.glob("tests/*.js")) + sorted(ROOT.glob("tests/*.mjs"))
    return [rel(f) for f in files]


def core_test_files() -> list[str]:
    return [rel(f) for f in sorted((ROOT / CORE_DIR).glob("*.test.js"))]


def files_mentioning(candidates: list[str], pattern: str) -> list[str]:
    rx = re.compile(pattern)
    out = []
    for c in candidates:
        try:
            if rx.search((ROOT / c).read_text(encoding="utf-8", errors="replace")):
                out.append(c)
        except OSError:
            pass
    return out


def plan_for(changed: list[str], base: str) -> tuple[set[str], set[str], list[str]]:
    """Return (js test files, python unittest modules, notes)."""
    js: set[str] = set()
    py: set[str] = set()
    notes: list[str] = []
    other_js = [f for f in all_js_tests() if f != "tests/test_core.js"]
    everything = False
    for f in changed:
        p = Path(f)
        if f.startswith("dist/") or (p.suffix in DOC_SUFFIXES and not f.startswith(("tests/", "src/"))):
            continue
        if f == "tests/core/_shared.js":
            js.update(core_test_files())
        elif f.startswith("tests/core/") and f.endswith(".test.js"):
            js.add(f)
        elif f.startswith("tests/") and p.suffix in (".js", ".mjs", ".cjs"):
            if p.suffix == ".cjs" or p.name.startswith("probe_"):
                notes.append(f"{f}: probe script, run it directly")
            else:
                js.add(f)
        elif f.startswith("tests/") and p.suffix == ".py":
            mod = "tests." + p.stem
            if mod in FAST_PY or p.stem.startswith("test_") and not _needs_browser(p):
                py.add(mod)
            else:
                notes.append(f"{f}: browser test, not run here (python3 -m unittest {mod})")
        elif f == CORE_SRC:
            names = core_changed_names(base)
            if names is None:
                js.update(core_test_files())
                js.update(other_js)
                notes.append(f"{CORE_SRC}: shared/prelude code changed, running all JS tests")
            elif names:
                pat = r"(?<![\w$])(?:" + "|".join(re.escape(n) for n in sorted(names)) + r")(?![\w$])"
                hit = files_mentioning(core_test_files() + other_js, pat)
                notes.append(f"{CORE_SRC}: changed {', '.join(sorted(names))}"
                             + ("" if hit else " (no test names them; running every core file)"))
                js.update(hit or core_test_files())
            py.update(SHIP_PY)
        elif f.startswith("src/"):
            hit = files_mentioning(other_js, re.escape(p.name))
            js.update(hit)
            if not hit:
                notes.append(f"{f}: no unit test loads this module; rely on the build checks "
                             "+ a browser probe if behaviour changed")
            py.update(SHIP_PY)
        elif f in FIXED:
            js.update(FIXED[f])
        elif f == "scripts/build.py" or f.startswith(("vendor/", "assets/")):
            py.update(SHIP_PY)
        elif f.startswith("scripts/") and (p.name.startswith("probe") or p.name == "accept.py"):
            py.update(FAST_PY[1:])
        elif f.startswith(".github/") or f in ("scripts/gate.sh", "scripts/dev.py"):
            continue
        else:
            everything = True
            notes.append(f"{f}: unmapped, running the quick suite")
    if everything:
        js.update(all_js_tests())
        py.update(FAST_PY)
    # test_core.js only aggregates tests/core/*; never run both.
    if "tests/test_core.js" in js:
        js.discard("tests/test_core.js")
        js.update(core_test_files())
    return js, py, notes


_BROWSER_CACHE: dict[Path, bool] = {}


def _needs_browser(p: Path) -> bool:
    if p not in _BROWSER_CACHE:
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
        _BROWSER_CACHE[p] = bool(re.search(r"playwright|probe_live|chromium", text))
    return _BROWSER_CACHE[p]


# ----------------------------------------------------------------------------- quiet runners
def run_node(files: list[str]) -> bool:
    if not files:
        return True
    t0 = time.time()
    proc = subprocess.run([NODE, "--test", "--test-reporter=tap", *files], cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = proc.stdout
    summary = {k: int(v) for k, v in re.findall(r"^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$", out, re.M)}
    label = files[0] if len(files) == 1 else f"{len(files)} files"
    line = (f"node  {label}: {summary.get('pass', 0)}/{summary.get('tests', 0)} passed"
            f"{', ' + str(summary['fail']) + ' FAILED' if summary.get('fail') else ''}"
            f"{', ' + str(summary['skipped']) + ' skipped' if summary.get('skipped') else ''}"
            f" ({time.time() - t0:.1f}s)")
    print(line)
    if proc.returncode == 0:
        return True
    print_tap_failures(out, proc.stderr)
    return False


def print_tap_failures(out: str, err: str, cap: int = 160) -> None:
    lines = out.split("\n")
    shown: list[str] = []
    i = 0
    while i < len(lines):
        m = re.match(r"^(\s*)not ok \d+ - (.*)$", lines[i])
        if m and "# SKIP" not in lines[i]:
            indent = len(m.group(1))
            block = [lines[i]]
            j = i + 1
            while j < len(lines):
                n = re.match(r"^(\s*)(ok|not ok) \d+", lines[j])
                if (n and len(n.group(1)) <= indent) or lines[j].startswith("# "):
                    break
                block.append(lines[j])
                j += 1
            # A parent "not ok" just repeats its failing children; keep leaves only.
            if not any(re.match(r"^\s*not ok", b) for b in block[1:]):
                shown.extend(block)
            i += 1
            continue
        i += 1
    if not shown:
        shown = (out.strip().split("\n") + err.strip().split("\n"))[-60:]
    shown = [l if len(l) <= 400 else l[:400] + " …" for l in shown]
    if len(shown) > cap:
        shown = shown[:cap] + [f"... {len(shown) - cap} more lines (rerun the file with node --test)"]
    print("\n".join(shown))


def run_py(mods: list[str]) -> bool:
    if not mods:
        return True
    t0 = time.time()
    proc = subprocess.run([PY, "-m", "unittest", "-q", *mods], cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", errors="replace")
    text = proc.stderr + proc.stdout
    ran = re.search(r"Ran (\d+) tests?", text)
    skipped = re.search(r"skipped=(\d+)", text)
    status = "OK" if proc.returncode == 0 else "FAILED"
    label = mods[0] if len(mods) == 1 else f"{len(mods)} modules"
    print(f"py    {label}: {ran.group(1) if ran else '?'} tests {status}"
          f"{', ' + skipped.group(1) + ' skipped' if skipped else ''} ({time.time() - t0:.1f}s)")
    if proc.returncode != 0:
        tail = [l if len(l) <= 400 else l[:400] + " …" for l in text.strip().split("\n")]
        print("\n".join(tail[-150:]))
    return proc.returncode == 0


def run_build() -> bool:
    t0 = time.time()
    proc = subprocess.run([PY, "scripts/build.py", "."], cwd=ROOT, capture_output=True,
                          text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        print("build FAILED\n" + (proc.stdout + proc.stderr)[-4000:])
        return False
    art = ROOT / "dist" / "Operation Blackout.html"
    digest = hashlib.sha256(art.read_bytes()).hexdigest()[:16]
    print(f"build dist/Operation Blackout.html {art.stat().st_size} bytes sha256 {digest} "
          f"({time.time() - t0:.1f}s)")
    return True


# ----------------------------------------------------------------------------- commands
def cmd_test(a: argparse.Namespace) -> int:
    if a.all:
        js, py, notes = set(all_js_tests()), set(FAST_PY), []
        js.discard("tests/test_core.js")
        js.update(core_test_files())
    elif a.paths:
        js, py, notes = plan_for([repo_relative(p) for p in a.paths], merge_base(a.base))
    else:
        base = merge_base(a.base)
        changed = changed_files(base)
        if not changed:
            print("no changes against", base[:12], "- nothing to test (use --all for everything)")
            return 0
        js, py, notes = plan_for(changed, base)
    for n in notes:
        print("note ", n)
    js_l, py_l = sorted(js), sorted(py)
    if a.list or (not js_l and not py_l):
        print("js   ", " ".join(js_l) or "-")
        print("py   ", " ".join(py_l) or "-")
        return 0
    ok = run_node(js_l)
    ok = run_py(py_l) and ok
    print("GREEN" if ok else "RED")
    return 0 if ok else 1


def cmd_gate(a: argparse.Namespace) -> int:
    """The ship gate (`node --test tests/test_core.js` + release suite) after a fresh build.
    --full adds every quick JS/Python suite, i.e. exactly the CI fast lane."""
    t0 = time.time()
    ok = run_build()
    if a.full:
        js = sorted(set(all_js_tests()) - {"tests/test_core.js"} | set(core_test_files()))
        ok = run_node(js) and ok
        ok = run_py(FAST_PY) and ok
    else:
        ok = run_node(["tests/test_core.js"]) and ok
        ok = run_py(SHIP_PY) and ok
    print(f"{'GATE GREEN' if ok else 'GATE RED'} ({time.time() - t0:.1f}s)")
    return 0 if ok else 1


MAP_CAP = 6 * 1024  # bytes of compact `map` output; --verbose is uncapped


def cmd_map(a: argparse.Namespace) -> int:
    """Compact outlines are capped at MAP_CAP. A JS outline that is too long first drops
    to section headings with name counts; anything still too long is cut, with a hint."""
    if a.verbose:
        return _print_map(a)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        status = _print_map(a)
    out = buf.getvalue()
    if len(out.encode("utf-8")) > MAP_CAP and Path(a.file).suffix in (".js", ".mjs", ".cjs"):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            _print_map(argparse.Namespace(**{**vars(a), "headings_only": True}))
            print(f"(over {MAP_CAP // 1024} KB: section headings only, (N) = names in it; --verbose lists every name)")
        out = buf.getvalue()
    lines = out.splitlines()
    shown, size = [], 0
    hint_room = 200
    for line in lines:
        size += len(line.encode("utf-8")) + 1
        if size > MAP_CAP - hint_room:
            break
        shown.append(line)
    print("\n".join(shown))
    if len(shown) < len(lines):
        print(f"... map truncated at {MAP_CAP // 1024} KB ({len(shown)} of {len(lines)} lines): "
              f"use --verbose for the full outline, or dev.py grep 'name'")
    return status


def _print_map(a: argparse.Namespace) -> int:
    path = (ROOT / a.file) if not Path(a.file).is_absolute() else Path(a.file)
    if not path.exists():
        print("no such file:", a.file)
        return 1
    text = path.read_text(encoding="utf-8", errors="replace")
    lines = text.split("\n")
    longest = max((len(l) for l in lines), default=0)
    r = rel(path) if path.is_relative_to(ROOT) else str(path)
    print(f"{r}: {len(lines)} lines, {len(text)} chars (~{len(text) // 4} tokens), longest line {longest}")
    if r in DATA_FILES or (longest > 5000 and path.suffix in (".js", ".mjs", ".cjs")):
        for i, l in enumerate(lines, 1):
            m = re.match(r"^\s*(?:const|let|var|window\.)\s*([\w$.]+)\s*=", l)
            if m:
                print(f"{i:>6}  {m.group(1)} = <{len(l)} chars>")
        print("data file: do not read or grep it; reference the names above.")
        return 0
    suffix = path.suffix
    if suffix == ".md":
        pat = re.compile(r"^(#{1,4} .*)$")
    elif suffix == ".py":
        pat = re.compile(r"^(\s{0,8}(?:class|(?:async )?def) \w+)")
    elif suffix == ".html":
        pat = re.compile(r"^(\s*/\*.{3,90}\*/|\s*<(?:script|style|section|div id=|canvas|template)[^>]{0,90}>?)")
    elif suffix in (".js", ".mjs", ".cjs"):
        pat = re.compile(r"^(\s{0,4}// ?(?:-{3,}|={3,}).*|\s{0,2}(?:async\s+)?function\s*\*?\s*[\w$]+|"
                         r"(?:const|let|var)\s+[A-Z_$][\w$]*\s*=|test\((['\"`]).*?\2|"
                         r"\s{0,2}describe\(.*|<(?:script|style|section|div id=)[^>]*>)")
    else:
        pat = re.compile(r"^(\S.*)$")
    heading = re.compile(r"^\s*// ?(?:-{3,}|={3,})\s*(.*?)\s*[-=]*\s*$")
    current: list[str] = []
    cur_head = ""

    headings_only = getattr(a, "headings_only", False)

    def flush() -> None:
        if headings_only:  # dense fallback: line, heading, how many names it holds
            if cur_head.strip():
                line_no, title = cur_head.split("## ", 1)
                print(f"{line_no.strip():>5} {title.rstrip(': ')[:44]}" + (f" ({len(current)})" if current else ""))
        elif current or cur_head.strip():
            print((cur_head or "        ") + " ".join(current))

    if a.verbose or suffix not in (".js", ".mjs", ".cjs"):
        for i, l in enumerate(lines, 1):
            if len(l) > 2000:
                print(f"{i:>6}  <{len(l)} chars of inline data - do not print this line>")
                continue
            m = pat.match(l)
            if m:
                print(f"{i:>6}  {m.group(1).strip()[:110]}")
        return 0
    # Compact JS view: one line per section, function names with their line numbers.
    fn = re.compile(r"^\s{0,2}(?:async\s+)?function\s*\*?\s*([\w$]+)|^(?:const|let|var)\s+([A-Z_$][\w$]*)\s*=|^test\((['\"`])(.*?)\3")
    for i, l in enumerate(lines, 1):
        h = heading.match(l)
        if h and h.group(1):
            flush()
            current = []
            cur_head = f"{i:>6}  ## {h.group(1)[:80]}: "
            continue
        m = fn.match(l)
        if m:
            name = m.group(1) or m.group(2) or ("test '" + m.group(4)[:70] + "'")
            if m.group(4) is not None:
                flush()
                current = []
                cur_head = ""
                print(f"{i:>6}  {name}")
            elif not name.startswith("_") or a.private:
                current.append(f"{name}:{i}")
    flush()
    return 0


CARD_HEAD = re.compile(r"^#### ([A-Z]+\d*-\d+)\b")


def card_id(arg: str) -> str:
    """Normalise 's5-2' / 'S5-02' to 'S5-02'."""
    m = re.fullmatch(r"([A-Za-z]+\d*)-(\d+)", arg.strip())
    return f"{m.group(1).upper()}-{int(m.group(2)):02d}" if m else arg.strip()


def cmd_card(a: argparse.Namespace) -> int:
    """Print one roadmap card: its `#### ID` heading up to the next heading of level 1-4."""
    lines = (ROOT / "ROADMAP.md").read_text(encoding="utf-8").split("\n")
    want = card_id(a.id)
    ids = [m.group(1) for m in map(CARD_HEAD.match, lines) if m]
    start = next((i for i, l in enumerate(lines) if (m := CARD_HEAD.match(l)) and m.group(1) == want), None)
    if start is None:
        print(f"no card {want} in ROADMAP.md. Valid IDs: {' '.join(ids)}", file=sys.stderr)
        return 1
    end = next((i for i in range(start + 1, len(lines)) if re.match(r"^#{1,4} ", lines[i])), len(lines))
    while end > start + 1 and lines[end - 1].strip() in ("", "---"):
        end -= 1
    print(f"ROADMAP.md:{start + 1}-{end}", file=sys.stderr)
    print("\n".join(lines[start:end]))
    return 0


def cmd_grep(a: argparse.Namespace) -> int:
    paths = a.paths or ["src", "tests", "scripts", "tools"]
    args = ["grep", "-n", "-I", "--no-color", "-E"]
    if a.ignore_case:
        args.append("-i")
    args += ["-e", a.pattern, "--", *paths, *GREP_EXCLUDES]
    out = git(*args).rstrip("\n")
    if not out:
        print("no matches")
        return 1
    rows = out.split("\n")
    for r in rows[:a.max]:
        print(r if len(r) <= a.width else r[:a.width] + " …")
    if len(rows) > a.max:
        print(f"... {len(rows) - a.max} more matches (narrow the pattern or pass paths)")
    return 0


def cmd_snapshots(a: argparse.Namespace) -> int:
    snaps = sorted(ROOT.glob("Operation Blackout v*.html"))
    total = sum(p.stat().st_size for p in snaps)
    print(f"{len(snaps)} versioned copies in the repo root, {total / 1e6:.1f} MB "
          "(gitignored; every version can be rebuilt from git history)")
    if not a.move_to:
        for p in snaps[:5]:
            print("  ", p.name)
        if len(snaps) > 5:
            print("   ...")
        return 0
    dest = Path(a.move_to).expanduser().resolve()
    if dest == ROOT or ROOT in dest.parents:
        print("refusing: destination must be outside the repository so tools stop scanning it")
        return 1
    dest.mkdir(parents=True, exist_ok=True)
    moved = skipped = 0
    for p in snaps:
        target = dest / p.name
        if target.exists():
            print("skip (exists):", target)
            skipped += 1
            continue
        shutil.move(str(p), str(target))
        moved += 1
    print(f"moved {moved} files to {dest}" + (f", skipped {skipped} already there" if skipped else ""))
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("test", help="run tests affected by the current change")
    t.add_argument("paths", nargs="*", help="treat these files as changed instead of using git")
    t.add_argument("--all", action="store_true", help="every quick JS + Python suite (CI fast lane)")
    t.add_argument("--list", action="store_true", help="print the plan, run nothing")
    t.add_argument("--base", help="diff base ref (default: merge-base with origin/master)")
    t.set_defaults(fn=cmd_test)
    g = sub.add_parser("gate", help="build + ship gates, quiet")
    g.add_argument("--full", action="store_true", help="also every quick suite (= CI fast lane)")
    g.set_defaults(fn=cmd_gate)
    m = sub.add_parser("map", help="outline a file without reading it")
    m.add_argument("file")
    m.add_argument("-v", "--verbose", action="store_true", help="one line per declaration")
    m.add_argument("--private", action="store_true", help="also list _private names")
    m.set_defaults(fn=cmd_map)
    c = sub.add_parser("card", help="print one ROADMAP.md card, e.g. S5-02")
    c.add_argument("id")
    c.set_defaults(fn=cmd_card)
    r = sub.add_parser("grep", help="git grep code, skipping data blobs, lines cut")
    r.add_argument("pattern")
    r.add_argument("paths", nargs="*")
    r.add_argument("-i", "--ignore-case", action="store_true")
    r.add_argument("--max", type=int, default=60)
    r.add_argument("--width", type=int, default=180)
    r.set_defaults(fn=cmd_grep)
    s = sub.add_parser("snapshots", help="list or move versioned HTML copies out of the repo")
    s.add_argument("--move-to", metavar="DIR", help="move them to DIR (outside the repo); never deletes")
    s.set_defaults(fn=cmd_snapshots)
    a = ap.parse_args()
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
