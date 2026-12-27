"""Acceptation des conditions d'utilisation, avec un faux Auth0 et une fausse base."""

import asyncio
import json
import re

import httpx2
import pytest
from conftest import BACKEND
from starlette.testclient import TestClient
from test_auth import TERMINAL, FakeAuth0, sign_in
from test_locales import LOCALES
from test_serve import loaded

import app as api
import auth
import serve
import terms


class Memory:
    def __init__(self):
        self.saved, self.down = {}, False

    async def accepted(self, user, version):
        if self.down:
            raise terms.StoreError("HTTP 503")
        return (user, version) in self.saved

    async def accept(self, user, version, lang):
        if self.down:
            raise terms.StoreError("HTTP 503")
        self.saved.setdefault((user, version), lang)


@pytest.fixture
def auth0():
    return FakeAuth0()


@pytest.fixture
def store():
    return Memory()


def browser(auth0, store, version="1.0"):
    accounts = auth.Auth0("essai.eu.auth0.com", "client", "secret", transport=httpx2.MockTransport(auth0.reply))
    site = serve.protect(api.app, accounts, terms.Terms(version, store) if version else None)
    return TestClient(site, base_url="https://tradingdata.fr", follow_redirects=False)


def accept(client, version="1.0", **form):
    return client.post("/auth/terms?lang=en", data={"version": version, "accept": "yes", **form})


def test_nothing_opens_before_acceptance(auth0, store):
    client = browser(auth0, store)
    sign_in(client, auth0)
    for path in ("/", "/index.html", "/assets/index-abc.js", "/docs"):
        response = client.get(path)
        assert (response.status_code, response.headers["location"]) == (302, "/auth/terms")
    for route in api.app.routes:
        if route.path.startswith("/api/"):
            response = client.get(route.path.replace("{name}", "EQ"))
            assert response.status_code == 401 and response.json()["detail"]["code"] == "signed_out"
    assert client.post("/index.html").status_code == 401
    assert client.get("/auth/terms").status_code == 200 and client.get("/terms.en.html").status_code == 200
    assert not store.saved


def test_accepting_is_recorded_and_opens_the_terminal(auth0, store):
    client = browser(auth0, store)
    sign_in(client, auth0)
    response = accept(client)
    assert (response.status_code, response.headers["location"]) == (303, "/")
    assert store.saved == {("auth0|1", "1.0"): "en"}
    assert TERMINAL in client.get("/").text and client.get("/api/me").status_code == 200


def test_asked_once_per_account_and_version(auth0, store):
    client = browser(auth0, store)
    sign_in(client, auth0)
    accept(client)
    other = browser(auth0, store)  # autre appareil
    sign_in(other, auth0)
    assert other.get("/auth/terms").headers["location"] == "/"
    assert TERMINAL in other.get("/").text

    auth0.claims = {"sub": "auth0|2"}
    someone = browser(auth0, store)
    sign_in(someone, auth0)
    assert someone.get("/auth/terms").status_code == 200

    # Nouvelle version pendant que la session dure encore.
    updated = browser(auth0, store, "2.0")
    updated.cookies = client.cookies
    assert updated.get("/").headers["location"] == "/auth/terms"
    assert updated.get("/api/me").status_code == 401
    accept(updated, "2.0")
    assert TERMINAL in updated.get("/").text
    assert set(store.saved) == {("auth0|1", "1.0"), ("auth0|1", "2.0")}


@pytest.mark.parametrize("form, status", [
    ({"accept": ""}, 400), ({"accept": "no"}, 400), ({"version": "0.9"}, 409), ({"version": ""}, 409)])
def test_incomplete_or_outdated_forms_are_not_recorded(auth0, store, form, status):
    client = browser(auth0, store)
    sign_in(client, auth0)
    response = client.post("/auth/terms", data={"version": "1.0", "accept": "yes", **form})
    assert response.status_code == status and 'role="alert"' in response.text
    assert not store.saved and client.get("/api/me").status_code == 401


def test_acceptance_requires_signing_in(auth0, store):
    client = browser(auth0, store)
    assert client.get("/auth/terms").status_code == 401 and accept(client).status_code == 401
    assert not store.saved


def test_a_failing_database_does_not_count_as_acceptance(auth0, store):
    client = browser(auth0, store)
    sign_in(client, auth0)
    store.down = True
    assert client.get("/auth/terms").status_code == 503
    assert accept(client).status_code == 503
    assert client.get("/api/me").status_code == 401
    store.down = False
    assert accept(client).status_code == 303


