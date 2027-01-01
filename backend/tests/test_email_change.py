"""Changer d'adresse e-mail, avec un faux Auth0 et un faux Resend."""

import json
import logging
import os
import re
import subprocess
import sys
import time

import httpx2
import pytest
from conftest import BACKEND
from test_account import USER, code, confirm, data, me, tenant  # noqa: F401  (fixtures)
from test_auth import auth0, client, sign_in  # noqa: F401
from test_preferences import store  # noqa: F401

import account
import auth
import email_change
import emails
import sign_in_pages

URL, NEW = "/api/me/email", "new@example.com"


class FakeResend:
    def __init__(self):
        self.sent, self.status = [], 200

    def reply(self, request):
        assert str(request.url) == "https://api.resend.com/emails" and request.headers["authorization"] == "Bearer key"
        if self.status == "down":
            raise httpx2.ReadTimeout("new@example.com")
        if self.status == 200:
            self.sent.append(json.loads(request.content))
        return httpx2.Response(self.status, json={"id": "1"})

    @property
    def code(self):
        return re.search(r"^\d{6}$", self.sent[-1]["text"], re.M).group()


@pytest.fixture
def resend(monkeypatch):
    fake = FakeResend()
    monkeypatch.setattr(emails, "sender", emails.Sender("key", "noreply@tradingdata.fr",
                                                        transport=httpx2.MockTransport(fake.reply)))
    monkeypatch.setattr(sign_in_pages, "_sent", {})
    monkeypatch.setattr(email_change, "_wrong", {})
    return fake


@pytest.fixture
def ready(client, auth0, tenant, resend):  # noqa: F811
    """Personne qui vient de s'identifier."""
    sign_in(client, auth0)
    confirm(client, auth0)
    return client


def ask(client, email=NEW, lang="fr"):  # noqa: F811
    return client.put(URL, json={"email": email, "lang": lang})


def give(client, value, lang="fr"):  # noqa: F811
    return client.post(URL, json={"code": value, "lang": lang})


def wrong(value):
    return f"{(int(value) + 1) % 10 ** 6:06}"


def test_changing_the_address(ready, tenant, resend):  # noqa: F811
    assert me(ready)["email_editable"] is True and me(ready)["email_pending"] is None
    assert ask(ready, "  New@Example.com ").status_code == 204
    message = resend.sent[0]
    assert message["to"] == [NEW] and message["from"] == "tradingdata.fr <noreply@tradingdata.fr>"
    assert resend.code not in message["subject"]
    assert not tenant.calls and me(ready)["email"] == "ada@example.com" and me(ready)["email_pending"] == NEW

    given = resend.code
    assert give(ready, f" {given[:3]} {given[3:]} ").status_code == 204
    assert tenant.changes == [(USER, {"email": NEW, "email_verified": True, "verify_email": False})]
    assert me(ready)["email"] == NEW and me(ready)["email_pending"] is None
    assert len(resend.sent) == 2 and resend.sent[1]["to"] == ["ada@example.com"]
    assert NEW not in resend.sent[1]["text"]
    assert code(give(ready, given)) == (400, "email_code_expired") and len(tenant.changes) == 1


@pytest.mark.parametrize("lang, subject", [("fr", "Votre code"), ("en", "Your confirmation"), ("es", "Su código")])
def test_messages_are_in_the_language_of_the_page(ready, resend, lang, subject):
    ask(ready, lang=lang)
    assert resend.sent[0]["subject"].startswith(subject)


