"""Préférences d'un compte. Les tests marqués « emulator » parlent à un vrai Firestore local :

    gcloud emulators firestore start --host-port=localhost:8085
    FIRESTORE_EMULATOR_HOST=localhost:8085 python -m pytest backend/tests/test_preferences.py
"""

import os
import socket
import time
import uuid

import pytest
from test_auth import auth0, client, sign_in  # noqa: F401  (fixtures)

import preferences
from preferences import Preferences, Store

emulator = pytest.mark.skipif(not os.environ.get("FIRESTORE_EMULATOR_HOST"), reason="sans émulateur Firestore")
URL = "/api/me/preferences"
NOTHING = {"lang": None, "dates": None, "watchlist": None, "layouts": None}
LAYOUT = {"name": "MATIN 2", "items": [{"i": "MAIN", "x": 0, "y": 0, "w": 24, "h": 24}]}


class FakeStore:
    def __init__(self):
        self.saved, self.down, self.passwords = {}, False, {}

    def read(self, user_id):
        return None if self.down else Preferences(**self.saved.get(user_id, {}))

    def write(self, user_id, changes):
        if not self.down:
            self.saved.setdefault(user_id, {}).update(changes.model_dump(exclude_unset=True))
        return not self.down

    def password_changed_at(self, user_id):
        if self.down:
            raise ConnectionError("injoignable")
        return self.passwords.get(user_id, 0.0)

    def save_password_change(self, user_id, at):
        if self.down:
            raise ConnectionError("injoignable")
        self.passwords[user_id] = at


@pytest.fixture
def store(monkeypatch):
    fake = FakeStore()
    monkeypatch.setattr(preferences, "store", fake)
    return fake


def saved(client):  # noqa: F811
    return client.get("/api/me").json()["user"]["preferences"]


def test_language_is_kept_with_the_account(client, auth0, store):  # noqa: F811
    sign_in(client, auth0)
    assert saved(client) == NOTHING
    assert client.patch(URL, json={"lang": "es"}).status_code == 204
    assert saved(client) == NOTHING | {"lang": "es"} and store.saved == {"auth0|1": {"lang": "es"}}


def test_date_format_is_kept_with_the_account(client, auth0, store):  # noqa: F811
    sign_in(client, auth0)
    client.patch(URL, json={"lang": "es"})
    for dates in ("dmy", "mdy", "ymd", "auto"):
        assert client.patch(URL, json={"dates": dates}).status_code == 204
        assert saved(client) == NOTHING | {"lang": "es", "dates": dates}
    assert client.patch(URL, json={"dates": "dd/mm"}).status_code == 422


def test_watchlist_and_layouts_are_kept_with_the_account(client, auth0, store):  # noqa: F811
    sign_in(client, auth0)
    symbols = ["AAPL", "MC.PA", "^GSPC", "EURUSD=X", "BRK-B"]
    assert client.patch(URL, json={"watchlist": symbols}).status_code == 204
    assert client.patch(URL, json={"layouts": [LAYOUT]}).status_code == 204
    assert saved(client) == NOTHING | {"watchlist": symbols, "layouts": [LAYOUT]}
    # Une liste vide est un choix, à ne pas confondre avec « rien d'enregistré ».
    assert client.patch(URL, json={"watchlist": [], "layouts": []}).status_code == 204
    assert saved(client) == NOTHING | {"watchlist": [], "layouts": []}


def test_one_person_cannot_reach_the_choices_of_another(client, auth0, store):  # noqa: F811
    sign_in(client, auth0)
    first = {"lang": "es", "watchlist": ["AAPL"], "layouts": [LAYOUT]}
    client.patch(URL, json=first)
    client.get("/auth/logout")
    auth0.claims = {"sub": "auth0|2"}
    sign_in(client, auth0)
    assert saved(client) == NOTHING
    assert client.patch(URL, json={"lang": "en", "id": "auth0|1"}).status_code == 422
    assert client.patch(f"{URL}?id=auth0|1&user_id=auth0|1", json={"watchlist": []}).status_code == 204
    assert store.saved == {"auth0|1": first, "auth0|2": {"watchlist": []}}


