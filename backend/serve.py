"""Point d'entrée du déploiement : l'API et l'interface compilée, derrière un mot de passe.

    uvicorn serve:app        (depuis backend/, après « npm run build » dans frontend/)

En local, start.py lance directement app.py, sans mot de passe et sur 127.0.0.1 uniquement.
"""

from __future__ import annotations

import base64
import binascii
import os
import secrets
from pathlib import Path

from starlette.middleware.gzip import GZipMiddleware
from starlette.responses import HTMLResponse, Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Receive, Scope, Send

import app as api

DIST = Path(os.environ.get("OPENTERM_DIST", Path(__file__).resolve().parent.parent / "frontend" / "dist"))
USER = os.environ.get("OPENTERM_USER") or "openterm"
# Un secret créé avec « echo » se termine par un retour à la ligne, impossible à saisir au clavier.
PASSWORD = os.environ.get("OPENTERM_PASSWORD", "").strip("\r\n")

# Seuls fichiers lisibles sans mot de passe. Comparaison exacte : aucun autre chemin n'est ouvert.
PUBLIC = frozenset({"/confidentialite.html", "/privacy.html", "/privacidad.html", "/legal.css"})
# Affiché si l'on annule la saisie du mot de passe.
DENIED = """<!doctype html><html lang="fr"><meta charset="utf-8"><title>Authentification requise</title>
<p>Authentification requise · Sign-in required · Autenticación obligatoria</p>
<p><a href="/confidentialite.html">Politique de confidentialité</a> ·
<a href="/privacy.html" lang="en">Privacy policy</a> ·
<a href="/privacidad.html" lang="es">Política de privacidad</a></p></html>"""

if not PASSWORD:
    raise RuntimeError("OPENTERM_PASSWORD est vide : refus de démarrer sans mot de passe.")
if api.MODE == "live" and api.live is None:
    raise RuntimeError("TERMINAL_DATA=live, mais yfinance n'a pas pu être chargé.")


class BasicAuth:
    """Exige le mot de passe pour toutes les requêtes (interface, API, documentation), sauf les fichiers PUBLIC."""

    def __init__(self, app: ASGIApp, user: str, password: str) -> None:
        self.app = app
        self.expected = f"{user}:{password}".encode()

    def allowed(self, scope: Scope) -> bool:
        if scope["path"] in PUBLIC and scope["method"] in ("GET", "HEAD"):
            return True
        header = dict(scope["headers"]).get(b"authorization", b"")
        scheme, _, token = header.partition(b" ")
        if scheme.lower() != b"basic":
            return False
        try:
            given = base64.b64decode(token.strip(), validate=True)
        except (binascii.Error, ValueError):
            return False
        return secrets.compare_digest(given, self.expected)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and not self.allowed(scope):
            denied = HTMLResponse(DENIED, status_code=401, headers={
                "WWW-Authenticate": 'Basic realm="OpenTerm", charset="UTF-8"',
                "Cache-Control": "no-store",
            })
            await denied(scope, receive, send)
            return
        await self.app(scope, receive, send)


class Interface(StaticFiles):
    """Les fichiers de assets/ ont un nom unique par version ; les autres sont toujours revalidés."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        fixed = Path(path).parts[:1] == ("assets",)
        response.headers["Cache-Control"] = "private, max-age=31536000, immutable" if fixed else "no-cache"
        return response


app = api.app
app.mount("/", Interface(directory=DIST, html=True), name="interface")
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(BasicAuth, user=USER, password=PASSWORD)  # ajouté en dernier : exécuté en premier
