"""Connexion avec un faux Auth0 : ses réponses passent par un transport HTTP simulé, le reste est le vrai code."""

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from urllib.parse import parse_qs, urlsplit

import httpx2
import pytest
from conftest import BACKEND
from joserfc import jwt
from joserfc.jwk import RSAKey
from starlette.testclient import TestClient
from test_locales import LOCALES
from test_serve import GOOD, loaded

import app as api
import auth
import serve

ISSUER = "https://essai.eu.auth0.com"
KEY = RSAKey.generate_key(2048, {"kid": "1", "alg": "RS256", "use": "sig"})


class FakeAuth0:
    def __init__(self):
        self.key, self.claims, self.down = KEY, {}, False
        self.asked = {}  # paramètres reçus par la page de connexion

    def reply(self, request: httpx2.Request) -> httpx2.Response:
        if self.down:
            raise httpx2.ConnectError("injoignable")
        path = request.url.path
        if path == "/.well-known/openid-configuration":
            return httpx2.Response(200, json={
                "issuer": f"{ISSUER}/", "authorization_endpoint": f"{ISSUER}/authorize",
                "token_endpoint": f"{ISSUER}/oauth/token", "jwks_uri": f"{ISSUER}/.well-known/jwks.json",
                "id_token_signing_alg_values_supported": ["HS256", "RS256"]})
        if path == "/.well-known/jwks.json":
            return httpx2.Response(200, json={"keys": [KEY.as_dict(private=False)]})
        assert path == "/oauth/token"
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        challenge = base64.urlsafe_b64encode(hashlib.sha256(form["code_verifier"].encode()).digest())
        if challenge.rstrip(b"=").decode() != self.asked["code_challenge"]:
            return httpx2.Response(403, json={"error": "invalid_grant"})
        now = int(time.time())
        claims = {"iss": f"{ISSUER}/", "aud": "client", "sub": "auth0|1", "iat": now, "exp": now + 3600,
                  "nonce": self.asked["nonce"], "email": "ada@example.com", "email_verified": True, **self.claims}
        token = jwt.encode({"alg": "RS256", "kid": "1"}, claims, self.key)
        return httpx2.Response(200, json={"access_token": "a", "token_type": "Bearer", "id_token": token})


@pytest.fixture
def auth0():
    return FakeAuth0()


@pytest.fixture
def client(auth0):
    accounts = auth.Auth0("essai.eu.auth0.com", "client", "secret", transport=httpx2.MockTransport(auth0.reply))
    site = serve.PublicAddress(serve.protect(api.app, accounts), "tradingdata.fr")
    return TestClient(site, base_url="https://tradingdata.fr", follow_redirects=False)


def start(client, auth0, query=""):
    response = client.get(f"/auth/login{query}")
    assert response.status_code == 302 and response.headers["location"].startswith(f"{ISSUER}/authorize?")
    auth0.asked = {k: v[0] for k, v in parse_qs(urlsplit(response.headers["location"]).query).items()}
    return auth0.asked


def finish(client, auth0, **params):
    return client.get("/auth/callback", params={"code": "c", "state": auth0.asked["state"], **params})


def sign_in(client, auth0):
    start(client, auth0)
    return finish(client, auth0)


def refused(response, page="/auth/failed"):
    """Une page à sa propre adresse : celle du retour d'Auth0 ne marche qu'une fois."""
    return (response.status_code, response.headers.get("location")) == (302, page)


@pytest.mark.parametrize("path", [
    "/index.html", "/assets/index-abc.js", "/docs", "/openapi.json", "/inconnu", "/auth", "/auth/login/", "/auth/autre",
    "/auth/login/../../index.html", "/auth/login%2F..%2F..%2Findex.html", "//auth/login", "/terms.fr.html/",
    "/demo.html", "/home.fr.html/", "/home.fr.html/../index.html", "/home.fr.html%2F..%2Findex.html", "/home.de.html"])
def test_pages_require_an_account(client, path):
    response = client.get(path)
    assert response.status_code == 401
    assert "www-authenticate" not in response.headers  # sinon le navigateur demanderait le mot de passe commun
    assert 'href="/auth/login?lang=fr"' in response.text


