"""Les impôts à travers leurs adresses. Avec un vrai Firestore local : voir test_preferences.py."""

from decimal import Decimal

import pytest
from starlette.testclient import TestClient
from test_auth import auth0, client, sign_in  # noqa: F401  (fixtures)
from test_ledger_api import Broken, code, person  # noqa: F401  (fixture)
from test_preferences import emulator

import account
import features
import ledger
import rates
import tax
import tax_api

URL, YEAR = "/api/tax", "/api/tax/years/2026"
MOVED = {"stays": [{"country": "FR", "from": "2026-01-01"}, {"country": "US", "from": "2026-07-01"}]}
NOTHING = {"us_person": None, "years": {}}
ROUTES = [("PUT", "/profile"), ("GET", "/years/2026"), ("PUT", "/years/2026/residence"), ("PATCH", "/years/2026/points/isa"),
          ("GET", "/files"), ("GET", "/files/sales"), ("GET", "/export"), ("DELETE", "")]


@pytest.fixture
def taxpayer(person, monkeypatch):  # noqa: F811
    """Une personne connectée, avec un PEA, un compte à l'étranger et un ETF irlandais, vendu en partie."""
    monkeypatch.setattr(tax_api, "store", tax.Store(person.base.document))
    monkeypatch.setattr(tax_api, "books", ledger.Store(person.base.document))
    monkeypatch.setattr(rates, "rate", lambda source, target, day: Decimal(1) if source == target else None)
    money = {"account": "ib", "asset": "cash:USD"}
    for path, record in (
            ("accounts/pea", {"name": "PEA", "type": "pea", "country": "FR", "currency": "EUR"}),
            ("accounts/ib", {"name": "IBKR", "type": "ordinary", "country": "IE", "currency": "USD"}),
            ("instruments/cspx", {"symbol": "CSPX", "isin": "IE00B5BMR087", "type": "etf", "currency": "USD"}),
            ("events/achat", {"kind": "buy", "when": "2025-03-02T10:00:00+01:00", "movements": [
                {"account": "ib", "asset": "cspx", "quantity": "2"}, {**money, "quantity": "-1000"}]}),
            ("events/vente", {"kind": "sell", "when": "2026-08-03T10:00:00-04:00", "movements": [
                {"account": "ib", "asset": "cspx", "quantity": "-1"}, {**money, "quantity": "600"}]})):
        assert person.put(f"/api/ledger/{path}", json=record).status_code == 204, path
    return person


def points(person, year=YEAR):  # noqa: F811
    return {p["id"]: p for p in person.get(year).json()["points"]}


def saved(person, path, record, method="PUT"):  # noqa: F811
    response = person.request(method, URL + path, json=record)
    assert response.status_code == 204, response.text


def check(person, id, **change):  # noqa: F811
    saved(person, f"/years/2026/points/{id}", change, "PATCH")


@emulator
def test_moving_from_france_to_the_us_during_the_year(taxpayer):
    saved(taxpayer, "/profile", {"us_person": "no"})
    saved(taxpayer, "/years/2026/residence", MOVED)
    saved(taxpayer, "/years/2025/residence", {"stays": [{"country": "FR", "from": "2025-01-01"}]})
    answer = taxpayer.get(YEAR).json()
    assert (answer["year"], answer["us_person"], answer["stays"]) == (2026, "no", MOVED["stays"])
    empty = {"done": False, "ticked": [], "note": ""}
    assert answer["points"] == [
        {"id": "foreign_accounts", "countries": ["FR", "US"], "accounts": ["ib", "pea"], "funds": [], **empty},
        {"id": "foreign_fund", "countries": ["US"], "accounts": [],
         "funds": [{"instrument": "cspx", "symbol": "CSPX", "registered": "IE"}], **empty},
        {"id": "pea", "countries": ["US"], "accounts": ["pea"], "funds": [], **empty}]
    assert {a["id"]: a["country"] for a in answer["accounts"]} == {"pea": "FR", "ib": "IE"}
    assert {id: p["countries"] for id, p in points(taxpayer, f"{URL}/years/2025").items()} == {"foreign_accounts": ["FR"]}

    summary = taxpayer.get(f"{URL}/files").json()
    assert summary == {"files": {"transactions": 2, "sales": 1, "income": 0, "accounts": 2}, "to_check": [
        {"transaction": id, "reason": "missing", "asset": "cspx"} for id in ("achat", "vente")]}
    for file, count in summary["files"].items():
        content = taxpayer.get(f"{URL}/files/{file}").json()
        assert len(content["rows"]) == count and all(len(row) == len(content["columns"]) for row in content["rows"])
    sales = taxpayer.get(f"{URL}/files/sales").json()
    [sale] = [dict(zip(sales["columns"], row)) for row in sales["rows"]]
    assert (sale["day"], sale["amount"], sale["amount_usd"], sale["amount_eur"], sale["rate_source"]) == (
        "2026-08-03", "600", "600.00", None, "missing")


