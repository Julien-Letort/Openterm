"""Modification et suppression d'un compte, avec un faux Auth0 (connexion et Management API) et une fausse base.

Le test marqué « emulator » parle à un vrai Firestore local : voir test_preferences.py."""

import json
import logging
import os
import subprocess
import sys
import time
import uuid
from types import SimpleNamespace
from urllib.parse import parse_qs, unquote

import httpx2
import pytest
from conftest import BACKEND
from starlette.testclient import TestClient
from test_auth import auth0, client, finish, sign_in, start  # noqa: F401  (fixtures)
from test_preferences import URL as PREFERENCES
from test_preferences import emulator, store  # noqa: F401
from test_terms import Memory, browser

import account
import auth
import preferences

TENANT = "tenant.eu.auth0.com"
USER = "auth0|1"


class FakeTenant:
    """Management API : les personnes inscrites, et de quoi la mettre en panne."""

    def __init__(self):
        self.users, self.status, self.token_status, self.calls = {USER, "auth0|2", "google-oauth2|3"}, None, 200, []
        self.changes = []

    def reply(self, request):
        assert request.url.host == TENANT
        if request.url.path == "/oauth/token":
            form = {key: value[0] for key, value in parse_qs(request.content.decode()).items()}
            assert form == {"grant_type": "client_credentials", "client_id": "m2m", "client_secret": "m2m-secret",
                            "audience": f"https://{TENANT}/api/v2/"}
            return httpx2.Response(self.token_status, json={"access_token": "m2m-token"})
        assert request.headers["authorization"] == "Bearer m2m-token"
        prefix, user = request.url.raw_path.decode().rsplit("/", 1)
        assert prefix == "/api/v2/users"
        self.calls.append((request.method, unquote(user)))
        if self.status == "down":
            raise httpx2.ReadTimeout(f"{request.url}")
        if self.status:
            return httpx2.Response(self.status, json={"message": f"{request.url}"})
        if request.method == "PATCH":
            self.changes.append((unquote(user), json.loads(request.content)))
            return httpx2.Response(200, json={})
        assert request.method == "DELETE"
        self.users.discard(unquote(user))
        return httpx2.Response(204)


class FakeData:
    def __init__(self, choices):
        self.choices, self.at, self.broken = choices, {}, set()

    def _step(self, name):
        if name in self.broken:
            raise ConnectionError("injoignable")

    def mark(self, user):
        self._step("mark")
        self.at[user] = time.time()

    def deleted_at(self, user):
        self._step("read")
        return self.at.get(user)

    def erase(self, user):
        self._step("erase")
        self.choices.saved.pop(user, None)


@pytest.fixture
def tenant(monkeypatch):
    fake = FakeTenant()
    monkeypatch.setattr(account, "management",
                        account.Management(TENANT, "m2m", "m2m-secret", "client", transport=httpx2.MockTransport(fake.reply)))
    return fake


@pytest.fixture
def data(monkeypatch, store):  # noqa: F811
    fake = FakeData(store)
    monkeypatch.setattr(account, "data", fake)
    return fake


def confirm(client, auth0, **claims):  # noqa: F811
    asked = start(client, auth0, "?confirm=1")
    auth0.claims = {**auth0.claims, "auth_time": int(time.time()), **claims}
    return asked, finish(client, auth0)


def code(response):
    return response.status_code, response.json()["detail"]["code"]


def test_deleting_an_account(client, auth0, tenant, data, store):  # noqa: F811
    store.saved["auth0|2"] = {"lang": "en"}
    sign_in(client, auth0)
    client.patch(PREFERENCES, json={"lang": "es"})
    assert client.get("/api/me").json()["user"]["confirmed"] is False
    asked, response = confirm(client, auth0)
    assert asked["prompt"] == "login" and asked["login_hint"] == "ada@example.com"
    assert response.headers["location"] == "/#profile"
    me = client.get("/api/me").json()["user"]
    assert me["deletable"] is True and me["confirmed"] is True
    assert client.delete("/api/me").status_code == 204
    assert tenant.users == {"auth0|2", "google-oauth2|3"} and store.saved == {"auth0|2": {"lang": "en"}}
    assert client.get("/api/me").status_code == 401 and not client.cookies.get(auth.COOKIE)


