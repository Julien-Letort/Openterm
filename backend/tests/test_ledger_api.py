"""Le journal enregistré, à travers ses adresses. Avec un vrai Firestore local : voir test_preferences.py."""

import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from starlette.testclient import TestClient
from test_auth import auth0, client, sign_in  # noqa: F401  (fixtures)
from test_preferences import emulator

import account
import ledger
import ledger_api
import preferences
from ledger import LedgerError, read_account, read_event, read_instrument, write_event

URL = "/api/ledger"
BROKER = {"name": "Courtier", "broker": "Interactive Brokers", "type": "ordinary", "country": "FR", "currency": "EUR"}
APPLE = {"symbol": "AAPL", "name": "Apple", "isin": "US0378331005", "type": "stock", "currency": "USD"}
BUY = {"kind": "buy", "when": "2026-01-03T15:30:00-05:00", "settles": "2026-01-06", "sequence": 0, "about": None, "movements": [
    {"account": "ib", "asset": "apple", "quantity": "10", "role": "main"},
    {"account": "ib", "asset": "cash:USD", "quantity": "-1500.10", "role": "main"},
    {"account": "ib", "asset": "cash:USD", "quantity": "-1", "role": "fee"}]}
SPLIT = {"kind": "split", "when": "2026-02-01T00:00:00+00:00", "account": "ib", "asset": "apple", "new": "4", "old": "1",
         "sequence": 0}


def code(response):
    return response.status_code, response.json()["detail"]["code"]


@pytest.fixture
def person(client, auth0, monkeypatch):  # noqa: F811
    """Une nouvelle personne connectée, avec la vraie base."""
    base = preferences.Store("essai")
    monkeypatch.setattr(ledger_api, "store", ledger.Store(base.document))
    client.base = base

    def arrive(browser=client):
        browser.user_id = f"auth0|{uuid.uuid4()}"
        auth0.claims = {"sub": browser.user_id, "email": "x@example.com"}
        sign_in(browser, auth0)
        return browser
    client.another = lambda: arrive(TestClient(client.app, base_url="https://tradingdata.fr", follow_redirects=False))
    return arrive()


def fill(person):
    for path, record in (("accounts/ib", BROKER), ("instruments/apple", APPLE), ("events/achat", BUY), ("events/division", SPLIT)):
        assert person.put(f"{URL}/{path}", json=record).status_code == 204, path


def positions(person, at=None):
    answer = person.get(f"{URL}/positions", params={"at": at} if at else {})
    return {(p["account"], p["asset"]): p["quantity"] for p in answer.json()["positions"]}


@emulator
def test_what_is_saved_comes_back(person):
    assert person.get(URL).json() == {"accounts": [], "instruments": [], "events": []}
    fill(person)
    saved = {"accounts": [{"id": "ib", **BROKER}], "instruments": [{"id": "apple", **APPLE}],
             "events": [{"id": "achat", **BUY}, {"id": "division", **SPLIT}]}
    assert person.get(URL).json() == saved
    assert positions(person) == {("ib", "apple"): "40", ("ib", "cash:USD"): "-1501.10"}
    assert positions(person, "2026-01-31T00:00:00+00:00")["ib", "apple"] == "10"
    assert positions(person, "2026-01-01T00:00:00+00:00") == {}
    export = person.get(f"{URL}/export")
    assert "attachment" in export.headers["content-disposition"]
    assert {k: v for k, v in export.json().items() if k in saved} == saved and export.json()["version"] == 1


@emulator
def test_one_person_cannot_reach_the_ledger_of_another(person):
    fill(person)
    before = person.get(URL).json()
    other = person.another()
    assert other.get(URL).json() == {"accounts": [], "instruments": [], "events": []} and positions(other) == {}
    assert code(other.put(f"{URL}/events/achat", json=BUY)) == (422, "unknown_account")  # les mêmes identifiants, mais chez elle
    for path in ("events/achat", "events/division", "instruments/apple", "accounts/ib", ""):
        assert other.delete(f"{URL}/{path}".rstrip("/")).status_code == 204
    other.put(f"{URL}/accounts/ib", json={**BROKER, "name": "À moi"})
    assert person.get(URL).json() == before
    stranger = TestClient(person.app, base_url="https://tradingdata.fr", follow_redirects=False)
    for method, path in (("GET", ""), ("GET", "/export"), ("GET", "/positions"), ("PUT", "/events/achat"), ("DELETE", "")):
        assert code(stranger.request(method, URL + path)) == (401, "signed_out")


