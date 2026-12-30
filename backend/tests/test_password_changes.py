"""Un changement de mot de passe ferme les sessions déjà ouvertes, avec le faux Auth0 de test_auth.py et une fausse base."""

import json
import shutil
import subprocess
import time
import uuid
from types import SimpleNamespace

import pytest
from conftest import BACKEND
from starlette.testclient import TestClient
from test_account import PASSWORD, USER, data, mailer  # noqa: F401  (fixtures)
from test_auth import TERMINAL, auth0, client, sign_in  # noqa: F401
from test_preferences import emulator, store  # noqa: F401

import account
import password_changes
import preferences
import serve
from password_changes import PATH, signature
from sign_in_pages import CHANGED

ACTION = BACKEND.parent / "deploy" / "auth0-password-changed.js"


@pytest.fixture(autouse=True)
def restart(monkeypatch):
    """Comme un redémarrage du serveur : rien en mémoire."""
    def again():
        monkeypatch.setattr(password_changes, "changes", password_changes.PasswordChanges())
    again()
    return again


def device(client):  # noqa: F811
    return TestClient(client.app, base_url="https://tradingdata.fr", follow_redirects=False)


def tell(client, user=USER, after=1.0, secret="secret", **changes):  # noqa: F811
    """Ce que l'Action envoie. `after` : la session s'ouvre dans la même seconde, d'où une date juste après."""
    body = json.dumps({"user_id": user, "at": time.time() + after, **changes}).encode()
    return device(client).post(PATH, content=body, headers={"X-Signature": signature(secret, body)}).status_code


def test_every_device_is_signed_out_at_once(client, auth0, store):  # noqa: F811
    other, bob = device(client), device(client)
    for browser in (client, other):
        sign_in(browser, auth0)
        assert browser.get("/api/me").status_code == 200
    auth0.claims = {"sub": "auth0|2", "email": "bob@example.com"}
    sign_in(bob, auth0)
    time.sleep(0.01)
    assert tell(client, after=0) == 204
    for browser in (client, other):
        response = browser.get("/api/status")
        assert response.status_code == 401 and response.json()["detail"]["code"] == "signed_out"
        assert browser.get("/index.html").status_code == 401 and browser.get("/docs").status_code == 401
        assert browser.patch("/api/me/preferences", json={"lang": "fr"}).status_code == 401
    assert bob.get("/api/me").status_code == 200


def test_the_reason_is_given(client, auth0, store, monkeypatch):  # noqa: F811
    sign_in(client, auth0)
    time.sleep(0.01)
    tell(client, after=0)
    assert client.get("/api/status").status_code == client.get("/api/me").status_code == 401
    for _ in range(3):  # le terminal se recharge à chaque refus : la page d'accueil ne doit pas remplacer l'explication
        assert client.get("/").headers["location"] == CHANGED
    page = client.get(CHANGED)
    assert page.status_code == 200 and "Votre mot de passe a changé" in page.text and "fresh=1" in page.text
    monkeypatch.setattr(serve, "time", SimpleNamespace(time=lambda: time.time() + 61))
    home = client.get("/")
    assert home.status_code == 200 and "/auth/login" in home.text


def test_signing_in_with_the_new_password(client, auth0, store):  # noqa: F811
    assert tell(client, after=3600) == 204  # une horloge en avance ne bloque pas la connexion
    time.sleep(0.01)
    sign_in(client, auth0)
    assert TERMINAL in client.get("/").text and client.get("/api/me").status_code == 200


def test_after_a_restart(client, auth0, store, restart):  # noqa: F811
    sign_in(client, auth0)
    time.sleep(0.01)
    tell(client, after=0)
    restart()
    assert client.get("/api/status").status_code == 401


def test_told_to_another_server(client, auth0, store):  # noqa: F811
    """Les aperçus partagent leur base, mais un seul est prévenu : les autres l'apprennent à l'ouverture du site."""
    sign_in(client, auth0)
    assert client.get("/api/status").status_code == 200
    store.passwords[USER] = time.time()
    assert client.get("/api/status").status_code == 200  # la base n'est pas lue à chaque requête
    assert client.get("/api/me").status_code == 401


def test_asking_for_the_link_signs_nobody_out(client, auth0, store, mailer):  # noqa: F811
    sign_in(client, auth0)
    assert client.post(PASSWORD).status_code == 204 and client.get("/api/me").status_code == 200


