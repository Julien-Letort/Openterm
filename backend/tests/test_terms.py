"""Version et acceptation des conditions d'utilisation, avec un faux Auth0 et une fausse base."""

import asyncio
import dataclasses
import hashlib
import json
import re
import subprocess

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
import terms_text


def document(version, **sources):
    now = terms_text.load()
    dated = {"effective": "2027-01-31", "changes": "First."} if version else {"effective": "", "changes": ""}
    return terms_text.Document(version, **dated, sources={**now.sources, **sources})


class Memory:
    def __init__(self):
        self.saved, self.down = {}, False

    async def accepted(self, user, major):
        if self.down:
            raise terms.StoreError("HTTP 503")
        return (user, major) in self.saved

    async def accept(self, user, text, lang):
        if self.down:
            raise terms.StoreError("HTTP 503")
        self.saved.setdefault((user, text.major), (text.version, lang))


@pytest.fixture
def auth0():
    return FakeAuth0()


@pytest.fixture
def store():
    return Memory()


def browser(auth0, store, version="1.0"):
    accounts = auth.Auth0("essai.eu.auth0.com", "client", "secret", transport=httpx2.MockTransport(auth0.reply))
    site = serve.protect(api.app, accounts, terms.Terms(document(version), store) if version else None)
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
    assert store.saved == {("auth0|1", "1"): ("1.0", "en")}
    assert TERMINAL in client.get("/").text and client.get("/api/me").status_code == 200


def test_asked_once_per_account_and_major_version(auth0, store):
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

    # Version mineure : rien n'est demandé, ni pendant la session ni à la connexion suivante.
    minor = browser(auth0, store, "1.1")
    minor.cookies = client.cookies
    assert TERMINAL in minor.get("/").text
    auth0.claims = {}
    minor = browser(auth0, store, "1.1")
    sign_in(minor, auth0)
    assert minor.get("/auth/terms").headers["location"] == "/"

    # Version majeure pendant que la session dure encore.
    updated = browser(auth0, store, "2.0")
    updated.cookies = client.cookies
    assert updated.get("/").headers["location"] == "/auth/terms"
    assert updated.get("/api/me").status_code == 401
    accept(updated, "2.0")
    assert TERMINAL in updated.get("/").text
    assert set(store.saved) == {("auth0|1", "1"), ("auth0|1", "2")}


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


def test_published_pages():
    draft, final = document(""), document("1.0")
    for lang in auth.LANGUAGES:
        assert 'class="draft"' in draft.page(lang) and draft.page(lang).count(f"<mark>{terms_text.TO_SET[lang]}<") == 2
        assert "draft -->" not in final.page(lang) and 'class="draft"' not in final.page(lang)
        assert re.search(r"Versi[oó]n ?: 1\.0 · .*: 2027-01-31</p>", final.page(lang))
        assert "@" not in re.sub(r"\w+@tradingdata\.fr", "", final.page(lang))
    # Ce que le site sert est exactement ce que l'empreinte et la release décrivent.
    site = TestClient(serve.app)
    for lang in auth.LANGUAGES:
        response = site.get(f"/terms.{lang}.html")
        assert response.content == serve.DOCUMENT.page(lang).encode() and response.headers["cache-control"] == "no-cache"
        assert hashlib.sha256(response.content).hexdigest() == serve.DOCUMENT.sha256(lang)


@pytest.mark.parametrize("version", ["1", "0.9", "01.0", "1.01", "1.0.0", "v1.0", "1.0 "])
def test_invalid_versions_are_refused(version):
    with pytest.raises(ValueError):
        document(version)


def test_unfinished_text_cannot_be_published():
    with pytest.raises(ValueError):
        document("1.0", fr="<p><mark>à compléter</mark></p>")
    with pytest.raises(ValueError):
        terms_text.Document("1.0", "31/01/2027", "First.", {})
    with pytest.raises(ValueError):
        terms_text.Document("1.0", "2027-01-31", " ", {})


