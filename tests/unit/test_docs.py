"""The documentation is complete: every function is explained, every setting and address is in its
guide, and no link is broken."""
import ast
import re

import pytest
from conftest import ROOT

import server
from backend.settings import DEFAULTS

PYTHON = [*ROOT.glob("*.py"), *ROOT.glob("backend/**/*.py"), *ROOT.glob("dev/*.py"), *ROOT.glob("tests/**/*.py")]
SCRIPTS = [*ROOT.glob("extension/*.js"), *ROOT.glob("extension/p*/*.js"), *ROOT.glob("extension/shared/*.js"),
           *ROOT.glob("web/src/panel/*.tsx")]
GUIDES = [ROOT / "README.md", ROOT / "CLAUDE.md", *ROOT.glob("docs/*.md")]
FUNCTION = re.compile(r"^ *(?:export )?(?:async )?function (\w+)|^export const (\w+) = (?:async )?\(")


def name_of(path):
    return str(path.relative_to(ROOT))


@pytest.mark.parametrize("path", PYTHON, ids=name_of)
def test_python_is_explained(path):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    assert ast.get_docstring(tree), "The file does not say what it is for"
    # Tests have names that say what they check. Docstrings in replies.py would be sent to the model.
    if path.is_relative_to(ROOT / "tests") or path.name == "replies.py":
        return
    kinds = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
    assert [n.name for n in ast.walk(tree) if isinstance(n, kinds) and not ast.get_docstring(n)] == []


@pytest.mark.parametrize("path", SCRIPTS, ids=name_of)
def test_scripts_are_explained(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    assert lines[0].startswith("//"), "The file does not say what it is for"
    missing = [found[1] or found[2] for before, line in zip(["", *lines], lines)
               if (found := FUNCTION.match(line)) and not before.strip().startswith(("//", "/**"))]
    assert missing == []


def test_every_file_is_in_a_guide():
    text = "\n".join(p.read_text(encoding="utf-8") for p in GUIDES)
    files = [*ROOT.glob("backend/**/*.py"), *ROOT.glob("backend/data/*"), *ROOT.glob("dev/*.py"), *ROOT.glob("dev/pages/*"),
             *SCRIPTS, *ROOT.glob("tests/**/*.py"), *ROOT.glob("tests/data/*")]
    assert [p.name for p in files if p.name not in ("__init__.py",) and p.name not in text] == []


def test_every_setting_is_explained():
    guide = (ROOT / "docs/settings.md").read_text(encoding="utf-8")
    config = (ROOT / "applyporter.config").read_text(encoding="utf-8")
    for section, names in DEFAULTS.items():
        assert f"[{section}]" in config and f"`[{section}]`" in guide
        for name in names:
            assert f"`{name}`" in guide, name
            before = re.search(rf"^(.*)\n{name} =", config, re.M)
            assert before, f"{name} is not in applyporter.config"


def test_every_address_is_explained():
    guide = (ROOT / "docs/api.md").read_text(encoding="utf-8")
    addresses = [f"{method.upper()} {path}" for path, methods in server.app.openapi()["paths"].items() for method in methods]
    assert len(addresses) >= 25 and [a for a in addresses if a not in guide] == []


@pytest.mark.parametrize("path", GUIDES, ids=name_of)
def test_links_work(path):
    text = path.read_text(encoding="utf-8")
    for link in re.findall(r"\]\(([^)\s]+)\)", text):
        if link.startswith("http"):
            continue
        file, _, heading = link.partition("#")
        target = (path.parent / file).resolve() if file else path
        assert target.exists(), link
        if heading:
            titles = re.findall(r"^#+ (.+)$", target.read_text(encoding="utf-8"), re.M)
            assert heading in [re.sub(r"[^\w\- ]", "", t.lower()).replace(" ", "-") for t in titles], link