def test_the_person_comes_from_the_session_only(client, auth0, tenant, data, store):  # noqa: F811
    store.saved["auth0|2"] = {"lang": "en"}
    sign_in(client, auth0)
    confirm(client, auth0)
    response = client.request("DELETE", "/api/me?id=auth0|2&user_id=auth0|2", json={"id": "auth0|2", "sub": "auth0|2"})
    assert response.status_code == 204
    assert {user for _, user in tenant.calls} == {USER} and set(data.at) == {USER}
    assert "auth0|2" in tenant.users and store.saved == {"auth0|2": {"lang": "en"}}


def test_requires_an_account(client, tenant, data):  # noqa: F811
    assert code(client.delete("/api/me")) == (401, "signed_out")
    assert not tenant.calls and not data.at


def test_requires_a_recent_proof_of_identity(client, auth0, tenant, data, monkeypatch):  # noqa: F811
    sign_in(client, auth0)
    assert code(client.delete("/api/me")) == (403, "confirm_identity")
    # Le navigateur a retiré « prompt=login », ou la date est ancienne ou absurde : la connexion ne prouve rien.
    for auth_time in (None, "x", True, int(time.time()) - auth.CONFIRMED_SECONDS - 5):
        confirm(client, auth0, auth_time=auth_time)
        assert client.delete("/api/me").status_code == 403
    confirm(client, auth0, auth_time=time.time() + 100)
    now = time.time()
    monkeypatch.setattr(account.time, "time", lambda: now + auth.CONFIRMED_SECONDS + 1)
    assert code(client.delete("/api/me")) == (403, "confirm_identity")
    assert not tenant.calls and not data.at


def test_an_ordinary_sign_in_is_not_a_proof(client, auth0, tenant, data):  # noqa: F811
    auth0.claims = {"auth_time": int(time.time())}
    sign_in(client, auth0)
    assert client.delete("/api/me").status_code == 403


def test_confirming_with_another_account_changes_nothing(client, auth0, tenant, data):  # noqa: F811
    sign_in(client, auth0)
    _, response = confirm(client, auth0, sub="auth0|2", email="bob@example.com")
    assert response.status_code == 403 and "autre compte" in response.text
    assert client.get("/api/me").json()["user"]["email"] == "ada@example.com"
    assert client.delete("/api/me").status_code == 403 and not tenant.calls


def test_unfinished_confirmations_do_not_fill_the_cookie(client, auth0):  # noqa: F811
    sign_in(client, auth0)
    for _ in range(5):
        start(client, auth0, "?confirm=1")
    assert len(client.cookies[auth.COOKIE]) < 1500
    assert client.get("/api/me").status_code == 200
    client.get("/auth/logout")
    assert "prompt" not in start(client, auth0, "?confirm=1")  # sans session, une connexion ordinaire
    assert finish(client, auth0).headers["location"] == "/"


@pytest.mark.parametrize("broken", ["mark", "erase", "token", "down", 401, 403, 429, 500])
def test_a_failure_is_never_announced_as_a_deletion(client, auth0, tenant, data, store, broken, caplog):  # noqa: F811
    sign_in(client, auth0)
    client.patch(PREFERENCES, json={"lang": "es"})
    confirm(client, auth0)
    if broken in ("mark", "erase"):
        data.broken = {broken}
    elif broken == "token":
        tenant.token_status = 403
    else:
        tenant.status = broken
    with caplog.at_level(logging.INFO, "uvicorn.error"):
        assert code(client.delete("/api/me")) == (503, "deletion_failed")
    assert USER in tenant.users  # la personne peut donc se connecter à nouveau
    assert ("lang" in store.saved.get(USER, {})) == (broken in ("mark", "erase"))
    assert caplog.text and all(secret not in caplog.text for secret in (USER, "auth0%7C1", "ada@", "m2m"))

    data.broken, tenant.status, tenant.token_status = set(), None, 200
    assert client.delete("/api/me").status_code == 204  # la même session recommence, sans autre étape
    assert USER not in tenant.users and USER not in store.saved


