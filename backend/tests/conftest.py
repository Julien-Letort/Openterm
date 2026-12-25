import os
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

# Lu à l'import de serve.py : une interface factice et des données simulées, sans réseau.
dist = Path(tempfile.mkdtemp())
(dist / "assets").mkdir()
(dist / "index.html").write_text("<title>OpenTerm</title>", encoding="utf-8")
(dist / "assets" / "index-abc.js").write_text("// js", encoding="utf-8")
os.environ.update(TERMINAL_DATA="mock", OPENTERM_USER="testeur", OPENTERM_PASSWORD="clé:secrète\n",
                  OPENTERM_DIST=str(dist))
