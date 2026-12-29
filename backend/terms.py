"""Acceptation des conditions d'utilisation : qui a accepté quelle version, et quand.

Demandée à la première connexion, puis à chaque version majeure (terms_text.py) ; jamais tant que le texte est un projet.
Chaque acceptation est un document Firestore, users/COMPTE/terms/MAJEURE, jamais modifié ensuite. Il contient la version
exacte et l'empreinte de la page acceptée, à comparer avec celles de la release GitHub.
"""

from __future__ import annotations

import logging
from typing import Any, Protocol
from urllib.parse import parse_qs

from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response

import account
import auth
import preferences
from terms_text import Document

PATH = "/auth/terms"

log = logging.getLogger("uvicorn.error")


class StoreError(Exception):
    """Firestore ne répond pas comme prévu."""


class Store(Protocol):
    def language(self, user: str) -> str | None: ...
    def accepted(self, user: str, major: str) -> bool: ...
    def accept(self, user: str, document: Document, lang: str) -> None: ...


class Firestore:
    """Même base et même dossier par personne que les préférences. Mais une panne n'est pas ignorée ici : sans réponse,
    on ne sait pas si la personne a accepté."""

    def __init__(self, store: preferences.Store) -> None:
        self.store = store

    def _acceptance(self, user: str, major: str) -> Any:
        return self.store.document(user).collection("terms").document(major)

    def language(self, user: str) -> str | None:
        saved = self.store.read(user)
        return saved.lang if saved else None

    def accepted(self, user: str, major: str) -> bool:
        try:
            return self._acceptance(user, major).get(**self.store.limits).exists
        except Exception as exc:
            raise StoreError(type(exc).__name__) from exc

    def accept(self, user: str, document: Document, lang: str) -> None:
        from google.api_core.exceptions import AlreadyExists
        from google.cloud.firestore import SERVER_TIMESTAMP

        try:
            self._acceptance(user, document.major).create(
                {"version": document.version, "accepted_at": SERVER_TIMESTAMP, "lang": lang,
                 "sha256": document.sha256(lang)}, **self.store.limits)
        except AlreadyExists:  # dans un autre onglet, par exemple : la première acceptation est gardée
            pass
        except Exception as exc:
            raise StoreError(type(exc).__name__) from exc


TEXTS = {
    "fr": {
        "title": "Conditions d'utilisation",
        "intro": "Pour utiliser tradingdata.fr, lisez et acceptez les conditions d'utilisation, version {version}. "
                 "Cet accord vous est demandé une fois, puis à chaque changement important.",
        "read": "Lire les conditions d'utilisation", "privacy": "Politique de confidentialité",
        "privacy_page": "/confidentialite.html",
        "check": "J'ai lu et j'accepte les conditions d'utilisation.", "submit": "Continuer",
        "decline": "Refuser et se déconnecter",
        "unchecked": "Cochez la case pour continuer.",
        "changed": "Les conditions viennent de changer. Lisez la nouvelle version.",
        "failed": "Votre accord n'a pas pu être enregistré. Réessayez dans un instant.",
    },
    "en": {
        "title": "Terms of use",
        "intro": "To use tradingdata.fr, read and accept the terms of use, version {version}. "
                 "You are asked once, then again after each significant change.",
        "read": "Read the terms of use", "privacy": "Privacy policy", "privacy_page": "/privacy.html",
        "check": "I have read and accept the terms of use.", "submit": "Continue",
        "decline": "Decline and sign out",
        "unchecked": "Tick the box to continue.",
        "changed": "The terms have just changed. Please read the new version.",
        "failed": "Your acceptance could not be recorded. Please try again in a moment.",
    },
    "es": {
        "title": "Condiciones de uso",
        "intro": "Para usar tradingdata.fr, lea y acepte las condiciones de uso, versión {version}. "
                 "Se le pide una vez y, después, con cada cambio importante.",
        "read": "Leer las condiciones de uso", "privacy": "Política de privacidad", "privacy_page": "/privacidad.html",
        "check": "He leído y acepto las condiciones de uso.", "submit": "Continuar",
        "decline": "Rechazar y cerrar sesión",
        "unchecked": "Marque la casilla para continuar.",
        "changed": "Las condiciones acaban de cambiar. Lea la nueva versión.",
        "failed": "No se ha podido registrar su aceptación. Inténtelo de nuevo en un momento.",
    },
}


def page(lang: str, version: str, notice: str = "", status: int = 200) -> HTMLResponse:
    text = TEXTS[lang]
    switch = "\n".join(
        f'<a href="{PATH}?lang={code}" lang="{code}"{" aria-current=\"page\"" if code == lang else ""}>{code.upper()}</a>'
        for code in auth.LANGUAGES)
    alert = f'<p class="draft" role="alert">{text[notice]}</p>' if notice else ""
    return HTMLResponse(f"""<!doctype html>
<html lang="{lang}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{text["title"]} · tradingdata.fr</title>
<link rel="stylesheet" href="/terms.css">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<header><img class="brand" src="/logo.svg" alt="tradingdata.fr"><nav>{switch}</nav></header>
<main>
{alert}
<h1>{text["title"]}</h1>
<p>{text["intro"].format(version=version)}</p>
<p><a href="/terms.{lang}.html" target="_blank" rel="noopener">{text["read"]}</a> ·
<a href="{text["privacy_page"]}" target="_blank" rel="noopener">{text["privacy"]}</a></p>
<form method="post" action="{PATH}?lang={lang}">
<input type="hidden" name="version" value="{version}">
<p><label><input type="checkbox" name="accept" value="yes" required> {text["check"]}</label></p>
<p><button>{text["submit"]}</button> <a href="{auth.LOGOUT}">{text["decline"]}</a></p>
</form>
</main>
</html>
""", status_code=status)


class Terms:
    def __init__(self, document: Document, store: Store) -> None:
        self.document = document
        self.version = document.version
        self.store = store

    def pending(self, session: dict) -> bool:
        """Vrai si cette session n'a pas encore l'accord de son compte pour la version majeure en vigueur."""
        return session.get("terms") != self.document.major

    async def respond(self, request: Request, lang: str) -> Response:
        """Réponse à PATH pour une personne connectée : la page, ou l'enregistrement de son accord."""
        user = request.session["user"]["id"]
        if await run_in_threadpool(account.is_deleted, request.session):  # rien à enregistrer pour un compte supprimé
            request.session.clear()
            return RedirectResponse("/", 303)
        asked = request.query_params.get("lang")
        # Langue choisie sur la page, sinon celle du profil, sinon celle du navigateur.
        lang = asked if asked in auth.LANGUAGES else await run_in_threadpool(self.store.language, user) or lang
        try:
            if request.method == "POST":
                # Le cookie SameSite=Lax n'accompagne pas un formulaire envoyé depuis un autre site.
                form = parse_qs((await request.body()).decode("utf-8", "replace"))
                if form.get("version") != [self.version]:
                    return page(lang, self.version, "changed", 409)
                if form.get("accept") != ["yes"]:
                    return page(lang, self.version, "unchecked", 400)
                await run_in_threadpool(self.store.accept, user, self.document, lang)
            elif self.pending(request.session) and not await run_in_threadpool(
                    self.store.accepted, user, self.document.major):
                return page(lang, self.version)
        except StoreError as exc:
            log.error("Acceptation des conditions : Firestore a échoué (%s)", exc)
            return page(lang, self.version, "failed", 503)
        request.session["terms"] = self.document.major
        return RedirectResponse("/", 303)