def test_already_deleted_at_auth0(client, auth0, tenant, data):  # noqa: F811
    sign_in(client, auth0)
    confirm(client, auth0)
    tenant.status = 404
    assert client.delete("/api/me").status_code == 204


def test_a_failure_of_the_last_pass_is_reported(client, auth0, tenant, data, monkeypatch):  # noqa: F811
    sign_in(client, auth0)
    confirm(client, auth0)
    passes = []
    monkeypatch.setattr(data, "erase", lambda user: passes.append(user) or len(passes) == 2 and data._step("x"))
    data.broken = {"x"}
    assert client.delete("/api/me").status_code == 503
    assert client.delete("/api/me").status_code == 204 and len(passes) == 4


def test_other_devices_cannot_bring_the_data_back(client, auth0, tenant, data, store):  # noqa: F811
    sign_in(client, auth0)
    old, page = client.cookies[auth.COOKIE], TestClient(client.app, base_url="https://tradingdata.fr")
    for other in (client, page):
        other.cookies.set(auth.COOKIE, old, domain="tradingdata.fr")
    client.cookies.clear()
    sign_in(client, auth0)
    confirm(client, auth0)
    assert page.get("/api/me").status_code == 200
    assert client.delete("/api/me").status_code == 204
    assert code(page.patch(PREFERENCES, json={"lang": "fr"})) == (401, "signed_out") and store.saved == {}
    page.cookies.clear()
    page.cookies.set(auth.COOKIE, old, domain="tradingdata.fr")
    assert page.get("/api/me").status_code == 401
    assert not page.cookies.get(auth.COOKIE)


def test_coming_back_with_the_same_google_account(client, auth0, tenant, data, store):  # noqa: F811
    auth0.claims = {"sub": "google-oauth2|3"}
    sign_in(client, auth0)
    confirm(client, auth0)
    old = client.cookies[auth.COOKIE]
    assert client.delete("/api/me").status_code == 204 and tenant.calls == [("DELETE", "google-oauth2|3")]
    sign_in(client, auth0)  # même identifiant, mais un nouveau compte
    assert client.patch(PREFERENCES, json={"lang": "es"}).status_code == 204
    assert store.saved == {"google-oauth2|3": {"lang": "es"}}
    client.cookies.clear()
    client.cookies.set(auth.COOKIE, old, domain="tradingdata.fr")
    assert client.patch(PREFERENCES, json={"lang": "fr"}).status_code == 401
    assert store.saved == {"google-oauth2|3": {"lang": "es"}}


def test_a_deleted_account_cannot_accept_the_terms(auth0, tenant, data):  # noqa: F811
    memory = Memory()
    first, second = browser(auth0, memory), browser(auth0, memory)
    sign_in(first, auth0)
    sign_in(second, auth0)
    data.mark(USER)
    response = second.post("/auth/terms", data={"version": "1.0", "accept": "yes"})
    assert (response.status_code, response.headers["location"]) == (303, "/")
    assert not memory.saved and second.get("/auth/terms").status_code == 401


def test_confirming_keeps_the_acceptance_of_the_terms(auth0, tenant, data):  # noqa: F811
    site = browser(auth0, Memory())
    sign_in(site, auth0)
    assert site.delete("/api/me").status_code == 401
    site.post("/auth/terms", data={"version": "1.0", "accept": "yes"})
    confirm(site, auth0)
    assert site.get("/api/me").json()["user"]["confirmed"] is True
    assert site.delete("/api/me").status_code == 204


