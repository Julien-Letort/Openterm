"""Un changement de mot de passe ferme les sessions ouvertes avant lui, sur tous les appareils.

Il se fait sur la page d'Auth0, qui nous prévient ensuite : l'Action deploy/auth0-password-changed.js appelle PATH, en signant
sa demande avec le secret de l'application. La date est gardée avec le compte (preferences.Store), et en mémoire pour ne pas
lire la base à chaque requête : il n'y a qu'un processus. On la relit à l'ouverture du site.

Si la base ne répond pas, la dernière date connue sert : une panne ne déconnecte personne."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
from collections.abc import Mapping
from typing import Any

from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import Response

import account
import preferences

PATH = "/auth/password-changed"
BYTES = 2000  # une demande tient en une centaine d'octets

log = logging.getLogger("uvicorn.error")


def signature(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), b"password-changed." + body, hashlib.sha256).hexdigest()


class PasswordChanges:
    def __init__(self) -> None:
        self.known: dict[str, float] = {}  # date du dernier changement, 0 si aucun

    async def ended(self, session: Mapping[str, Any], opening: bool) -> bool:
        """Vrai si le mot de passe a changé après l'ouverture de cette session. `opening` : la personne ouvre le site."""
        user = session["user"]
        if not preferences.store or not account.has_password(user):
            return False
        if opening or user["id"] not in self.known:
            await run_in_threadpool(self._read, user["id"])
        return self.known[user["id"]] > session.get("since", 0)

    def _read(self, user_id: str) -> None:
        try:
            saved = preferences.store.password_changed_at(user_id)
        except Exception as exc:
            log.warning("Date du mot de passe illisible : %s", type(exc).__name__)
            saved = 0.0
        self.known[user_id] = max(saved, self.known.get(user_id, 0.0))

    def _record(self, user_id: str, at: float) -> bool:
        self.known[user_id] = at = max(at, self.known.get(user_id, 0.0))
        if not preferences.store:
            return False
        try:
            preferences.store.save_password_change(user_id, at)
        except Exception as exc:
            log.error("Changement de mot de passe non enregistré : %s", type(exc).__name__)
            return False
        return True

    async def respond(self, request: Request, secret: str) -> Response:
        """Réponse à PATH, que seule l'Action d'Auth0 sait signer."""
        body = b""
        async for part in request.stream():
            body += part
            if len(body) > BYTES:
                return Response(status_code=413)
        if not hmac.compare_digest(signature(secret, body).encode(),
                                   request.headers.get("x-signature", "").encode("latin-1", "replace")):
            return Response(status_code=401)
        try:
            asked = json.loads(body)
            user_id, at = asked["user_id"], min(float(asked["at"]), time.time())  # une date à venir bloquerait la connexion
        except (KeyError, TypeError, ValueError):
            return Response(status_code=400)
        if not isinstance(user_id, str) or not account.has_password({"id": user_id}) or not at > 0:
            return Response(status_code=400)
        saved = await run_in_threadpool(self._record, user_id, at)
        return Response(status_code=204 if saved else 503)  # 503 : l'Action recommence


changes = PasswordChanges()
