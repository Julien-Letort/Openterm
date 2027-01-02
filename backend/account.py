"""Gestion d'un compte : changer le nom ou le mot de passe, et supprimer le compte.

Les mots de passe restent chez Auth0, qui envoie un lien pour en choisir un autre. Un compte Google n'a rien de tout cela
ici : son nom vient de Google à chaque connexion.

L'adresse ne se change pas ici : Auth0 la remplace avant qu'elle soit confirmée. Après une faute de frappe, une autre
personne pourrait donc demander un nouveau mot de passe et prendre le compte. Il faudrait confirmer d'abord.

Suppression : les données dans Firestore, puis la personne chez Auth0. Ordre, choisi pour qu'une panne au milieu se rattrape en recommençant :
1. noter la suppression : dès lors, les sessions déjà ouvertes, même sur un autre appareil, ne peuvent plus rien écrire ;
2. effacer les données ;
3. supprimer la personne chez Auth0. En dernier : sans ce compte, elle ne pourrait plus se connecter pour recommencer ;
4. effacer encore les données, si un autre appareil enregistrait juste avant l'étape 1.
Chaque étape peut être refaite sans dommage. Tout échec lève Failed : on n'annonce la suppression que si tout a réussi.

Un module dont les données sont sous users/{identifiant} n'a rien à faire. Pour des données rangées ailleurs :

    @account.erases
    def erase_reports(user_id: str) -> None: ...      # lève une exception si tout n'est pas effacé ; peut être rappelée

Et avant toute lecture ou écriture au nom d'une personne : account.signed_in(request). Dans une
transaction qui écrit : account.still_exists(request).

Auth0 : une application « Machine to Machine » qui a les droits de MANAGEMENT_SCOPES, dans les variables
AUTH0_MANAGEMENT_*. Sans elles, le site marche et le profil dit d'écrire à l'adresse de contact. Jamais celles de la
production sur les aperçus : le code d'une pull request pourrait y supprimer n'importe qui.
"""

from __future__ import annotations

import hashlib
import logging
import os
import time
from collections.abc import Callable, Mapping
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

import httpx2
from starlette.requests import Request

import auth
import preferences
from errors import http_error

MANAGEMENT_SCOPES = ("delete:users", "update:users")
SECONDS = 15  # par appel à Auth0, ou par lot effacé dans Firestore
BATCH = 400  # Firestore accepte 500 écritures à la fois

log = logging.getLogger("uvicorn.error")


class Failed(Exception):
    """L'opération n'a pas abouti, ou on ne sait pas si elle a abouti."""


class Passwords:
    """Demande à Auth0 d'envoyer un lien pour changer de mot de passe, comme « Mot de passe oublié » sur sa page. Sans
    secret : cette adresse est publique. `connection` est la base de comptes d'Auth0 (Authentication → Database)."""

    def __init__(self, domain: str, client_id: str, connection: str, **client_kwargs: Any) -> None:
        self.url = f"https://{domain}/dbconnections/change_password"
        self.body = {"client_id": client_id, "connection": connection}
        self.client_kwargs = client_kwargs

    def send_link(self, email: str) -> None:
        try:
            with httpx2.Client(timeout=SECONDS, **self.client_kwargs) as client:
                response = client.post(self.url, json={**self.body, "email": email})
        except Exception as exc:
            raise Failed(type(exc).__name__) from None
        if response.status_code != 200:
            raise Failed(f"HTTP {response.status_code}")


