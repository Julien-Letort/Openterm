"""Pages autour de la connexion, avec le faux Auth0 de test_auth.py et la fausse Management API de test_account.py."""

import re
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest
from conftest import BACKEND
from starlette.testclient import TestClient
from test_account import tenant  # noqa: F401  (fixture)
from test_auth import auth0, client, sign_in, start  # noqa: F401  (fixtures)
from test_serve import loaded

import account
import auth
import serve
import sign_in_pages
from sign_in_pages import CHANGED, CONFIRM, FAILED, OTHER

RESEND = f'action="{CONFIRM}'


@pytest.fixture(autouse=True)
def nothing_sent(monkeypatch):
    monkeypatch.setattr(sign_in_pages, "_sent", {})


@pytest.fixture
def signed_up(client, auth0, tenant):  # noqa: F811
    auth0.claims = {"email_verified": False}
    assert sign_in(client, auth0).headers["location"] == CONFIRM
    return client


def notice(page):
    found = re.search(r'role="status">(.*?)<', page.text)
    return found and found[1]


def test_reloading_after_signing_up(signed_up):
    for _ in range(3):
        page = signed_up.get(CONFIRM)
        assert page.status_code == 200 and page.headers["cache-control"] == "no-store"
        assert "Confirmez votre adresse" in page.text and "<strong>ada@example.com</strong>" in page.text
        assert notice(page) is None and RESEND in page.text


def test_an_unconfirmed_address_opens_nothing(signed_up):
    for path in ("/index.html", "/api/me", "/api/status", "/docs", "/terms"):
        assert signed_up.get(path).status_code == 401
    assert signed_up.delete("/api/me").status_code == 401
    assert signed_up.patch("/api/me/preferences", json={"lang": "fr"}).status_code == 401


def test_once_the_address_is_confirmed(signed_up, auth0):  # noqa: F811
    auth0.claims = {}
    response = sign_in(signed_up, auth0)
    assert response.headers["location"] == "/" and signed_up.get("/api/me").status_code == 200
    assert signed_up.get(CONFIRM).headers["location"] == "/"


def test_still_not_confirmed(signed_up, auth0):  # noqa: F811
    assert "fresh=1" not in button(signed_up.get(CONFIRM))
    sign_in(signed_up, auth0)
    page = signed_up.get(CONFIRM)
    assert "pas encore confirmée" in notice(page)
    # Auth0 peut garder l'ancien état : cette fois, la personne s'identifie à nouveau.
    asked = parse_qs(urlsplit(signed_up.get(button(page)).headers["location"]).query)
    assert asked["prompt"] == ["login"] and asked["login_hint"] == ["ada@example.com"]


def button(page):
    return re.search(r'class="button" href="([^"]+)"', page.text)[1].replace("&amp;", "&")


def test_another_address(signed_up, auth0):  # noqa: F811
    link = re.search(r'href="([^"]+signup=1[^"]*)"', signed_up.get(CONFIRM).text)[1].replace("&amp;", "&")
    auth0.asked = {k: v[0] for k, v in parse_qs(urlsplit(signed_up.get(link).headers["location"]).query).items()}
    assert auth0.asked["prompt"] == "login" and auth0.asked["screen_hint"] == "signup"
    assert "login_hint" not in auth0.asked
    auth0.claims = {"sub": "auth0|9", "email": "good@example.com", "email_verified": False}
    signed_up.get("/auth/callback", params={"code": "c", "state": auth0.asked["state"]})
    page = signed_up.get(CONFIRM)
    assert "good@example.com" in page.text and "ada@" not in page.text and notice(page) is None


def test_sending_the_email_again(signed_up, tenant, monkeypatch):  # noqa: F811
    now = [1000.0]
    monkeypatch.setattr(sign_in_pages, "time", SimpleNamespace(time=lambda: now[0]))  # pas l'horloge de la session

    def ask():
        response = signed_up.post(f"{CONFIRM}?user_id=auth0|2", data={"user_id": "auth0|2", "email": "eve@example.com"})
        assert (response.status_code, response.headers["location"]) == (303, CONFIRM)
        return notice(signed_up.get(CONFIRM))

    assert "Demande envoyée" in ask() and notice(signed_up.get(CONFIRM)) is None  # dit une seule fois
    assert "déjà été demandé" in ask()
    assert tenant.sent == [{"user_id": "auth0|1", "client_id": "client"}]
    for _ in range(sign_in_pages.SENT_PER_DAY + 2):
        now[0] += sign_in_pages.WAIT_SECONDS + 1
        ask()
    assert len(tenant.sent) == sign_in_pages.SENT_PER_DAY
    now[0] += sign_in_pages.DAY_SECONDS
    assert "Demande envoyée" in ask() and len(sign_in_pages._sent) == 1