@emulator
def test_changing_and_sending_twice(person):
    fill(person)
    fill(person)
    assert len(person.get(URL).json()["events"]) == 2
    person.put(f"{URL}/events/achat", json={**BUY, "movements": [{**BUY["movements"][0], "quantity": "0.5"}, *BUY["movements"][1:]]})
    person.put(f"{URL}/instruments/apple", json={**APPLE, "symbol": "NEW"})  # le symbole change, pas le titre
    assert positions(person)["ib", "apple"] == "2.0"
    assert person.delete(f"{URL}/events/division").status_code == person.delete(f"{URL}/events/division").status_code == 204
    assert positions(person)["ib", "apple"] == "0.5"


@emulator
def test_a_transaction_always_has_its_account_and_instruments(person):
    assert code(person.put(f"{URL}/events/achat", json=BUY)) == (422, "unknown_account")
    person.put(f"{URL}/accounts/ib", json=BROKER)
    assert code(person.put(f"{URL}/events/achat", json=BUY)) == (422, "unknown_instrument")
    dividend = {"kind": "dividend", "when": BUY["when"], "about": "apple",
                "movements": [{"account": "ib", "asset": "cash:USD", "quantity": "2"}]}
    assert code(person.put(f"{URL}/events/dividende", json=dividend)) == (422, "unknown_instrument")
    person.put(f"{URL}/instruments/apple", json=APPLE)
    assert person.put(f"{URL}/events/dividende", json=dividend).status_code == 204
    for path in ("accounts/ib", "instruments/apple"):
        assert code(person.delete(f"{URL}/{path}")) == (409, "in_use")
    person.delete(f"{URL}/events/dividende")
    for path in ("accounts/ib", "instruments/apple"):
        assert person.delete(f"{URL}/{path}").status_code == 204


@emulator
def test_two_devices_at_once(person):
    """L'un supprime le compte pendant que l'autre y ajoute une opération : jamais d'opération sans compte."""
    store, deposit = ledger_api.store, read_event("versement", {
        "kind": "deposit", "when": BUY["when"], "movements": [{"account": "ib", "asset": "cash:USD", "quantity": "1"}]})

    def attempt(action):
        try:
            action()
        except LedgerError as exc:
            return exc.code

    for _ in range(3):
        store.save_account(person.user_id, "ib", read_account(BROKER))
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(attempt, (lambda: store.save_event(person.user_id, deposit),
                                              lambda: store.delete_account(person.user_id, "ib"))))
        book = store.load(person.user_id)
        assert (results, len(book.accounts), len(book.events)) in (([None, "in_use"], 1, 1), (["unknown_account", None], 0, 0))
        store.erase(person.user_id)


@emulator
def test_quantities_stay_exact_in_the_database(person):
    person.put(f"{URL}/accounts/ib", json=BROKER)
    person.put(f"{URL}/instruments/shib", json={"symbol": "SHIB", "type": "crypto"})
    for n, quantity in enumerate(("99999999999999999999", "0.000000000000000000000000000001")):
        reward = {"kind": "reward", "when": BUY["when"], "movements": [{"account": "ib", "asset": "shib", "quantity": quantity}]}
        assert person.put(f"{URL}/events/{n}", json=reward).status_code == 204
    assert positions(person) == {("ib", "shib"): "99999999999999999999.000000000000000000000000000001"}


@emulator
def test_erasing_the_ledger(person, monkeypatch):
    monkeypatch.setattr("ledger.store.BATCH", 1)  # plusieurs lots
    person.base.write(person.user_id, preferences.Preferences(lang="es"))
    fill(person)
    assert person.delete(URL).status_code == 204 and person.delete(URL).status_code == 204
    assert person.get(URL).json() == {"accounts": [], "instruments": [], "events": []}
    assert person.base.read(person.user_id).lang == "es"  # le reste du compte n'a pas bougé
    fill(person)
    account.Data(person.base).erase(person.user_id)  # suppression du compte sur le site
    assert person.get(URL).json() == {"accounts": [], "instruments": [], "events": []}


@emulator
def test_a_deleted_account_can_no_longer_write(person, monkeypatch):
    data = account.Data(person.base)
    monkeypatch.setattr(account, "data", data)
    assert person.put(f"{URL}/accounts/ib", json=BROKER).status_code == 204
    data.mark(person.user_id)
    assert code(person.put(f"{URL}/accounts/ib", json=BROKER)) == (401, "signed_out")


