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

from starlette.datastructures import MutableHeaders
from starlette.middleware.gzip import GZipMiddleware
from starlette.responses import PlainTextResponse, RedirectResponse, Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

import app as api

DIST = Path(os.environ.get("OPENTERM_DIST", Path(__file__).resolve().parent.parent / "frontend" / "dist"))
USER = os.environ.get("OPENTERM_USER") or "openterm"
# Un secret créé avec « echo » se termine par un retour à la ligne, impossible à saisir au clavier.
PASSWORD = os.environ.get("OPENTERM_PASSWORD", "").strip("\r\n")
# Adresse publique du site, par exemple « tradingdata.fr ». Vide en local et sur les aperçus.
DOMAIN = os.environ.get("OPENTERM_DOMAIN", "").strip().lower()

if not PASSWORD:
    raise RuntimeError("OPENTERM_PASSWORD est vide : refus de démarrer sans mot de passe.")
if api.MODE == "live" and api.live is None:
    raise RuntimeError("TERMINAL_DATA=live, mais yfinance n'a pas pu être chargé.")


class BasicAuth:
    """Exige le mot de passe pour toutes les requêtes : interface, API et documentation."""

    def __init__(self, app: ASGIApp, user: str, password: str) -> None:
        self.app = app
        self.expected = f"{user}:{password}".encode()

    def allowed(self, scope: Scope) -> bool:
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
            denied = PlainTextResponse("Authentification requise", status_code=401, headers={
                "WWW-Authenticate": 'Basic realm="OpenTerm", charset="UTF-8"',
                "Cache-Control": "no-store",
            })
            await denied(scope, receive, send)
            return
        await self.app(scope, receive, send)


class PublicAddress:
    """Ramène www et http vers https://DOMAIN. Sans domaine, demande aux moteurs de recherche d'ignorer le site."""

    def __init__(self, app: ASGIApp, domain: str) -> None:
        self.app = app
        self.domain = domain

    def moved(self, scope: Scope) -> bool:
        headers = dict(scope["headers"])
        host = headers.get(b"host", b"").decode("latin-1").lower().partition(":")[0]
        # Cloud Run reçoit le HTTPS et transmet la requête en HTTP, avec le protocole d'origine dans cet en-tête.
        insecure = headers.get(b"x-forwarded-proto", b"").lower() == b"http"
        return host == f"www.{self.domain}" or (host == self.domain and insecure)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if self.domain:
            if self.moved(scope):
                path = scope.get("raw_path", scope["path"].encode()).partition(b"?")[0].decode("latin-1")
                query = scope["query_string"].decode("latin-1")
                url = f"https://{self.domain}{path}" + (f"?{query}" if query else "")
                await RedirectResponse(url, status_code=308)(scope, receive, send)
                return
            await self.app(scope, receive, send)
            return

        async def send_noindex(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["X-Robots-Tag"] = "noindex"
            await send(message)

        await self.app(scope, receive, send_noindex)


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
app.add_middleware(BasicAuth, user=USER, password=PASSWORD)
# Ajouté en dernier, donc exécuté en premier : on change d'adresse avant de demander le mot de passe.
app.add_middleware(PublicAddress, domain=DOMAIN)