def test_preferences_require_an_account(client, store):  # noqa: F811
    response = client.patch(URL, json={"lang": "es"})
    assert response.status_code == 401 and response.json()["detail"]["code"] == "signed_out"
    assert store.saved == {}


@pytest.mark.parametrize("body", [
    {"lang": "de"}, {"lang": 1}, {"other": "x"}, [], None,
    {"watchlist": "AAPL"}, {"watchlist": ["<script>"]}, {"watchlist": [""]}, {"watchlist": ["AAPL"] * 201},
    {"layouts": [{**LAYOUT, "name": ""}]}, {"layouts": [{**LAYOUT, "items": []}]}, {"layouts": [LAYOUT] * 101},
    {"layouts": [{**LAYOUT, "items": [{**LAYOUT["items"][0], "x": -1}]}]}, {"layouts": [{**LAYOUT, "other": 1}]},
])
def test_unknown_choices_are_refused(client, auth0, store, body):  # noqa: F811
    sign_in(client, auth0)
    assert client.patch(URL, json=body).status_code == 422
    assert store.saved == {}


@pytest.mark.parametrize("configured", [True, False])
def test_the_site_works_without_the_database(client, auth0, store, monkeypatch, configured):  # noqa: F811
    store.down = True
    if not configured:
        monkeypatch.setattr(preferences, "store", None)
    sign_in(client, auth0)
    assert client.get("/api/me").json()["user"]["email"] == "ada@example.com" and saved(client) is None
    response = client.patch(URL, json={"lang": "es"})
    assert response.status_code == 503 and response.json()["detail"]["code"] == "preferences_not_saved"


def test_one_unreadable_choice_does_not_lose_the_others():
    read = preferences.readable({"lang": "de", "watchlist": ["AAPL"], "layouts": [{"name": "X"}], "theme": "clair"})
    assert read == Preferences(watchlist=["AAPL"])


def test_an_unreachable_database_does_not_block(monkeypatch):
    with socket.socket() as free:
        free.bind(("localhost", 0))
        monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", f"localhost:{free.getsockname()[1]}")
    store = Store("essai")
    start = time.monotonic()
    assert store.read("auth0|1") is None
    assert store.write("auth0|1", Preferences(lang="fr")) is False
    assert time.monotonic() - start < 3 * preferences.SECONDS


@emulator
def test_firestore():
    store, user = Store("essai"), f"google-oauth2|a/b.{uuid.uuid4()}"
    assert store.read(user) == Preferences()
    assert store.write(user, Preferences(lang="fr")) and store.write(user, Preferences(lang="en"))
    assert Store("essai").read(user) == Preferences(lang="en") and store.read(user + "x") == Preferences()

    document = store.document(user)
    assert set(document.get().to_dict()) == {"preferences", "updated"}
    # Une autre version a pu écrire d'autres choix : on les ignore, sans les effacer.
    document.set({"preferences": {"theme": "clair"}}, merge=True)
    assert store.read(user) == Preferences(lang="en")
    assert store.write(user, Preferences(lang="es"))
    assert document.get().to_dict()["preferences"] == {"theme": "clair", "lang": "es"}
    document.set({"preferences": {"lang": "de"}}, merge=True)
    assert store.read(user) == Preferences()

    # Une liste enregistrée remplace la précédente, et ne touche pas aux autres choix.
    assert store.write(user, Preferences(watchlist=["AAPL", "MC.PA"], layouts=[LAYOUT, {**LAYOUT, "name": "SOIR"}]))
    assert store.write(user, Preferences(layouts=[LAYOUT]))
    assert store.read(user) == Preferences(watchlist=["AAPL", "MC.PA"], layouts=[LAYOUT])
    assert store.write(user, Preferences(watchlist=[]))
    assert store.read(user) == Preferences(watchlist=[], layouts=[LAYOUT])