def test_modules_register_their_own_data(client, auth0, tenant, data, monkeypatch):  # noqa: F811
    monkeypatch.setattr(account, "_erasers", [])
    erased, broken = [], [True]

    @account.erases
    def erase_ledger(user_id):
        if broken:
            raise ValueError(user_id)
        erased.append(user_id)

    sign_in(client, auth0)
    confirm(client, auth0)
    assert client.delete("/api/me").status_code == 503 and USER in tenant.users
    broken.clear()
    assert client.delete("/api/me").status_code == 204 and set(erased) == {USER}


@pytest.mark.parametrize("missing", ["management", "data"])
def test_not_offered_without_its_settings(client, auth0, tenant, data, monkeypatch, missing):  # noqa: F811
    monkeypatch.setattr(account, missing, None)
    sign_in(client, auth0)
    confirm(client, auth0)
    assert client.get("/api/me").json()["user"]["deletable"] is False
    assert code(client.delete("/api/me")) == (503, "deletion_unavailable")
    assert client.patch(PREFERENCES, json={"lang": "es"}).status_code == 204 and not tenant.calls
    with pytest.raises(account.Failed):
        account.delete(USER)


def test_the_site_works_when_deletions_cannot_be_read(client, auth0, data):  # noqa: F811
    data.broken = {"read"}
    sign_in(client, auth0)
    assert client.get("/api/me").status_code == 200


@pytest.mark.parametrize("settings, starts", [
    ({}, True), ({"DOMAIN": TENANT}, True), ({"DOMAIN": TENANT, "CLIENT_ID": "a", "CLIENT_SECRET": "b\n"}, True),
    ({"DOMAIN": TENANT, "CLIENT_ID": "a"}, False), ({"DOMAIN": TENANT, "CLIENT_SECRET": "b"}, False),
    ({"CLIENT_ID": "a", "CLIENT_SECRET": "b"}, False),
])
def test_settings_go_together(settings, starts):
    result = subprocess.run([sys.executable, "-c", "import account; print(account.management is not None)"], cwd=BACKEND,
                            capture_output=True, env={**os.environ, "PYTHONIOENCODING": "utf-8",
                                                      **{f"AUTH0_MANAGEMENT_{k}": v for k, v in settings.items()}})
    assert (result.returncode == 0) == starts
    if starts:
        assert result.stdout.strip().decode() == str(len(settings) == 3)
    else:
        assert b"AUTH0_MANAGEMENT_CLIENT_SECRET" in result.stderr


def test_previews_never_get_the_management_credentials():
    """Le tenant Auth0 est commun : le code d'une pull request pourrait supprimer les comptes de production."""
    workflow = (BACKEND.parent / ".github" / "workflows" / "preview.yml").read_text(encoding="utf-8")
    assert "MANAGEMENT" not in workflow and "management" not in workflow


@pytest.fixture
def mailer(monkeypatch):
    """Adresse publique d'Auth0 qui envoie le lien de changement de mot de passe."""
    fake = SimpleNamespace(sent=[], status=200)

    def reply(request):
        assert str(request.url) == "https://login.example.com/dbconnections/change_password"
        fake.sent.append(json.loads(request.content))
        return httpx2.Response(fake.status, text="We've just sent you an email to reset your password.")

    monkeypatch.setattr(account, "passwords",
                        account.Passwords("login.example.com", "client", "Base", transport=httpx2.MockTransport(reply)))
    return fake


NAME, EMAIL, PASSWORD = "/api/me/name", "/api/me/email", "/api/me/password"


def me(client):  # noqa: F811
    return client.get("/api/me").json()["user"]


def test_changing_the_name(client, auth0, tenant):  # noqa: F811
    sign_in(client, auth0)
    assert me(client)["editable"] is True
    assert client.put(NAME, json={"name": "  Zoë 李 "}).status_code == 204
    assert tenant.changes == [(USER, {"name": "Zoë 李"})] and me(client)["name"] == "Zoë 李"


