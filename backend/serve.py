"""Point d'entrée du déploiement : l'API et l'interface compilée, réservées aux personnes connectées.

    uvicorn serve:app        (depuis backend/, après « npm run build » dans frontend/)

Avec les variables AUTH0_*, chacun se connecte avec son compte (auth.py) et aucun mot de passe commun n'est accepté.
Qui n'est pas connecté voit alors la page d'accueil, qui présente le produit.
Sans elles (conteneur à la maison), le même mot de passe est demandé à tous.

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
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

import app as api
import auth
import preferences
import terms
import terms_text
from errors import detail

DIST = Path(os.environ.get("OPENTERM_DIST", Path(__file__).resolve().parent.parent / "frontend" / "dist"))
USER = os.environ.get("OPENTERM_USER") or "openterm"
# Un secret créé avec « echo » se termine par un retour à la ligne, impossible à saisir au clavier.
PASSWORD = os.environ.get("OPENTERM_PASSWORD", "").strip("\r\n")
# Adresse publique du site, par exemple « tradingdata.fr ». Vide en local et sur les aperçus.
DOMAIN = os.environ.get("OPENTERM_DOMAIN", "").strip().lower()

# Connexion par compte : les trois valeurs, ou aucune.
AUTH0 = [os.environ.get(f"AUTH0_{name}", "").strip() for name in ("DOMAIN", "CLIENT_ID", "CLIENT_SECRET")]

# Seuls chemins lisibles sans être connecté, comparés exactement : ne jamais y mettre un préfixe.
PUBLIC = frozenset({
    "/terms.fr.html", "/terms.en.html", "/terms.es.html", "/terms.css",
    "/confidentialite.html", "/privacy.html", "/privacidad.html", "/legal.css",
    "/mentions-legales.html", "/legal-notice.html", "/aviso-legal.html",
    "/logo.svg", "/favicon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/share.png",
    "/sign-in-logo.png",
    "/manifest.webmanifest", "/home.css",
    *(f"/home-{image}.{lang}.webp" for image in ("terminal", "compare", "options", "curve", "economy")
      for lang in auth.LANGUAGES),
})
# Page d'accueil dans chaque langue. Publique seulement avec Auth0 : sans comptes, elle n'aurait rien à proposer.
HOME = {f"/home.{lang}.html": lang for lang in auth.LANGUAGES}
# Affiché quand la connexion n'aboutit pas, à une adresse réservée, ou quand on annule la fenêtre du navigateur.
SIGN_IN = """<!doctype html>
<html lang="fr">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tradingdata.fr</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:title" content="tradingdata.fr">
<meta property="og:image" content="https://tradingdata.fr/share.png">
<meta name="twitter:card" content="summary_large_image">
<style>
body { background: #000; color: #e6e6e6; font: 14px/1.6 monospace; padding: 24px; color-scheme: dark }
a { color: #4aa8ff }
</style>
<img src="/logo.svg" alt="tradingdata.fr" height="24">
@notice@<h1>Authentification requise</h1>
<p><a href="@fr@">Se connecter</a> · <a href="/terms.fr.html">Conditions d'utilisation</a> ·
<a href="/confidentialite.html">Politique de confidentialité</a> ·
<a href="/mentions-legales.html">Mentions légales</a></p>
<div lang="en"><h1>Sign-in required</h1>
<p><a href="@en@">Sign in</a> · <a href="/terms.en.html">Terms of use</a> ·
<a href="/privacy.html">Privacy policy</a> ·
<a href="/legal-notice.html">Legal notice</a></p></div>
<div lang="es"><h1>Autenticación necesaria</h1>
<p><a href="@es@">Iniciar sesión</a> · <a href="/terms.es.html">Condiciones de uso</a> ·
<a href="/privacidad.html">Política de privacidad</a> ·
<a href="/aviso-legal.html">Aviso legal</a></p></div>
</html>
"""

# Ajouté au début de cette page quand la connexion n'aboutit pas.
NOTICES = {
    "failed": """<p>La connexion n'a pas abouti. Réessayez.<br>
<span lang="en">Sign-in did not complete. Please try again.</span><br>
<span lang="es">No se ha podido iniciar sesión. Inténtelo de nuevo.</span></p>
""",
    "unverified": f"""<p>Confirmez votre adresse avec le lien reçu par e-mail, puis connectez-vous.
<a href="{auth.LOGOUT}">Changer de compte</a><br>
<span lang="en">Confirm your address with the link sent by email, then sign in.
<a href="{auth.LOGOUT}">Use another account</a></span><br>
<span lang="es">Confirme su dirección con el enlace recibido por correo y después inicie sesión.
<a href="{auth.LOGOUT}">Cambiar de cuenta</a></span></p>
""",
    "other": """<p>Vous vous êtes identifié avec un autre compte que celui de votre session. Rien n'a été modifié.
<a href="/#profile">Retour au profil</a><br>
<span lang="en">You signed in with a different account from the one in use. Nothing was changed.
<a href="/#profile">Back to the profile</a></span><br>
<span lang="es">Se ha identificado con una cuenta distinta de la que está usando. No se ha modificado nada.
<a href="/#profile">Volver al perfil</a></span></p>
""",
}


def sign_in_page(accounts: bool, status: int = 401, notice: str = "") -> HTMLResponse:
    page = SIGN_IN.replace("@notice@", NOTICES[notice] if notice else "")
    for lang in auth.LANGUAGES:
        page = page.replace(f"@{lang}@", f"{auth.LOGIN}?lang={lang}" if accounts else "/")
    return HTMLResponse(page, status_code=status, headers={"Cache-Control": "no-store"})


def visitor_language(accepted: str) -> str:
    """Première langue du navigateur que l'on connaît, sinon l'anglais, comme pickLang() dans l'interface.
    Les moteurs de recherche n'en indiquent pas : ils lisent la version française."""
    if not accepted.strip():
        return "fr"
    asked = (item.strip()[:2].lower() for item in accepted.split(","))
    return next((lang for lang in asked if lang in auth.LANGUAGES), "en")


def home_page(lang: str) -> HTMLResponse:
    page = (DIST / f"home.{lang}.html").read_text(encoding="utf-8")
    # « / » dépend de la langue et de la connexion : à redemander à chaque visite.
    return HTMLResponse(page, headers={"Cache-Control": "no-cache", "Vary": "Accept-Language, Cookie"})


if any(AUTH0) and not all(AUTH0):
    raise RuntimeError("AUTH0_DOMAIN, AUTH0_CLIENT_ID et AUTH0_CLIENT_SECRET vont ensemble : il en manque.")
if not all(AUTH0) and not PASSWORD:
    raise RuntimeError("OPENTERM_PASSWORD est vide : refus de démarrer sans comptes ni mot de passe.")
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
            denied = sign_in_page(accounts=False)
            denied.headers["WWW-Authenticate"] = 'Basic realm="tradingdata.fr", charset="UTF-8"'
            await denied(scope, receive, send)
            return
        await self.app(scope, receive, send)


class Accounts:
    """Exige un compte personnel pour les mêmes requêtes, page d'accueil exceptée. Lit la session posée par
    Auth0.sessions(). Avec `conditions`, exige aussi l'accord aux conditions d'utilisation."""

    def __init__(self, app: ASGIApp, auth0: auth.Auth0, conditions: terms.Terms | None = None) -> None:
        self.app = app
        self.auth0 = auth0
        self.conditions = conditions

    async def refusal(self, scope: Scope, receive: Receive) -> Response | None:
        """Réponse à donner à la place du site ; None si l'accès est permis."""
        if scope["path"] in PUBLIC and scope["method"] in ("GET", "HEAD"):
            return None
        if scope["path"] in auth.PATHS and scope["method"] == "GET":
            try:
                response = await self.auth0.respond(Request(scope, receive))
            except auth.SignInError as error:
                return sign_in_page(accounts=True, status=403, notice=error.reason)
            response.headers["Cache-Control"] = "no-store"
            return response
        signed_in = bool(scope["session"].get("user"))
        if scope["method"] in ("GET", "HEAD"):
            if scope["path"] in HOME:
                return RedirectResponse("/", 302) if signed_in else home_page(HOME[scope["path"]])
            if scope["path"] == "/" and not signed_in:
                return home_page(visitor_language(Request(scope).headers.get("accept-language", "")))
        if signed_in and self.conditions:
            if scope["path"] == terms.PATH and scope["method"] in ("GET", "POST"):
                request = Request(scope, receive)
                response = await self.conditions.respond(
                    request, visitor_language(request.headers.get("accept-language", "")))
                response.headers["Cache-Control"] = "no-store"
                return response
            if self.conditions.pending(scope["session"]):
                if not scope["path"].startswith("/api/") and scope["method"] in ("GET", "HEAD"):
                    return RedirectResponse(terms.PATH, 302, {"Cache-Control": "no-store"})
                # Comme une session terminée : l'interface se recharge, et la page des conditions s'affiche.
                signed_in = False
        if signed_in:
            return None
        if scope["path"].startswith("/api/"):
            return JSONResponse({"detail": detail("signed_out")}, 401, {"Cache-Control": "no-store"})
        return sign_in_page(accounts=True)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        refusal = await self.refusal(scope, receive) if scope["type"] == "http" else None
        await (refusal or self.app)(scope, receive, send)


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


def protect(site: ASGIApp, auth0: auth.Auth0 | None, conditions: terms.Terms | None = None) -> ASGIApp:
    if auth0:
        return auth0.sessions(Accounts(site, auth0, conditions))
    return BasicAuth(site, user=USER, password=PASSWORD)


DOCUMENT = terms_text.load(DIST)


async def terms_page(request: Request) -> HTMLResponse:
    lang = request.url.path.split(".")[1]
    return HTMLResponse(DOCUMENT.page(lang), headers={"Cache-Control": "no-cache"})


for language in auth.LANGUAGES:  # avant l'interface, qui servirait ces fichiers sans leur version
    api.app.add_route(f"/terms.{language}.html", terms_page)
api.app.mount("/", Interface(directory=DIST, html=True), name="interface")
api.app.add_middleware(GZipMiddleware, minimum_size=1000)
# PublicAddress à l'extérieur : on change d'adresse avant de demander la connexion.
CONDITIONS = None
if all(AUTH0) and DOCUMENT.version:
    if not preferences.store:
        raise RuntimeError("FIRESTORE_PROJECT est vide : impossible d'enregistrer l'accord aux conditions d'utilisation.")
    CONDITIONS = terms.Terms(DOCUMENT, terms.Firestore(preferences.store))
app = PublicAddress(protect(api.app, auth.Auth0(*AUTH0) if all(AUTH0) else None, CONDITIONS), DOMAIN)