def test_declining_signs_out(auth0, store):
    client = browser(auth0, store)
    sign_in(client, auth0)
    assert 'href="/auth/logout"' in client.get("/auth/terms").text
    client.get("/auth/logout")
    assert client.get("/auth/terms").status_code == 401


@pytest.mark.parametrize("lang", sorted(LOCALES))
def test_page_in_each_language(auth0, store, lang):
    client = browser(auth0, store)
    sign_in(client, auth0)
    response = client.get("/auth/terms", headers={"Accept-Language": lang})
    assert response.text == client.get(f"/auth/terms?lang={lang}").text
    assert response.headers["cache-control"] == "no-store"
    assert f'<html lang="{lang}">' in response.text and "1.0" in response.text
    links = set(re.findall(r'<a href="(/[^"?]+)"', response.text)) - {"/auth/terms"}
    assert links == {f"/terms.{lang}.html", LOCALES[lang]["privacy.page"], "/auth/logout"}
    assert loaded(response.text) <= serve.PUBLIC
    assert terms.TEXTS[lang].keys() == terms.TEXTS["fr"].keys()


def test_nothing_is_asked_while_the_terms_are_a_draft(auth0, store):
    client = browser(auth0, store, version="")
    sign_in(client, auth0)
    assert TERMINAL in client.get("/").text
    assert client.get("/auth/terms").status_code == 404


def test_version_matches_the_published_pages():
    for lang in auth.LANGUAGES:
        page = (BACKEND.parent / "frontend" / "public" / f"terms.{lang}.html").read_text(encoding="utf-8")
        text = page.split("<body>")[1]
        assert (terms.VERSION == "") == ("<mark>" in text) == ('class="draft"' in text)
        if terms.VERSION:
            assert re.search(rf"Versi[oó]n ?: {re.escape(terms.VERSION)} ·", text)


class FakeGoogle:
    """Serveur de métadonnées et API REST de Firestore."""

    def __init__(self):
        self.documents, self.status = {}, None

    def reply(self, request):
        if request.url.host == "metadata.google.internal":
            assert request.headers["metadata-flavor"] == "Google"
            if request.url.path.endswith("/project-id"):
                return httpx2.Response(200, text="projet")
            return httpx2.Response(200, json={"access_token": "jeton", "expires_in": 3599})
        assert request.headers["authorization"] == "Bearer jeton"
        if self.status:
            return httpx2.Response(self.status, json={})
        path = request.url.raw_path.decode().partition("?")[0]
        if request.method == "POST":
            path += "/" + request.url.params["documentId"]
            if path in self.documents:
                return httpx2.Response(409, json={})
            self.documents[path] = json.loads(request.content)["fields"]
        return httpx2.Response(200 if path in self.documents else 404, json={})


def test_firestore():
    google = FakeGoogle()
    store = terms.Firestore(httpx2.MockTransport(google.reply))
    assert not asyncio.run(store.accepted("auth0|1", "1.0"))
    asyncio.run(store.accept("auth0|1", "1.0", "fr"))
    assert asyncio.run(store.accepted("auth0|1", "1.0"))
    assert not asyncio.run(store.accepted("auth0|1", "2.0")) and not asyncio.run(store.accepted("auth0|2", "1.0"))

    (path, fields), = google.documents.items()
    assert path == "/v1/projects/projet/databases/(default)/documents/users/auth0%7C1/terms/1.0"
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT[\d:.]+Z", fields["accepted_at"]["timestampValue"])
    asyncio.run(store.accept("auth0|1", "1.0", "es"))  # déjà accepté : la première acceptation reste
    assert google.documents == {path: fields} and fields["lang"] == {"stringValue": "fr"}

    # Un « / » dans un identifiant ne mène pas au document d'un autre compte.
    asyncio.run(store.accept("x/terms/1.0", "1.0", "fr"))
    assert "/users/x%252Fterms%252F1.0/terms/1.0" in list(google.documents)[1]

    for google.status in (403, 500):
        with pytest.raises(terms.StoreError):
            asyncio.run(store.accepted("auth0|1", "1.0"))
        with pytest.raises(terms.StoreError):
            asyncio.run(store.accept("auth0|1", "1.0", "fr"))
    google.status = 404  # base absente
    with pytest.raises(terms.StoreError):
        asyncio.run(store.accept("auth0|1", "1.0", "fr"))