def api_routes():
    """(méthode, adresse) de toute l'API, routeurs compris : app.routes ne montre pas leur contenu."""
    routes = [(method.upper(), path.replace("{name}", "EQ").replace("{id}", "x"))
              for path, methods in api.app.openapi()["paths"].items() for method in methods]
    assert len(routes) > 25 and ("DELETE", "/api/ledger") in routes
    return routes


def test_every_api_route_requires_an_account(client):
    for method, path in api_routes():
        response = client.request(method, path)
        assert response.status_code == 401, (method, path)
        assert response.json()["detail"]["code"] == "signed_out"


@pytest.mark.parametrize("path", sorted(serve.PUBLIC))
def test_public_files_need_no_account(client, path):
    assert client.get(path).status_code == 200


TERMINAL = "<title>tradingdata.fr</title>"


@pytest.mark.parametrize("accepted, lang", [
    ("", "fr"), ("fr-CA,fr;q=0.9,en;q=0.8", "fr"), ("de-DE, es;q=0.5", "es"), ("EN-us", "en"), ("de", "en"), ("*", "en"),
])
def test_visitors_see_the_homepage_in_their_language(client, accepted, lang):
    response = client.get("/", headers={"Accept-Language": accepted})
    assert response.status_code == 200 and client.head("/").status_code == 200
    assert f'<html lang="{lang}">' in response.text and TERMINAL not in response.text
    assert response.text == client.get(f"/home.{lang}.html").text
    assert response.headers["cache-control"] == "no-cache" and "Accept-Language" in response.headers["vary"]
    assert client.post("/").status_code == 401


@pytest.mark.parametrize("lang", sorted(LOCALES))
def test_homepage_content(client, lang):
    page = client.get(f"/home.{lang}.html").text
    # Un visiteur peut tout charger, et chaque lien mène à une page publique ou à la connexion.
    assert "<script" not in page and "/home.css" in loaded(page)
    files = {url for url in loaded(page) if not url.startswith("/home.") or url.endswith(".css")} - {"/"}
    assert files <= serve.PUBLIC
    links = set(re.findall(r'<a [^>]*href="([^"]+)"', page))
    sign_in, sign_up = f"/auth/login?lang={lang}", f"/auth/login?lang={lang}&amp;signup=1"
    assert links == {sign_in, sign_up, f"/demo?lang={lang}", f"/terms.{lang}.html", LOCALES[lang]["privacy.page"],
                     LOCALES[lang]["notice.page"], *serve.HOME}
    images = re.findall(r"<img[^>]*>", page)
    assert len(images) == 6 and all(re.search(r'alt="[^"]+"', image) for image in images)
    assert all(f".{lang}.webp" in image for image in images if ".webp" in image)
    for tag in ("<title>", 'name="description"', 'property="og:title"', 'property="og:description"', 'rel="canonical"'):
        assert page.count(tag) == 1
    css = client.get("/home.css")
    assert css.status_code == 200 and not re.search(r"@import|url\(", css.text)


def test_homepage_has_the_same_structure_in_every_language(client):
    def structure(path):
        return re.findall(r"<([a-z]\w*)", client.get(path).text)
    assert len({tuple(structure(path)) for path in serve.HOME}) == 1


def test_the_demo_needs_no_account(client):
    response = client.get("/demo?lang=es")
    assert response.status_code == 200 and client.head("/demo").status_code == 200
    assert response.headers["cache-control"] == "no-cache" and TERMINAL not in response.text
    # Elle peut charger tous ses fichiers, et aucun autre fichier du terminal n'est ouvert pour autant.
    files = loaded(response.text) - {"/demo"}
    assert "/assets/demo-abc.js" in files and files <= serve.PUBLIC | serve.DEMO
    assert serve.DEMO == {"/demo", "/assets/demo-abc.js"}
    assert client.get("/assets/demo-abc.js").status_code == 200


@pytest.mark.parametrize("path", ["/demo/", "/demo/../index.html", "/demo%2F..%2Findex.html", "/demo.html",
                                  "/assets/", "/assets/demo-abc.js/../index-abc.js", "/assets/index-abc.js"])
def test_only_the_demo_is_public(client, path):
    assert client.get(path).status_code == 401
    assert client.post("/demo").status_code == 401


