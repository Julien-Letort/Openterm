"""Acceptation des conditions d'utilisation : qui a accepté quelle version, et quand.

Demandée à la première connexion, puis à chaque version majeure (terms_text.py) ; jamais tant que le texte est un projet.
Chaque acceptation est un document Firestore, users/COMPTE/terms/MAJEURE, jamais modifié ensuite. Il contient la version
exacte et l'empreinte de la page acceptée, à comparer avec celles de la release GitHub.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Protocol
from urllib.parse import parse_qs, quote

import httpx2
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response

import auth
from terms_text import Document

PATH = "/auth/terms"

METADATA = "http://metadata.google.internal/computeMetadata/v1"
FIRESTORE = "https://firestore.googleapis.com/v1"

log = logging.getLogger("uvicorn.error")


class StoreError(Exception):
    """Firestore ne répond pas comme prévu."""


class Store(Protocol):
    async def accepted(self, user: str, major: str) -> bool: ...
    async def accept(self, user: str, document: Document, lang: str) -> None: ...


class Firestore:
    """Base du projet Google Cloud où tourne le conteneur, avec les droits de son compte de service."""

    def __init__(self, transport: httpx2.AsyncBaseTransport | None = None) -> None:
        self.transport = transport

    async def request(self, method: str, path: str, **kwargs) -> httpx2.Response:
        try:
            async with httpx2.AsyncClient(transport=self.transport, timeout=10) as client:
                google = {"Metadata-Flavor": "Google"}
                project = await client.get(f"{METADATA}/project/project-id", headers=google)
                # Le serveur de métadonnées garde le jeton en cache et le renouvelle.
                token = await client.get(f"{METADATA}/instance/service-accounts/default/token", headers=google)
                project.raise_for_status()
                token.raise_for_status()
                return await client.request(
                    method, f"{FIRESTORE}/projects/{project.text}/databases/(default)/documents/{path}",
                    headers={"Authorization": f"Bearer {token.json()['access_token']}"}, **kwargs)
        except (httpx2.HTTPError, ValueError, KeyError) as exc:
            raise StoreError(type(exc).__name__) from exc

    @staticmethod
    def folder(user: str) -> str:
        # Encodé deux fois : le nom du document garde « %2F », car il ne peut pas contenir de « / ».
        return f"users/{quote(quote(user, safe='|'), safe='')}/terms"

    async def accepted(self, user: str, major: str) -> bool:
        response = await self.request("GET", f"{self.folder(user)}/{major}")
        # 404 aussi quand la base n'existe pas : accept() échoue alors, et rien n'est tenu pour accepté.
        if response.status_code not in (200, 404):
            raise StoreError(f"HTTP {response.status_code}")
        return response.status_code == 200

    async def accept(self, user: str, document: Document, lang: str) -> None:
        now = datetime.now(UTC).isoformat().replace("+00:00", "Z")
        response = await self.request("POST", self.folder(user), params={"documentId": document.major}, json={"fields": {
            "version": {"stringValue": document.version}, "accepted_at": {"timestampValue": now},
            "lang": {"stringValue": lang}, "sha256": {"stringValue": document.sha256(lang)}}})
        # 409 : déjà accepté, par exemple dans un autre onglet. La première date est gardée.
        if response.status_code not in (200, 409):
            raise StoreError(f"HTTP {response.status_code}")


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
        lang = request.query_params.get("lang") if request.query_params.get("lang") in auth.LANGUAGES else lang
        user = request.session["user"]["id"]
        try:
            if request.method == "POST":
                # Le cookie SameSite=Lax n'accompagne pas un formulaire envoyé depuis un autre site.
                form = parse_qs((await request.body()).decode("utf-8", "replace"))
                if form.get("version") != [self.version]:
                    return page(lang, self.version, "changed", 409)
                if form.get("accept") != ["yes"]:
                    return page(lang, self.version, "unchecked", 400)
                await self.store.accept(user, self.document, lang)
            elif self.pending(request.session) and not await self.store.accepted(user, self.document.major):
                return page(lang, self.version)
        except StoreError as exc:
            log.error("Acceptation des conditions : Firestore a échoué (%s)", exc)
            return page(lang, self.version, "failed", 503)
        request.session["terms"] = self.document.major
        return RedirectResponse("/", 303)