def test_only_auth0_can_tell(client, auth0, store):  # noqa: F811
    sign_in(client, auth0)
    body = json.dumps({"user_id": USER, "at": time.time()}).encode()
    for headers in ({}, {"X-Signature": ""}, {"X-Signature": "é"}, {"X-Signature": signature("autre", body)},
                    {"X-Signature": signature("secret", body + b" ")}):
        assert client.post(PATH, content=body, headers={k: v.encode() for k, v in headers.items()}).status_code == 401
    assert client.get(PATH).status_code == 404 and client.post(PATH, content=b"x" * 5000).status_code == 413
    assert not store.passwords and client.get("/api/me").status_code == 200


@pytest.mark.parametrize("changes", [
    {"user_id": None}, {"user_id": "google-oauth2|3"}, {"user_id": 3}, {"at": None}, {"at": "hier"}, {"at": -1},
    {"at": float("nan")}])
def test_unreadable_messages(client, store, changes):  # noqa: F811
    assert tell(client, **changes) == 400 and not store.passwords


def test_the_database_does_not_answer(client, auth0, store, caplog):  # noqa: F811
    store.down = True
    sign_in(client, auth0)
    assert client.get("/api/me").status_code == 200  # une panne ne déconnecte personne
    time.sleep(0.01)
    assert tell(client, after=0) == 503  # l'Action recommence
    assert client.get("/api/me").status_code == 401 and USER not in caplog.text


def test_an_older_message_changes_nothing(client, store):  # noqa: F811
    tell(client, after=0)
    last = store.passwords[USER]
    assert tell(client, after=-100) == 204 and store.passwords[USER] == last


@pytest.mark.skipif(not shutil.which("node"), reason="sans Node.js")
@pytest.mark.parametrize("status", [204, 503])
def test_the_action(client, store, status):  # noqa: F811
    """Le vrai script de l'Action : sa signature est bien celle que le serveur attend."""
    script = f"""
      const sent = []
      globalThis.fetch = async (url, init) => {{ sent.push([String(url), init.method, init.headers['X-Signature'], init.body]); return {{ status: {status} }} }}
      require({json.dumps(str(ACTION))}).onExecutePostChangePassword({{
        user: {{ user_id: '{USER}' }}, secrets: {{ SITE: 'https://tradingdata.fr', CLIENT_SECRET: 'secret' }},
      }}).then(() => 'ok', (e) => e.message).then((end) => console.log(JSON.stringify([end, sent])))"""
    end, sent = json.loads(subprocess.run(["node", "-e", script], capture_output=True, check=True, text=True).stdout)
    assert (end, len(sent)) == ("ok", 1) if status == 204 else ("HTTP 503" in end and len(sent) == 2)
    url, method, signed, body = sent[0]
    assert (url, method) == (f"https://tradingdata.fr{PATH}", "POST")
    assert client.post(PATH, content=body.encode(), headers={"X-Signature": signed}).status_code == 204
    assert abs(store.passwords[USER] - time.time()) < 5


@pytest.mark.skipif(not shutil.which("node"), reason="sans Node.js")
@pytest.mark.parametrize("secrets, expected", [
    ({"CLIENT_SECRET": "x"}, "SITE must look like"),
    ({"SITE": "tradingdata.fr", "CLIENT_SECRET": "x"}, "SITE must look like"),
    ({"SITE": "http://tradingdata.fr", "CLIENT_SECRET": "x"}, "SITE must look like"),
    ({"SITE": "https://tradingdata.fr"}, "CLIENT_SECRET is missing"),
    ({"SITE": " https://tradingdata.fr/ ", "CLIENT_SECRET": "x"}, "TypeError, fetch failed, ENOTFOUND")])
def test_the_action_says_what_is_wrong(secrets, expected):
    script = f"""
      globalThis.fetch = async (url) => {{
        if (String(url) !== 'https://tradingdata.fr{PATH}') throw new Error('adresse')
        throw new TypeError('fetch failed', {{ cause: {{ code: 'ENOTFOUND' }} }})
      }}
      require({json.dumps(str(ACTION))}).onExecutePostChangePassword({{
        user: {{ user_id: '{USER}' }}, secrets: {json.dumps(secrets)} }}).catch((e) => console.log(e.message))"""
    assert expected in subprocess.run(["node", "-e", script], capture_output=True, check=True, text=True).stdout


@emulator
def test_firestore():
    base, user = preferences.Store("essai"), f"auth0|{uuid.uuid4()}"
    assert base.password_changed_at(user) == 0
    base.save_password_change(user, 1_800_000_000.5)
    assert base.password_changed_at(user) == 1_800_000_000.5 and base.read(user) == preferences.Preferences()
    base.write(user, preferences.Preferences(lang="es"))
    base.save_password_change(user, 1_800_000_001)
    assert base.read(user).lang == "es" and base.password_changed_at(user) == 1_800_000_001
    account.Data(base).erase(user)
    assert base.password_changed_at(user) == 0
