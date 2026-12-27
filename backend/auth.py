"""Connexion avec un compte personnel, gérée par Auth0 (OpenID Connect, « authorization code » avec PKCE).

Auth0 garde les mots de passe, confirme les adresses e-mail et envoie les liens de réinitialisation. Ici, on
vérifie seulement le jeton d'identité, puis on garde l'utilisateur dans un cookie signé, illisible par JavaScript.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
from typing import Any
from urllib.parse import urlencode, urlsplit

from authlib.integrations.starlette_client import OAuth, OAuthError
from starlette.middleware.sessions import SessionMiddleware
from starlette.requests import Request
from starlette.responses import RedirectResponse, Response
from starlette.types import ASGIApp

LOGIN, CALLBACK, LOGOUT = PATHS = ("/auth/login", "/auth/callback", "/auth/logout")
# « __Host- » : le navigateur refuse ce cookie sans HTTPS ou s'il vient d'un sous-domaine (les aperçus, par exemple).
COOKIE = "__Host-session"
# Après ce délai, on repasse par Auth0 : un compte supprimé ou bloqué garde donc l'accès au plus une semaine.
SESSION_SECONDS = 7 * 24 * 3600
LANGUAGES = ("fr", "en", "es")
NAME_CHARS = 100  # le nom vient du compte : une limite garde le cookie petit
PICTURE_CHARS = 500
# Auth0 a deux espagnols et ne passe pas de l'un à l'autre : on demande « es », sinon celui d'Amérique latine.
UI_LOCALES = {"es": "es es-419"}

log = logging.getLogger("uvicorn.error")


class SignInError(Exception):
    """La connexion n'a pas abouti. `reason` : « failed » ou « unverified » (adresse e-mail non confirmée)."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


def display_name(claims: dict[str, Any]) -> str | None:
    """Nom de la personne. Sans nom, Auth0 met l'adresse e-mail à la place : ce n'en est pas un."""
    name = claims.get("name")
    name = name.strip()[:NAME_CHARS] if isinstance(name, str) else ""
    return name if name and name.lower() != claims["email"].lower() else None


def google_picture(claims: dict[str, Any]) -> str | None:
    """Photo du profil Google. Pour les autres comptes, Auth0 propose une image de Gravatar : on n'y fait pas appel."""
    url = claims.get("picture")
    if not isinstance(url, str) or len(url) > PICTURE_CHARS:
        return None
    try:
        parts = urlsplit(url)
        safe = parts.scheme == "https" and (parts.hostname or "").endswith(".googleusercontent.com")
    except ValueError:
        return None
    return url if safe else None


def base_url(request: Request) -> str:
    """Adresse vue par le navigateur. Auth0 refuse celles qui ne sont pas dans sa liste."""
    # Cloud Run reçoit le HTTPS et transmet la requête en HTTP, avec le protocole d'origine dans cet en-tête.
    scheme = "https" if request.headers.get("x-forwarded-proto", "").lower() == "https" else request.url.scheme
    return f"{scheme}://{request.headers['host']}"


class Auth0:
    def __init__(self, domain: str, client_id: str, client_secret: str, **client_kwargs: Any) -> None:
        self.domain = domain
        self.client_id = client_id
        # Changer le secret dans Auth0 déconnecte donc tout le monde.
        self.session_key = hmac.new(client_secret.encode(), b"openterm session", hashlib.sha256).hexdigest()
        self.client = OAuth().register(
            "auth0", client_id=client_id, client_secret=client_secret,
            server_metadata_url=f"https://{domain}/.well-known/openid-configuration",
            client_kwargs={"scope": "openid profile email", "code_challenge_method": "S256", "timeout": 15,
                           **client_kwargs},
        )

    def sessions(self, app: ASGIApp) -> ASGIApp:
        return SessionMiddleware(app, secret_key=self.session_key, session_cookie=COOKIE,
                                 max_age=SESSION_SECONDS, same_site="lax", https_only=True)

    async def respond(self, request: Request) -> Response:
        """Réponse à l'une des adresses PATHS."""
        if request.url.path == LOGOUT:
            return self.logout(request)
        try:
            return await (self.login if request.url.path == LOGIN else self.callback)(request)
        except SignInError:
            raise
        except OAuthError as exc:
            # Seulement le code : la description peut contenir une adresse e-mail.
            log.warning("Connexion refusée : %s", exc.error)
            raise SignInError("failed") from exc
        except Exception as exc:  # Auth0 injoignable ou réponse inattendue
            log.warning("Connexion impossible : %s", type(exc).__name__)
            raise SignInError("failed") from exc

    async def login(self, request: Request) -> Response:
        if request.session.get("user"):
            return RedirectResponse("/", 302)
        request.session.clear()  # une seule connexion en cours : le cookie reste petit
        lang = request.query_params.get("lang")
        extra = {"ui_locales": UI_LOCALES.get(lang, lang)} if lang in LANGUAGES else {}
        if request.query_params.get("signup"):
            extra["screen_hint"] = "signup"  # Auth0 ouvre la création de compte plutôt que la connexion
        return await self.client.authorize_redirect(request, base_url(request) + CALLBACK, **extra)

    async def callback(self, request: Request) -> Response:
        # Vérifie l'état, le PKCE, puis la signature, l'émetteur, le destinataire, la date et le nonce du jeton.
        token = await self.client.authorize_access_token(request)
        claims = token.get("userinfo")
        if not claims:
            raise SignInError("failed")
        if claims.get("email_verified") is not True:
            raise SignInError("unverified")
        request.session.clear()
        user = {"id": claims["sub"], "email": claims["email"]}
        if name := display_name(claims):
            user["name"] = name
        if picture := google_picture(claims):
            user["picture"] = picture
        request.session["user"] = user
        return RedirectResponse("/", 302)

    def logout(self, request: Request) -> Response:
        request.session.clear()
        query = urlencode({"client_id": self.client_id, "returnTo": base_url(request) + "/"})
        return RedirectResponse(f"https://{self.domain}/v2/logout?{query}", 302)
