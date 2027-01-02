"""Frontières entre les modules : qui peut importer qui, et seulement par l'entrée du module."""

import ast

import pytest
from conftest import BACKEND

# Un module → les modules qu'il peut utiliser. Le risque et les impôts ne se connaissent pas.
MODULES = {"ledger": set(), "portfolio": {"ledger"}, "risk": {"ledger", "portfolio"}, "tax": {"ledger"},
           "trades": {"ledger", "portfolio"}}


def imported(source):
    """Noms complets importés, y compris dans une fonction. Un import relatif commence par « . »."""
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            name = "." * node.level + (node.module or "")
            yield name
            yield from (f"{name}.{alias.name}" for alias in node.names if name in MODULES)


def forbidden(module, source, files=()):
    """Imports interdits à `module` (None : le reste du serveur). `files` : (module, fichier) de chaque module."""
    found = []
    for name in imported(source):
        top, _, inside = name.partition(".")
        if name.startswith("."):
            found.append(name)  # un seul style d'import, pour que cette vérification voie tout
        elif top in MODULES and top != module:
            if (module and top not in MODULES[module]) or (top, inside.partition(".")[0]) in files:
                found.append(name)
    return found


def sources():
    found = []
    for path in sorted(BACKEND.rglob("*.py")):
        parts = path.relative_to(BACKEND).parts
        if parts[0] != "tests" and not any(p.startswith(".") for p in parts):
            found.append((path, parts[0] if parts[0] in MODULES else None))
    return found


FILES = {(module, path.stem) for path, module in sources() if module and path.stem != "__init__"}


@pytest.mark.parametrize("path, module", sources(), ids=lambda value: getattr(value, "name", value))
def test_modules_respect_their_boundaries(path, module):
    assert forbidden(module, path.read_text(encoding="utf-8"), FILES) == []


@pytest.mark.parametrize("module, line, refused", [
    ("tax", "from ledger import holdings", False),
    ("tax", "import ledger", False),
    (None, "import ledger", False),
    ("ledger", "from ledger.model import Kind", False),
    ("tax", "from ledger.model import Kind", True),
    ("tax", "from ledger import model", True),
    (None, "import ledger.model", True),
    ("tax", "import risk", True),
    ("risk", "def f():\n    from tax import x", True),
    ("ledger", "import portfolio", True),
    ("ledger", "from .model import Kind", True),
])
def test_the_check_itself(module, line, refused):
    assert bool(forbidden(module, line, FILES)) is refused


def test_modules_are_in_the_container():
    root = BACKEND.parent
    dockerfile, ignore = (root / "Dockerfile").read_text(), (root / ".dockerignore").read_text().splitlines()
    for module in MODULES:
        if (BACKEND / module).is_dir():
            assert f"COPY backend/{module}/ ./{module}/" in dockerfile and f"!backend/{module}/*.py" in ignore
