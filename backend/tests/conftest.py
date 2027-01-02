import os
import shutil
import sys
import tempfile
from datetime import date
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

# Lu à l'import de serve.py : une interface factice et des données simulées, sans réseau.
dist = Path(tempfile.mkdtemp())
(dist / "assets").mkdir()
(dist / "index.html").write_text("<title>tradingdata.fr</title>", encoding="utf-8")
for pattern in ("terms.*", "confidentialite.html", "privacy.html", "privacidad.html",
                "mentions-legales.html", "legal-notice.html", "aviso-legal.html", "legal.css", "home*",
                "logo.svg", "favicon.svg", "*.png", "manifest.webmanifest"):
    for file in (BACKEND.parent / "frontend" / "public").glob(pattern):
        shutil.copy(file, dist)
(dist / "assets" / "index-abc.js").write_text("// js", encoding="utf-8")
# La démo telle que Vite l'écrit : les fichiers qu'elle charge sont dans sa page.
(dist / "demo.html").write_text((BACKEND.parent / "frontend" / "demo.html").read_text(encoding="utf-8").replace(
    "/src/demo/main.tsx", "/assets/demo-abc.js"), encoding="utf-8")
(dist / "assets" / "demo-abc.js").write_text("// js", encoding="utf-8")
os.environ.update(TERMINAL_DATA="mock", OPENTERM_USER="testeur", OPENTERM_PASSWORD="clé:secrète\n",
                  OPENTERM_DIST=str(dist), OPENTERM_UNENCRYPTED="on")

import macro  # noqa: E402  (après le réglage de l'environnement)
import options  # noqa: E402
import screens  # noqa: E402


@pytest.fixture
def today(monkeypatch):
    """Fige « aujourd'hui » : today(2026, 3, 2)."""
    def freeze(*ymd: int) -> date:
        class Frozen(date):
            @classmethod
            def today(cls):
                return date(*ymd)

        for module in (macro, options, screens):
            monkeypatch.setattr(module, "date", Frozen)
        return date(*ymd)
    return freeze