@emulator
def test_points_checked_and_notes(taxpayer):
    saved(taxpayer, "/years/2026/residence", MOVED)
    check(taxpayer, "foreign_accounts", ticked={"ib": True}, note=" Demander à Anne. ")
    check(taxpayer, "foreign_accounts", ticked={"pea": True})
    check(taxpayer, "foreign_accounts", done=True)
    point = points(taxpayer)["foreign_accounts"]
    assert (point["done"], point["ticked"], point["note"]) == (True, ["ib", "pea"], "Demander à Anne.")
    assert points(taxpayer)["pea"]["ticked"] == [] and not points(taxpayer, f"{URL}/years/2025")["foreign_accounts"]["done"]

    # Un compte de plus est à vérifier, même si les autres l'ont été.
    kraken = {"name": "Kraken", "type": "crypto", "country": "IE", "currency": "EUR"}
    taxpayer.put("/api/ledger/accounts/kraken", json=kraken)
    assert not points(taxpayer)["foreign_accounts"]["done"]
    taxpayer.delete("/api/ledger/accounts/kraken")
    assert points(taxpayer)["foreign_accounts"]["done"]
    # Un pays de plus aussi.
    check(taxpayer, "pea", done=True)
    saved(taxpayer, "/years/2026/residence", {"stays": [*MOVED["stays"], {"country": "GB", "from": "2026-12-01"}]})
    assert not points(taxpayer)["pea"]["done"] and points(taxpayer)["foreign_accounts"]["done"]

    check(taxpayer, "foreign_accounts", done=False, ticked={"ib": False}, note="")
    point = points(taxpayer)["foreign_accounts"]
    assert (point["done"], point["ticked"], point["note"]) == (False, ["pea"], "")
    assert code(taxpayer.patch(f"{YEAR}/points/isa", json={"ticked": {"inconnu": True}})) == (422, "unknown_account")


@emulator
def test_refusals_have_a_code(taxpayer):
    for method, path, record, expected in (
            ("PUT", "/profile", {"us_person": "maybe"}, "invalid_tax"), ("GET", "/years/26", None, "invalid_date"),
            ("PUT", "/years/2026/residence", {"stays": [{"country": "FR", "from": "2026-02-01"}]}, "invalid_date"),
            ("PATCH", "/years/2026/points/autre", {"done": True}, "invalid_tax"),
            ("PATCH", "/years/2026/points/isa", {"done": "oui"}, "invalid_tax"), ("GET", "/files/autre", None, "incomplete")):
        assert code(taxpayer.request(method, URL + path, json=record)) == (422, expected), path
    assert taxpayer.get(f"{URL}/export").json()["years"] == {}


@emulator
def test_export_and_deletion(taxpayer):
    saved(taxpayer, "/profile", {"us_person": "unknown"})
    saved(taxpayer, "/years/2026/residence", MOVED)
    check(taxpayer, "pea", done=True, note="Fermé en juin")
    export = taxpayer.get(f"{URL}/export")
    assert "attachment" in export.headers["content-disposition"] and export.headers["cache-control"] == "no-store"
    content = export.json()
    assert (content["format"], content["version"], content["us_person"]) == ("tradingdata.fr/tax", 1, "unknown")
    assert content["years"] == {"2026": {**MOVED, "points": {"pea": {
        "done": {"countries": ["US"], "accounts": ["pea"], "funds": []}, "ticked": [], "note": "Fermé en juin"}}}}

    journal = taxpayer.get("/api/ledger").json()
    assert taxpayer.delete(URL).status_code == taxpayer.delete(URL).status_code == 204
    assert taxpayer.get(f"{URL}/export").json().items() >= NOTHING.items()
    assert taxpayer.get("/api/ledger").json() == journal
    saved(taxpayer, "/years/2026/residence", MOVED)
    saved(taxpayer, "/years/2026/residence", {"stays": []})  # une année vide ne laisse rien
    assert taxpayer.get(f"{URL}/export").json()["years"] == {}

    saved(taxpayer, "/profile", {"us_person": "yes"})
    account.Data(taxpayer.base).erase(taxpayer.user_id)  # suppression du compte sur le site
    assert taxpayer.get(f"{URL}/export").json().items() >= NOTHING.items()
    assert list(taxpayer.base.document(taxpayer.user_id).collections()) == []


