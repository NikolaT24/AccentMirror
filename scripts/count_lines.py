"""Count source lines in a checked-out AccentMirror tree. No dependencies."""
import ast
from collections import Counter
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SUFFIXES = {".py", ".sh", ".yml", ".yaml", ".cmd", ".js", ".mjs", ".css", ".html"}
CATEGORIES = ("App", "Tests", "Tools and CI", "Bundled libraries")


def category(name):
    if name.startswith(("scripts/openvoice/openvoice/", "dist/engine/")):
        return "Bundled libraries"
    if name.startswith(("tests/", "local/test_", "local/verify_", "local/check_")):
        return "Tests"
    if name.startswith(("scripts/", ".github/")) or name == "local/render_fixtures.py":
        return "Tools and CI"
    return "App"


def docstrings(text):
    lines = set()
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            if ast.get_docstring(node, clean=False) is not None:
                doc = node.body[0]
                lines.update(range(doc.lineno, doc.end_lineno + 1))
    return lines


def count(path):
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    ext = path.suffix
    docs = docstrings(text) if ext == ".py" else set()
    prefix = {".py": "#", ".sh": "#", ".yml": "#", ".yaml": "#",
              ".js": "//", ".mjs": "//"}.get(ext)
    block = {"." + k: ("/*", "*/") for k in ("js", "mjs", "css")}
    block[".html"] = ("<!--", "-->")
    inside = False
    source = 0
    for i, line in enumerate(lines, 1):
        s = line.strip()
        if ext in block:
            start, end = block[ext]
            while s and (inside or s.startswith(start)):
                _, close, tail = s.partition(end)
                inside = not close
                s = tail.strip()
        if not s or i in docs or (prefix and s.startswith(prefix)):
            continue
        if ext == ".cmd" and re.match(r"(?i)^(?:rem\b|::)", s):
            continue
        source += 1
    return Counter(files=1, physical=len(lines), source=source)


def main():
    totals = {key: Counter() for key in CATEGORIES}
    for folder in (".github", "dist", "local", "scripts", "tests"):
        for path in sorted((ROOT / folder).rglob("*")):
            name = path.relative_to(ROOT).as_posix()
            if path.suffix not in SUFFIXES or not path.is_file() or path.is_symlink():
                continue
            if name.startswith(("local/out/", "local/models/")):
                continue
            counts = count(path)
            totals[category(name)] += counts
            if "--files" in sys.argv:
                print(f"{counts['source']:6}  {name}")
    totals["Project total"] = sum((totals[key] for key in CATEGORIES[:3]), Counter())
    print(f"{'Category':20} {'Files':>6} {'Physical':>10} {'Source':>8}")
    for name, row in totals.items():
        print(f"{name:20} {row['files']:6} {row['physical']:10} {row['source']:8}")


if __name__ == "__main__":
    main()