def test_signed_in_users_can_open_the_demo(client, auth0):
    sign_in(client, auth0)
    assert client.get("/demo").status_code == 200


def test_signed_in_users_go_straight_to_the_terminal(client, auth0):
    sign_in(client, auth0)
    assert TERMINAL in client.get("/").text
    for path in serve.HOME:
        response = client.get(path)
        assert (response.status_code, response.headers["location"]) == (302, "/")


def test_create_an_account_opens_the_sign_up_page(client, auth0):
    assert start(client, auth0, "?lang=fr&signup=1")["screen_hint"] == "signup"
    assert "screen_hint" not in start(client, auth0, "?lang=fr")


def test_signing_in_and_out(client, auth0):
    asked = start(client, auth0, "?lang=es")
    assert asked["redirect_uri"] == "https://tradingdata.fr/auth/callback"
    assert asked["response_type"] == "code" and asked["code_challenge_method"] == "S256"
    assert asked["ui_locales"] == "es es-419"

    response = finish(client, auth0)
    assert (response.status_code, response.headers["location"]) == (302, "/")
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"{auth.COOKIE}=") and "domain" not in cookie.lower()
    assert all(flag in cookie.lower() for flag in ("httponly", "secure", "samesite=lax", "path=/;"))

    assert client.get("/").status_code == 200
    assert client.get("/api/me").json() == {"user": {"email": "ada@example.com", "name": None, "picture": None, "own_picture": None,
                                                      "preferences": None, "deletable": False, "confirmed": False,
                                                      "password": True, "editable": False,
                                                      "email_editable": False, "email_pending": None}}
    assert client.get("/api/quotes?symbols=AAPL").status_code == 200
    assert client.get("/auth/login").headers["location"] == "/"

    response = client.get("/auth/logout")
    url = urlsplit(response.headers["location"])
    assert f"{url.scheme}://{url.netloc}{url.path}" == f"{ISSUER}/v2/logout"
    assert parse_qs(url.query) == {"client_id": ["client"], "returnTo": ["https://tradingdata.fr/"]}
    assert client.get("/api/me").status_code == 401


@pytest.mark.parametrize("claim, name", [
    ("Ada Lovelace", "Ada Lovelace"), (" Zoë 李 ", "Zoë 李"), ("x" * 5000, "x" * auth.NAME_CHARS),
    ("Ada@Example.com", None), ("  ", None), (None, None), (42, None),
])
def test_profile_name(client, auth0, claim, name):
    auth0.claims = {"name": claim}
    assert sign_in(client, auth0).status_code == 302
    assert client.get("/api/me").json()["user"]["name"] == name


@pytest.mark.parametrize("claim, kept", [
    ("https://lh3.googleusercontent.com/a/abc=s96-c", True),
    ("https://s.gravatar.com/avatar/abc?d=x", False), ("https://googleusercontent.com.example.com/a", False),
    ("https://example.com/.googleusercontent.com", False), ("http://lh3.googleusercontent.com/a", False),
    ("javascript:alert(1)", False), ("https://[", False), (None, False), (42, False),
    ("https://lh3.googleusercontent.com/" + "x" * auth.PICTURE_CHARS, False),
])
def test_profile_picture_only_comes_from_google(client, auth0, claim, kept):
    auth0.claims = {"picture": claim}
    assert sign_in(client, auth0).status_code == 302
    assert client.get("/api/me").json()["user"]["picture"] == (claim if kept else None)


def test_address_behind_cloud_run(client, auth0):
    response = client.get("http://openterm-abc.run.app/auth/login", headers={"X-Forwarded-Proto": "https"})
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query["redirect_uri"] == ["https://openterm-abc.run.app/auth/callback"]


def test_unknown_language_is_not_passed_on(client, auth0):
    assert "ui_locales" not in start(client, auth0, "?lang=xx%26prompt=none")


@pytest.mark.parametrize("claims", [
    {"aud": "autre"}, {"iss": "https://autre.eu.auth0.com/"}, {"nonce": "autre"}, {"exp": 1_700_000_000},
])
def test_bad_tokens_are_refused(client, auth0, claims):
    auth0.claims = claims
    assert refused(sign_in(client, auth0))
    assert client.get("/api/me").status_code == 401