def test_texts_are_the_same_in_each_language():
    assert set(email_change.TEXTS) == set(auth.LANGUAGES)
    for text in email_change.TEXTS.values():
        assert text.keys() == email_change.TEXTS["fr"].keys() and text["code_text"].count("{code}") == 1
        assert str(email_change.CODE_SECONDS // 60) in text["code_text"]


def test_requires_a_recent_proof_of_identity(client, auth0, tenant, resend):  # noqa: F811
    sign_in(client, auth0)
    assert code(ask(client)) == (403, "confirm_identity") and not resend.sent


@pytest.mark.parametrize("email", ["", "x", "a@b", "a@@b.fr", "a b@c.fr", "a@b.fr\nBcc: c@d.fr", "a@b.fr, c@d.fr", "<a@b.fr>",
                                   "a..b@c.fr", ".a@b.fr", "a@-b.fr", "a@b..fr", "a@1.2.3.4", "é@b.fr", "a@b.fr\n",
                                   "a" * 65 + "@b.fr", "a@" + "b." * 126 + "fr"])
def test_bad_addresses_are_refused(ready, resend, email):
    if email == "a@b.fr\n":  # les espaces autour sont retirés
        assert ask(ready, email).status_code == 204
        return
    assert code(ask(ready, email)) == (400, "email_invalid") and not resend.sent


@pytest.mark.parametrize("email", ["a@b.fr", "ada.l+x_y-z@mail.example.co.uk", "o'neil@x.museum", "1@2.fr", "a@b.xn--p1ai"])
def test_ordinary_addresses_are_accepted(ready, email):
    assert ask(ready, email).status_code == 204


def test_the_same_address_is_refused(ready, resend):
    assert code(ask(ready, "ADA@example.com")) == (400, "email_same") and not resend.sent


def test_a_code_allows_five_tries_even_with_an_old_cookie(ready, tenant, resend):  # noqa: F811
    ask(ready)
    good, cookie = resend.code, ready.cookies[auth.COOKIE]
    for _ in range(email_change.TRIES):
        ready.cookies.clear()
        ready.cookies.set(auth.COOKIE, cookie, domain="tradingdata.fr")
        assert code(give(ready, wrong(good))) == (400, "email_code_wrong")
    assert code(give(ready, good)) == (400, "email_code_expired") and not tenant.calls


def test_a_code_expires(ready, tenant, resend, monkeypatch):  # noqa: F811
    ask(ready)
    now = time.time()
    monkeypatch.setattr(email_change.time, "time", lambda: now + email_change.CODE_SECONDS + 1)
    assert me(ready)["email_pending"] is None
    assert code(give(ready, resend.code)) == (400, "email_code_expired") and not tenant.calls


def test_only_the_last_code_works(ready, resend, tenant, monkeypatch):  # noqa: F811
    ask(ready)
    first = resend.code
    monkeypatch.setattr(sign_in_pages, "_sent", {})
    ask(ready, "other@example.com")
    if first != resend.code:
        assert code(give(ready, first)) == (400, "email_code_wrong")
    assert give(ready, resend.code).status_code == 204 and tenant.changes[0][1]["email"] == "other@example.com"


def test_the_cookie_does_not_reveal_the_code(ready, resend):
    """Son propriétaire peut le lire : il ne doit pas pouvoir confirmer une adresse qui n'est pas à lui."""
    ask(ready)
    asked = {"email": NEW, "until": 1.0}
    assert resend.code not in ready.cookies[auth.COOKIE]
    proof = email_change._proof(USER, NEW, asked["until"], "123456")
    emails.sender.key = "other"
    assert email_change._proof(USER, NEW, asked["until"], "123456") != proof


def test_codes_are_limited_per_person_and_per_address(ready, resend, monkeypatch):
    assert ask(ready).status_code == 204
    assert code(ask(ready, "other@example.com")) == (400, "email_wait")
    monkeypatch.delitem(sign_in_pages._sent, f"change {USER}")  # une autre personne, la même adresse
    assert code(ask(ready)) == (400, "email_wait") and len(resend.sent) == 1


@pytest.mark.parametrize("status", [401, 422, 429, 500, "down"])
def test_a_code_not_sent_is_not_announced(ready, resend, status, caplog):
    resend.status = status
    with caplog.at_level(logging.INFO, "uvicorn.error"):
        assert code(ask(ready)) == (400, "email_not_sent")
    assert me(ready)["email_pending"] is None
    assert caplog.text and "@" not in caplog.text and "key" not in caplog.text


def test_an_address_already_taken(ready, tenant, resend, monkeypatch):  # noqa: F811
    monkeypatch.setattr(account.management, "_user", lambda *_, **__: httpx2.Response(
        400, json={"statusCode": 400, "message": "The specified new email already exists"}))
    ask(ready)
    assert code(give(ready, resend.code)) == (400, "email_taken")
    assert me(ready)["email"] == "ada@example.com" and me(ready)["email_pending"] is None and len(resend.sent) == 1


@pytest.mark.parametrize("status", [400, 403, 429, 500, "down"])
def test_a_change_refused_by_auth0_can_be_tried_again(ready, tenant, resend, status, caplog):  # noqa: F811
    ask(ready)
    given, tenant.status = resend.code, status
    with caplog.at_level(logging.INFO, "uvicorn.error"):
        assert code(give(ready, given)) == (503, "account_not_changed")
    assert me(ready)["email"] == "ada@example.com" and len(resend.sent) == 1 and "@" not in caplog.text
    tenant.status = None
    assert give(ready, given).status_code == 204 and me(ready)["email"] == NEW


def test_the_change_is_done_even_if_the_old_address_is_not_told(ready, resend, caplog):
    ask(ready)
    given, resend.status = resend.code, 500
    assert give(ready, given).status_code == 204 and me(ready)["email"] == NEW
    assert "Ancienne adresse non prévenue" in caplog.text and "@" not in caplog.text


def test_google_accounts_are_managed_by_google(client, auth0, tenant, resend):  # noqa: F811
    auth0.claims = {"sub": "google-oauth2|3"}
    sign_in(client, auth0)
    confirm(client, auth0)
    assert me(client)["email_editable"] is False
    for response in (ask(client), give(client, "123456")):
        assert code(response) == (403, "account_not_editable")
    assert not resend.sent and not tenant.calls


@pytest.mark.parametrize("module, name", [(emails, "sender"), (account, "management")])
def test_not_offered_without_its_settings(ready, resend, monkeypatch, module, name):
    monkeypatch.setattr(module, name, None)
    assert me(ready)["email_editable"] is False
    for response in (ask(ready), give(ready, "123456")):
        assert code(response) == (403, "account_not_editable")
    assert not resend.sent


def test_requires_an_account_that_still_exists(client, auth0, tenant, data, resend):  # noqa: F811
    for response in (ask(client), give(client, "123456")):
        assert code(response) == (401, "signed_out")
    sign_in(client, auth0)
    confirm(client, auth0)
    ask(client)
    data.mark(USER)
    assert give(client, resend.code).status_code == 401 and not tenant.calls


def test_an_old_address_is_not_shown_as_a_name():
    """Sans nom, Auth0 met l'adresse à la place, et peut garder l'ancienne après un changement."""
    assert auth.display_name({"name": "ada@example.com", "email": NEW}) is None
    assert auth.display_name({"name": "Ada", "email": NEW}) == "Ada"


@pytest.mark.parametrize("settings, result", [({}, "False"), ({"RESEND_API_KEY": "k\n", "EMAIL_FROM": "a@b.fr"}, "True"),
                                              ({"RESEND_API_KEY": "k"}, None), ({"EMAIL_FROM": "a@b.fr"}, None)])
def test_settings_go_together(settings, result):
    done = subprocess.run([sys.executable, "-c", "import emails; print(emails.sender is not None)"], cwd=BACKEND,
                          capture_output=True, text=True, env={**os.environ, "PYTHONIOENCODING": "utf-8", **settings})
    assert (done.returncode == 0) == (result is not None)
    assert done.stdout.strip() == result if result else "RESEND_API_KEY et EMAIL_FROM" in done.stderr


def test_previews_cannot_send_email():
    """Le code d'une pull request pourrait écrire à n'importe qui au nom du site."""
    preview = (BACKEND.parent / ".github" / "workflows" / "preview.yml").read_text(encoding="utf-8")
    assert "RESEND" not in preview and "EMAIL_FROM" not in preview