@pytest.mark.parametrize("name", ["", "  ", "x" * 101, "a\nb", "<b>x</b>", "http://example.com", "a@b", None, 3])
def test_bad_names_are_refused(client, auth0, tenant, name):  # noqa: F811
    sign_in(client, auth0)
    assert client.put(NAME, json={"name": name}).status_code == 422
    assert not tenant.calls and me(client)["name"] is None


def test_changing_the_address(client, auth0, tenant):  # noqa: F811
    sign_in(client, auth0)
    assert code(client.put(EMAIL, json={"email": "new@example.com"})) == (403, "confirm_identity") and not tenant.calls
    confirm(client, auth0)
    assert client.put(EMAIL, json={"email": " New@Example.com "}).status_code == 204
    # Jamais déclarée confirmée par nous : c'est le lien envoyé par Auth0 qui le fait.
    assert tenant.changes == [(USER, {"email": "new@example.com", "email_verified": False, "verify_email": True,
                                      "client_id": "client"})]
    assert me(client)["email"] == "new@example.com" and me(client)["unconfirmed"] is True


def test_an_unconfirmed_address_cannot_sign_in_but_can_be_corrected(client, auth0, tenant, mailer):  # noqa: F811
    sign_in(client, auth0)
    confirm(client, auth0)
    client.put(EMAIL, json={"email": "typo@example.com"})
    assert code(client.post(PASSWORD)) == (409, "email_unconfirmed") and not mailer.sent
    auth0.claims = {"email": "typo@example.com", "email_verified": False}
    _, response = confirm(client, auth0)
    assert response.status_code == 302 and me(client)["unconfirmed"] is True and me(client)["confirmed"] is True
    assert client.put(EMAIL, json={"email": "good@example.com"}).status_code == 204

    other = TestClient(client.app, base_url="https://tradingdata.fr", follow_redirects=False)
    assert sign_in(other, auth0).status_code == 403 and other.get("/api/me").status_code == 401
    auth0.claims = {"email": "good@example.com", "email_verified": True}
    sign_in(other, auth0)
    assert me(other)["unconfirmed"] is False


@pytest.mark.parametrize("email", ["", "x", "a@b", "a b@example.com", "a@example.com,b@example.com", "a@b.c@d.e",
                                   "x" * 250 + "@example.com", "<a@example.com>", None])
def test_bad_addresses_are_refused(client, auth0, tenant, email):  # noqa: F811
    sign_in(client, auth0)
    confirm(client, auth0)
    assert client.put(EMAIL, json={"email": email}).status_code == 422 and not tenant.calls


@pytest.mark.parametrize("status, expected", [(400, (409, "email_refused")), (409, (409, "email_refused")),
                                              (403, (503, "account_not_changed")), ("down", (503, "account_not_changed"))])
def test_a_change_refused_by_auth0_is_not_shown_as_done(client, auth0, tenant, status, expected, caplog):  # noqa: F811
    sign_in(client, auth0)
    confirm(client, auth0)
    before, tenant.status = me(client), status
    with caplog.at_level(logging.INFO, "uvicorn.error"):
        assert code(client.put(EMAIL, json={"email": "new@example.com"})) == expected
        assert code(client.put(NAME, json={"name": "Ada"})) == (503, "account_not_changed")
    assert me(client) == before and "new@" not in caplog.text and "auth0" not in caplog.text


def test_the_current_address_is_not_a_change(client, auth0, tenant):  # noqa: F811
    sign_in(client, auth0)
    confirm(client, auth0)
    assert code(client.put(EMAIL, json={"email": "ADA@example.com"})) == (409, "email_refused") and not tenant.calls