@pytest.mark.parametrize("before, after, changed, allowed", [
    ("", "", True, True), ("", "1.0", True, True), ("1.0", "1.0", False, True), ("1.0", "1.0", True, False),
    ("1.0", "1.1", True, True), ("1.9", "1.10", True, True), ("1.4", "2.0", True, True), ("1.0", "", False, False),
    ("1.1", "1.0", True, False), ("1.0", "1.2", True, False), ("1.0", "2.1", True, False), ("1.0", "3.0", True, False),
])
def test_a_new_text_needs_the_next_version(before, after, changed, allowed):
    new = document(after, es="<p>nuevo</p>") if changed else document(after)
    assert (terms_text.problem(document(before), new) is None) == allowed


def test_date_cannot_go_back():
    old = document("1.0")
    assert terms_text.problem(old, dataclasses.replace(old, version="1.1", effective="2027-01-30"))
    assert terms_text.problem(old, dataclasses.replace(old, effective="2027-02-01"))


def test_check_and_export_commands(tmp_path, monkeypatch):
    """Dans un vrai dépôt Git, comme GitHub Actions."""
    public = tmp_path / "frontend" / "public"
    public.mkdir(parents=True)
    monkeypatch.setattr(terms_text, "PUBLIC", public)
    monkeypatch.setattr(terms_text.load, "__defaults__", (public,))

    def git(*args):
        return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
                               *args], cwd=tmp_path, check=True, capture_output=True, encoding="utf-8").stdout.strip()

    def write(version, extra=""):
        settings = {"version": version, "effective": "2027-01-31", "changes": "Clearer wording."}
        (public / "terms.json").write_text(json.dumps(settings), encoding="utf-8")
        for lang, text in terms_text.load(BACKEND.parent / "frontend" / "public").sources.items():
            (public / f"terms.{lang}.html").write_text(text + extra, encoding="utf-8")

    def commit():
        git("add", "-A")
        git("commit", "-q", "--allow-empty", "-m", "x")
        return git("rev-parse", "HEAD")

    git("init", "-q")
    empty = commit()
    write("1.0")
    assert terms_text.main("check", empty) == 0  # terms.json n'existait pas
    first = commit()
    write("1.0", "changed")
    assert terms_text.main("check", first) == 1
    write("1.1", "changed")
    assert terms_text.main("check", first) == 0
    with pytest.raises(subprocess.CalledProcessError):
        terms_text.main("check", "0" * 40)

    terms_text.main("export", str(tmp_path / "out"))
    notes = (tmp_path / "out" / "notes.md").read_text(encoding="utf-8")
    assert "Clearer wording." in notes and "not asked again" in notes
    for lang in auth.LANGUAGES:
        digest = hashlib.sha256((tmp_path / "out" / f"terms.{lang}.html").read_bytes()).hexdigest()
        assert f"{digest}  terms.{lang}.html" in notes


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
    google, text = FakeGoogle(), document("1.2")
    store = terms.Firestore(httpx2.MockTransport(google.reply))
    assert not asyncio.run(store.accepted("auth0|1", "1"))
    asyncio.run(store.accept("auth0|1", text, "fr"))
    assert asyncio.run(store.accepted("auth0|1", "1"))
    assert not asyncio.run(store.accepted("auth0|1", "2")) and not asyncio.run(store.accepted("auth0|2", "1"))

    (path, fields), = google.documents.items()
    assert path == "/v1/projects/projet/databases/(default)/documents/users/auth0%7C1/terms/1"
    assert fields["version"] == {"stringValue": "1.2"} and fields["sha256"] == {"stringValue": text.sha256("fr")}
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT[\d:.]+Z", fields["accepted_at"]["timestampValue"])
    asyncio.run(store.accept("auth0|1", text, "es"))  # déjà accepté : la première acceptation reste
    assert google.documents == {path: fields} and fields["lang"] == {"stringValue": "fr"}

    # Un « / » dans un identifiant ne mène pas au document d'un autre compte.
    asyncio.run(store.accept("x/terms/1.0", text, "fr"))
    assert "/users/x%252Fterms%252F1.0/terms/1" in list(google.documents)[1]

    for google.status in (403, 500):
        with pytest.raises(terms.StoreError):
            asyncio.run(store.accepted("auth0|1", "1"))
        with pytest.raises(terms.StoreError):
            asyncio.run(store.accept("auth0|1", text, "fr"))
    google.status = 404  # base absente
    with pytest.raises(terms.StoreError):
        asyncio.run(store.accept("auth0|1", text, "fr"))