def test_token_signed_by_someone_else_is_refused(client, auth0):
    auth0.key = RSAKey.generate_key(2048, {"kid": "1"})
    assert refused(sign_in(client, auth0))
    assert client.get("/api/me").status_code == 401


def test_callback_must_match_the_browser_that_started(client, auth0):
    start(client, auth0)
    assert refused(finish(client, auth0, state="autre"))
    client.cookies.clear()
    assert refused(finish(client, auth0))
    assert refused(client.get("/auth/callback"))
    assert client.get("/api/me").status_code == 401


def test_refusal_by_auth0_is_not_echoed(client, auth0):
    start(client, auth0)
    response = finish(client, auth0, error="access_denied", error_description="<script>alert(1)</script>")
    assert refused(response)
    page = client.get("/auth/failed")
    assert page.status_code == 403 and "<script" not in page.text and "n'a pas abouti" in page.text


@pytest.mark.parametrize("verified", [False, None, "true"])
def test_address_must_be_confirmed(client, auth0, verified):
    auth0.claims = {"email_verified": verified}
    assert refused(sign_in(client, auth0), "/auth/confirm")
    assert client.get("/api/me").status_code == 401 and client.get("/index.html").status_code == 401
    assert client.get("/terms").status_code == 401 and TERMINAL not in client.get("/").text


def test_auth0_unreachable(client, auth0):
    auth0.down = True
    assert refused(client.get("/auth/login"))


def test_forged_or_expired_cookies_are_refused(client, auth0, monkeypatch):
    sign_in(client, auth0)
    good = client.cookies[auth.COOKIE]
    client.cookies.clear()
    fake = base64.b64encode(json.dumps({"user": {"id": "x", "email": "x"}}).encode()).decode()
    for value in (fake, f"{fake}.{good.split('.', 1)[1]}", good[:-1]):
        assert client.get("/api/me", headers={"Cookie": f"{auth.COOKIE}={value}"}).status_code == 401
    headers = {"Cookie": f"{auth.COOKIE}={good}"}
    assert client.get("/api/me", headers=headers).status_code == 200
    later = time.time() + auth.SESSION_SECONDS + 10
    monkeypatch.setattr("itsdangerous.timed.time.time", lambda: later)
    assert client.get("/api/me", headers=headers).status_code == 401


def test_the_shared_password_is_refused(client):
    assert client.get("/index.html", headers=GOOD).status_code == 401
    assert client.get("/api/me", headers=GOOD).status_code == 401


def test_without_auth0_there_are_no_accounts():
    client = TestClient(serve.app)
    assert client.get("/api/me", headers=GOOD).json() == {"user": None}
    assert client.get("/auth/login").status_code == 401
    assert client.get("/home.fr.html").status_code == 401
    assert client.get("/auth/login", headers=GOOD).status_code == 404


def test_starts_with_accounts_and_no_password():
    check = "import serve, sys; sys.exit(type(serve.app.app).__name__ != 'SessionMiddleware')"
    result = subprocess.run([sys.executable, "-c", check], cwd=BACKEND, capture_output=True, env={
        **os.environ, "OPENTERM_PASSWORD": "", "AUTH0_DOMAIN": "essai.eu.auth0.com", "AUTH0_CLIENT_ID": "client",
        "AUTH0_CLIENT_SECRET": "secret\n", "FIRESTORE_PROJECT": "essai"})
    assert result.returncode == 0, result.stderr


def test_refuses_to_start_with_partial_settings():
    result = subprocess.run([sys.executable, "-c", "import serve"], cwd=BACKEND, capture_output=True,
                            env={**os.environ, "AUTH0_DOMAIN": "essai.eu.auth0.com", "PYTHONIOENCODING": "utf-8"})
    assert result.returncode != 0 and b"AUTH0_CLIENT_SECRET" in result.stderr


@pytest.mark.parametrize("page", ["confidentialite", "privacy", "privacidad"])
def test_privacy_policy_describes_the_session_cookie(client, page):
    text = client.get(f"/{page}.html").text
    assert re.findall(r"<code>(__Host-\w+)</code>", text) == [auth.COOKIE] and "Auth0" in text