def test_an_old_cookie_does_not_reset_the_limit(signed_up, tenant):  # noqa: F811
    cookie = signed_up.cookies[auth.COOKIE]
    for _ in range(3):
        signed_up.cookies.clear()
        signed_up.post(CONFIRM, headers={"Cookie": f"{auth.COOKIE}={cookie}"})
    assert len(tenant.sent) == 1


@pytest.mark.parametrize("status", [400, 403, 429, 500])
def test_an_email_not_sent_is_not_announced(signed_up, tenant, status, caplog):  # noqa: F811
    tenant.status = status
    signed_up.post(CONFIRM)
    assert "n'a pas pu être envoyé" in notice(signed_up.get(CONFIRM))
    assert "auth0|1" not in caplog.text and "ada@" not in caplog.text


def test_without_the_management_api(signed_up, monkeypatch):
    monkeypatch.setattr(account, "management", None)
    page = signed_up.get(CONFIRM)
    assert page.status_code == 200 and RESEND not in page.text
    signed_up.post(CONFIRM)
    assert "n'a pas pu être envoyé" in notice(signed_up.get(CONFIRM))


def test_nobody_else_can_ask_for_an_email(client, auth0, tenant):  # noqa: F811
    assert client.post(CONFIRM).headers["location"] == client.get(CONFIRM).headers["location"] == "/"
    sign_in(client, auth0)
    assert client.post(CONFIRM).headers["location"] == "/" and not tenant.sent
    assert client.get("/api/me").json()["user"]["email"] == "ada@example.com"


def test_the_address_is_escaped(client, auth0, tenant):  # noqa: F811
    auth0.claims = {"email_verified": False, "email": '"<img src=x>"@example.com'}
    sign_in(client, auth0)
    page = client.get(CONFIRM).text
    assert "<img src=x>" not in page and "&lt;img src=x&gt;" in page


def test_one_language_at_a_time(client, auth0, tenant):  # noqa: F811
    auth0.claims = {"email_verified": False}
    start(client, auth0, "?lang=es&signup=1")  # langue de la page d'accueil, avant celle du navigateur
    client.get("/auth/callback", params={"code": "c", "state": auth0.asked["state"]}, headers={"Accept-Language": "en"})
    page = client.get(CONFIRM, headers={"Accept-Language": "en"})
    assert '<html lang="es">' in page.text and "Confirme su correo" in page.text and "Confirmez" not in page.text
    assert '<html lang="en">' in client.get(f"{CONFIRM}?lang=en").text
    assert '<html lang="en">' in client.get(CONFIRM).text  # gardée
    assert '<html lang="en">' in client.get(f"{CONFIRM}?lang=de").text
    assert "lang=en" in button(client.get(CONFIRM))


@pytest.mark.parametrize("lang", auth.LANGUAGES)
@pytest.mark.parametrize("path, status", [(FAILED, 403), (OTHER, 403), (CHANGED, 200), ("/index.html", 401)])
def test_every_page_in_every_language(client, lang, path, status):  # noqa: F811
    for page in (client.get(path, headers={"Accept-Language": lang}), client.get(f"{path}?lang={lang}")):
        assert page.status_code == status and f'<html lang="{lang}">' in page.text and page.text.count("<h1>") == 1
        assert loaded(page.text) <= serve.PUBLIC
        for link in ("/terms.", "/home.css"):
            assert link in page.text


def test_every_text_exists_in_every_language():
    texts = sign_in_pages.TEXTS
    assert set(texts) == set(auth.LANGUAGES)
    assert len({frozenset(text) for text in texts.values()}) == 1
    for text in texts.values():
        assert len(text["footer"]) == 3 and text["confirm_text"].count("{email}") == 1
        assert all((BACKEND.parent / "frontend" / "public" / path[1:]).exists() for path, _ in text["footer"])


def test_with_the_shared_password():
    page = TestClient(serve.app).get("/", headers={"Accept-Language": "en"})
    assert page.status_code == 401 and "/auth/" not in page.text and "<nav" not in page.text