@emulator
def test_limits(person, monkeypatch):
    monkeypatch.setitem(ledger.Store.load.__globals__["MOST"], "accounts", 1)
    assert person.put(f"{URL}/accounts/a", json=BROKER).status_code == 204
    assert code(person.put(f"{URL}/accounts/b", json=BROKER)) == (409, "ledger_full")
    assert person.put(f"{URL}/accounts/a", json=BROKER).status_code == 204  # modifier reste possible


@emulator
def test_an_unreadable_ledger_never_gives_false_positions(person, caplog):
    fill(person)
    person.base.document(person.user_id).collection("ledger").document("main").collection("events").document("abimee").set({"kind": "?"})
    for path in ("", "/positions", "/export"):
        assert code(person.get(URL + path)) == (503, "ledger_unavailable")
    assert person.user_id not in caplog.text


class Broken:
    def __getattr__(self, name):
        def fail(*_):
            raise ConnectionError("auth0|1 injoignable")
        return fail


@pytest.mark.parametrize("store", [None, Broken()])
def test_the_database_does_not_answer(client, auth0, monkeypatch, store, caplog):  # noqa: F811
    monkeypatch.setattr(ledger_api, "store", store)
    sign_in(client, auth0)
    for response in (client.get(URL), client.put(f"{URL}/events/achat", json=BUY), client.delete(URL)):
        assert code(response) == (503, "ledger_unavailable")
    assert "auth0|1" not in caplog.text


# ------------------------------------------------------------------ forme écrite, sans base

def test_events_are_written_and_read_back():
    for id, record in (("achat", BUY), ("division", SPLIT)):
        assert write_event(read_event(id, json.loads(json.dumps(record)))) == record
    small = read_event("r", {**BUY, "movements": [{**m, "quantity": q} for m, q in zip(BUY["movements"], ("1e-7", "-1E+2", "-1"))]})
    assert [m["quantity"] for m in write_event(small)["movements"]] == ["0.0000001", "-100", "-1"]
    assert small.movements[0].quantity == Decimal("0.0000001")


@pytest.mark.parametrize("changes, expected", [
    ({"when": "2026-01-03T15:30:00"}, "no_time_zone"),
    ({"when": "hier"}, "invalid_date"),
    ({"when": "0001-01-01T00:00:00+14:00"}, "invalid_date"),
    ({"settles": "20260106"}, "invalid_date"),
    ({"settles": "2026-02-30"}, "invalid_date"),
    ({"kind": "sell"}, "invalid_sell"),
    ({"kind": "gift"}, "invalid_transaction"),
    ({"sequence": "1"}, "invalid_transaction"),
    ({"extra": 1}, "invalid_transaction"),
    ({"movements": []}, "invalid_buy"),
    ({"movements": [{**BUY["movements"][0], "quantity": 10}]}, "invalid_transaction"),  # un nombre JSON serait un float
    ({"movements": [{**BUY["movements"][0], "quantity": "1,5"}]}, "invalid_amount"),
    ({"movements": [{**BUY["movements"][0], "asset": "cash:euro"}]}, "invalid_currency"),
    ({"movements": [{**BUY["movements"][0], "asset": "a/b"}]}, "incomplete"),
    ({"movements": [{**BUY["movements"][0], "account": ""}]}, "incomplete"),
])
def test_refused_transactions(changes, expected):
    with pytest.raises(LedgerError) as error:
        read_event("x", {**BUY, **changes})
    assert error.value.code == expected


@pytest.mark.parametrize("record", [None, [], "x", {}, {"kind": "split"}, {"kind": ["split"]}])
def test_refused_shapes(record):
    for read in (read_account, read_instrument, lambda r: read_event("x", r)):
        with pytest.raises(LedgerError):
            read(record)


@pytest.mark.parametrize("isin, valid", [
    ("US0378331005", True), ("FR0000120271", True), ("GB0002634946", True), ("IE00B4L5Y983", True),
    ("US0378331006", False), ("US0378313005", False), ("us0378331005", False), ("US037833100", False), ("", False)])
def test_isin(isin, valid):
    if valid:
        assert read_instrument({**APPLE, "isin": isin}).isin == isin
    else:
        with pytest.raises(LedgerError, match="invalid_isin"):
            read_instrument({**APPLE, "isin": isin})


def test_refused_accounts():
    assert read_account({"name": " PEA ", "type": "pea", "currency": "EUR"}).name == "PEA"
    for changes, expected in (({"name": " "}, "invalid_account"), ({"type": "x"}, "invalid_account"),
                              ({"country": "France"}, "invalid_account"), ({"currency": "euro"}, "invalid_currency")):
        with pytest.raises(LedgerError, match=expected):
            read_account({**BROKER, **changes})