class Management:
    """Management API d'Auth0. `domain` est l'adresse d'origine du tenant (*.auth0.com), pas le domaine personnalisé : elle
    sert d'identifiant à l'API, et un jeton n'est accepté que sur le domaine qui l'a donné."""

    def __init__(self, domain: str, client_id: str, client_secret: str, sign_in_client: str = "",
                 **client_kwargs: Any) -> None:
        self.url = f"https://{domain}"
        self.sign_in_client = sign_in_client  # Auth0 écrit au nom de cette application
        self.credentials = {"grant_type": "client_credentials", "client_id": client_id, "client_secret": client_secret,
                            "audience": f"{self.url}/api/v2/"}
        self.client_kwargs = client_kwargs

    def _call(self, method: str, path: str, accepted: tuple[int, ...], **request: Any) -> int:
        """Appelle `path` et rend le code de la réponse, qui doit être dans `accepted`."""
        try:
            with httpx2.Client(timeout=SECONDS, **self.client_kwargs) as client:
                token = client.post(f"{self.url}/oauth/token", data=self.credentials).raise_for_status().json()
                response = client.request(
                    method, f"{self.url}/api/v2/{path}",
                    headers={"Authorization": f"Bearer {token['access_token']}"}, **request)
        except httpx2.HTTPStatusError as exc:
            raise Failed(f"jeton refusé, HTTP {exc.response.status_code}") from None
        except Exception as exc:  # sans le détail : il contient l'adresse, donc l'identifiant de la personne
            raise Failed(type(exc).__name__) from None
        if response.status_code not in accepted:
            raise Failed(f"HTTP {response.status_code}")
        return response.status_code

    def _user(self, method: str, user_id: str, accepted: tuple[int, ...], **request: Any) -> int:
        return self._call(method, f"users/{quote(user_id, safe='')}", accepted, **request)

    def send_confirmation(self, user_id: str) -> None:
        """Envoie à nouveau le lien qui confirme l'adresse. Auth0 l'enverra un peu plus tard : c'est une tâche."""
        self._call("POST", "jobs/verification-email", (201,),
                   json={"user_id": user_id, **({"client_id": self.sign_in_client} if self.sign_in_client else {})})

    def delete(self, user_id: str) -> None:
        self._user("DELETE", user_id, (204, 404))  # 404 : déjà supprimé, lors d'un premier essai

    def rename(self, user_id: str, name: str) -> None:
        self._user("PATCH", user_id, (200,), json={"name": name})


class Data:
    """Ce que la base garde pour chaque personne, et la trace des suppressions récentes : deleted/{empreinte de
    l'identifiant} = {"at": date, "expires": date}. Firestore l'efface ensuite (règle posée par deploy/setup-gcp.sh)."""

    def __init__(self, store: preferences.Store) -> None:
        self.store = store

    def _trace(self, user_id: str) -> Any:
        return self.store.client.collection("deleted").document(hashlib.sha256(user_id.encode()).hexdigest())

    def mark(self, user_id: str) -> None:
        now = datetime.now(timezone.utc)
        self._trace(user_id).set({"at": now, "expires": now + timedelta(seconds=auth.SESSION_SECONDS)},
                                 **self.store.limits)

    def deleted_at(self, user_id: str, transaction: Any = None) -> float | None:
        saved = self._trace(user_id).get(transaction=transaction, **self.store.limits).to_dict()
        return saved["at"].timestamp() if saved else None

    def erase(self, user_id: str) -> None:
        """Efface le document de la personne et tout ce qui est dessous : Firestore ne supprime pas les sous-collections
        avec leur document."""
        limits = {**self.store.limits, "timeout": SECONDS}  # personne n'attend l'ouverture du site
        batch, size = self.store.client.batch(), 0

        def remove(document: Any) -> None:
            nonlocal batch, size
            for collection in document.collections(**limits):
                for child in collection.list_documents(page_size=BATCH, **limits):
                    remove(child)
            batch.delete(document)
            size += 1
            if size == BATCH:
                batch.commit(**limits)
                batch, size = self.store.client.batch(), 0

        remove(self.store.document(user_id))
        if size:
            batch.commit(**limits)