def test_the_password_link_goes_to_the_address_of_the_account(client, auth0, mailer):  # noqa: F811
    sign_in(client, auth0)  # possible sans la Management API
    assert client.post(f"{PASSWORD}?email=eve@example.com", json={"email": "eve@example.com"}).status_code == 204
    assert mailer.sent == [{"client_id": "client", "connection": "Base", "email": "ada@example.com"}]
    mailer.status = 429
    assert code(client.post(PASSWORD)) == (503, "password_link_failed")


def test_google_accounts_are_managed_by_google(client, auth0, tenant, mailer):  # noqa: F811
    auth0.claims = {"sub": "google-oauth2|3"}
    sign_in(client, auth0)
    confirm(client, auth0)
    assert me(client)["password"] is False and me(client)["editable"] is False
    for response in (client.put(NAME, json={"name": "Ada"}), client.put(EMAIL, json={"email": "new@example.com"}),
                     client.post(PASSWORD)):
        assert code(response) == (403, "account_not_editable")
    assert not tenant.calls and not mailer.sent


def test_nobody_can_change_someone_else(client, auth0, tenant, mailer):  # noqa: F811
    for response in (client.put(NAME, json={"name": "Eve"}), client.put(EMAIL, json={"email": "eve@example.com"}),
                     client.post(PASSWORD)):
        assert code(response) == (401, "signed_out")
    sign_in(client, auth0)
    confirm(client, auth0)
    for key in ("id", "user_id", "sub"):
        assert client.put(NAME, json={"name": "Eve", key: "auth0|2"}).status_code == 422
        assert client.put(EMAIL, json={"email": "eve@example.com", key: "auth0|2"}).status_code == 422
        assert client.put(f"{NAME}?{key}=auth0|2", json={"name": "Eve"}).status_code == 204
    assert {user for user, _ in tenant.changes} == {USER}


def test_a_deleted_account_cannot_be_changed(client, auth0, tenant, data, mailer):  # noqa: F811
    for call in (lambda: client.put(NAME, json={"name": "Ada"}), lambda: client.post(PASSWORD)):
        sign_in(client, auth0)
        data.mark(USER)
        assert call().status_code == 401
    assert not tenant.calls and not mailer.sent


def test_not_editable_without_the_management_api(client, auth0, monkeypatch):  # noqa: F811
    monkeypatch.setattr(account, "management", None)
    sign_in(client, auth0)
    assert me(client)["editable"] is False and me(client)["password"] is True
    assert code(client.put(NAME, json={"name": "Ada"})) == (403, "account_not_editable")


@emulator
def test_firestore(monkeypatch):
    monkeypatch.setattr(account, "BATCH", 3)  # plusieurs lots
    base = preferences.Store("essai")
    data, user, other = account.Data(base), f"google-oauth2|a/b.{uuid.uuid4()}", f"auth0|{uuid.uuid4()}"
    for person in (user, other):
        assert base.write(person, preferences.Preferences(lang="fr"))
        document = base.document(person)
        document.collection("terms").document("1").set({"version": "1.0"})
        for n in range(7):
            document.collection("ledger").document(str(n)).collection("lines").document("a").set({"n": n})

    monkeypatch.setattr(account, "data", data)
    monkeypatch.setattr(account, "management", SimpleNamespace(delete=lambda _: None))
    session = {"user": {"id": user}, "since": time.time()}
    assert not account.is_deleted(session)
    account.delete(user)
    assert account.is_deleted(session) and account.is_deleted({"user": {"id": user}})
    assert not account.is_deleted({**session, "since": time.time()}) and not account.is_deleted({"user": {"id": other}})

    def kept(person):
        document = base.document(person)
        lines = base.client.collection_group("lines").stream()
        return (document.get().exists, [c.id for c in document.collections()],
                sum(line.reference.path.startswith(document.path + "/") for line in lines))

    assert kept(user) == (False, [], 0) and kept(other) == (True, ["ledger", "terms"], 7)
    account.delete(user)  # sans dommage une seconde fois
    trace = data._trace(user).get().to_dict()
    assert set(trace) == {"at", "expires"} and user not in data._trace(user).path