@emulator
def test_one_person_cannot_reach_what_another_entered(taxpayer):
    saved(taxpayer, "/profile", {"us_person": "yes"})
    saved(taxpayer, "/years/2026/residence", MOVED)
    check(taxpayer, "pea", note="Privé")
    before = [taxpayer.get(URL + path).json() for path in ("/years/2026", "/files", "/files/transactions")]
    other = taxpayer.another()
    answer = other.get(YEAR).json()
    assert answer == {"year": 2026, "us_person": None, "stays": [], "points": [], "accounts": []}
    assert other.get(f"{URL}/files").json() == {"files": dict.fromkeys(tax.FILES, 0), "to_check": []}
    assert other.get(f"{URL}/files/transactions").json()["rows"] == [] and other.get(f"{URL}/export").json().items() >= NOTHING.items()
    saved(other, "/profile", {"us_person": "no"})
    saved(other, "/years/2026/residence", {"stays": [{"country": "GB", "from": "2026-01-01"}]})
    assert code(other.patch(f"{YEAR}/points/pea", json={"ticked": {"pea": True}})) == (422, "unknown_account")
    check(other, "pea", note="Autre")
    assert other.delete(URL).status_code == 204
    assert [taxpayer.get(URL + path).json() for path in ("/years/2026", "/files", "/files/transactions")] == before

    stranger = TestClient(taxpayer.app, base_url="https://tradingdata.fr", follow_redirects=False)
    for method, path in ROUTES:
        assert code(stranger.request(method, URL + path, json={})) == (401, "signed_out"), path


@emulator
def test_a_deleted_account_can_no_longer_write(taxpayer, monkeypatch):
    data = account.Data(taxpayer.base)
    monkeypatch.setattr(account, "data", data)
    data.mark(taxpayer.user_id)
    assert code(taxpayer.put(f"{URL}/profile", json={"us_person": "yes"})) == (401, "signed_out")


def test_every_address_is_closed_with_the_switch(client, auth0, monkeypatch):  # noqa: F811
    declared = {(method, route.path) for route in tax_api.router.routes for method in route.methods}
    assert declared == {(method, URL + path.replace("2026", "{year}").replace("isa", "{id}").replace("files/sales", "files/{file}"))
                        for method, path in ROUTES}
    monkeypatch.setattr(features, "OPEN", False)
    sign_in(client, auth0)
    for method, path in ROUTES:
        assert code(client.request(method, URL + path, json={})) == (404, "not_available"), path


@pytest.mark.parametrize("store, books, expected", [
    (None, None, "tax_unavailable"), (tax.Store(Broken().document), None, "tax_unavailable"),
    (None, Broken(), "ledger_unavailable")])
def test_the_database_does_not_answer(client, auth0, monkeypatch, caplog, store, books, expected):  # noqa: F811
    if books:  # seul le journal est en panne
        store = type("Ok", (), {"year": lambda *_: tax.Year(), "us_person": lambda *_: None})()
    monkeypatch.setattr(tax_api, "store", store)
    monkeypatch.setattr(tax_api, "books", books)
    sign_in(client, auth0)
    for path in ("/years/2026", *(() if books else ("/export",))):
        assert code(client.get(URL + path)) == (503, expected)
    assert "auth0|1" not in caplog.text


@emulator
def test_an_unreadable_record_is_not_shown_as_empty(taxpayer, caplog):
    taxpayer.base.document(taxpayer.user_id).collection("tax").document("2026").set({"json": '{"stays": "FR"}'})
    for path in ("/years/2026", "/export"):
        assert code(taxpayer.get(URL + path)) == (503, "tax_unavailable")
    assert taxpayer.user_id not in caplog.text
    assert taxpayer.get("/api/ledger").status_code == 200