def _management() -> Management | None:
    domain, client_id, secret = (os.environ.get(f"AUTH0_MANAGEMENT_{name}", "").strip()
                                 for name in ("DOMAIN", "CLIENT_ID", "CLIENT_SECRET"))
    if not client_id and not secret:
        return None
    if not (domain and client_id and secret):
        raise RuntimeError("AUTH0_MANAGEMENT_DOMAIN, AUTH0_MANAGEMENT_CLIENT_ID et AUTH0_MANAGEMENT_CLIENT_SECRET "
                           "vont ensemble : il en manque.")
    return Management(domain, client_id, secret, os.environ.get("AUTH0_CLIENT_ID", "").strip())


def _passwords() -> Passwords | None:
    domain, client_id = (os.environ.get(f"AUTH0_{name}", "").strip() for name in ("DOMAIN", "CLIENT_ID"))
    connection = os.environ.get("AUTH0_CONNECTION", "").strip() or "Username-Password-Authentication"
    return Passwords(domain, client_id, connection) if domain and client_id else None


management = _management()
passwords = _passwords()
data = Data(preferences.store) if preferences.store else None
_erasers: list[Callable[[str], None]] = []


def erases(function: Callable[[str], None]) -> Callable[[str], None]:
    """Déclare une fonction qui efface les données d'une personne rangées hors de users/{identifiant}."""
    _erasers.append(function)
    return function


def has_password(user: Mapping[str, Any]) -> bool:
    """Compte créé avec une adresse et un mot de passe. « google-oauth2|… » vient de Google."""
    return user["id"].startswith("auth0|")


def can_edit(user: Mapping[str, Any]) -> bool:
    return bool(management) and has_password(user)


def can_delete() -> bool:
    return bool(management and data)


def is_deleted(session: Mapping[str, Any]) -> bool:
    """Vrai si le compte a été supprimé après la connexion de cette session. Une personne qui revient avec le même compte
    Google a le même identifiant : sa nouvelle session est donc valable. Faux si la base ne répond pas."""
    if not data or not session.get("user"):
        return False
    try:
        deleted = data.deleted_at(session["user"]["id"])
    except Exception as exc:
        log.warning("Suppressions illisibles : %s", type(exc).__name__)
        return False
    return _ends(session, deleted)


def _ends(session: Mapping[str, Any], deleted: float | None) -> bool:
    return deleted is not None and deleted >= session.get("since", 0)  # sans date : session d'avant cette règle


def signed_in(request: Request) -> dict:
    """Personne connectée. À appeler avant d'écrire en son nom : refuse la session d'un compte supprimé."""
    session = request.scope.get("session", {})
    if is_deleted(session):
        session.clear()
    if not session.get("user"):
        raise http_error(401, "signed_out")
    return session["user"]


def still_exists(request: Request) -> Callable[[Any], None]:
    """Vérification à faire en premier dans la transaction Firestore qui écrit. Après signed_in, le compte peut être supprimé
    avant que l'écriture n'arrive : elle recréerait des données que plus rien n'effacerait."""
    session = dict(request.scope.get("session", {}))

    def check(transaction: Any) -> None:
        if data and _ends(session, data.deleted_at(session["user"]["id"], transaction)):
            raise http_error(401, "signed_out")

    return check


def recently_confirmed(session: Mapping[str, Any]) -> bool:
    """Vrai si la personne vient de s'identifier chez Auth0 : un appareil laissé ouvert ou un cookie volé ne suffit pas."""
    return time.time() - session.get("confirmed", 0) < auth.CONFIRMED_SECONDS


def delete(user_id: str) -> None:
    """Supprime le compte et toutes ses données, ou lève Failed ; il faut alors recommencer."""
    if not management or not data:
        raise Failed("non configuré")

    def erase() -> None:
        for function in (*_erasers, data.erase):
            function(user_id)

    for name, step in (("trace", lambda: data.mark(user_id)), ("données", erase),
                       ("Auth0", lambda: management.delete(user_id)), ("données, second passage", erase)):
        try:
            step()
        except Exception as exc:
            reason = str(exc) if isinstance(exc, Failed) else type(exc).__name__
            log.error("Suppression d'un compte interrompue (%s) : %s", name, reason)
            raise Failed(name) from None
