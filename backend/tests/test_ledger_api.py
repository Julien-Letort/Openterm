"""Le journal enregistré, à travers ses adresses. Avec un vrai Firestore local : voir test_preferences.py."""

import json
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal

import pytest
from conftest import BACKEND
from starlette.testclient import TestClient
from test_auth import auth0, client, sign_in  # noqa: F401  (fixtures)
from test_preferences import emulator

import account
import features
import ledger
import ledger_api
import preferences
import prices
from ledger import LedgerError, read_account, read_event, read_instrument, write_event
from ledger.model import MINOR_UNITS
from ledger.records import write_price
from ledger.store import _one_field

URL = "/api/ledger"
BROKER = {"name": "Courtier", "broker": "Interactive Brokers", "type": "ordinary", "country": "FR", "currency": "EUR"}
APPLE = {"symbol": "AAPL", "name": "Apple", "isin": "US0378331005", "type": "stock", "currency": "USD"}
BUY = {"kind": "buy", "when": "2026-01-03T15:30:00-05:00", "settles": "2026-01-06", "sequence": 0, "about": None, "movements": [
    {"account": "ib", "asset": "apple", "quantity": "10", "role": "main"},
    {"account": "ib", "asset": "cash:USD", "quantity": "-1500.10", "role": "main"},
    {"account": "ib", "asset": "cash:USD", "quantity": "-1", "role": "fee"}]}
SPLIT = {"kind": "split", "when": "2026-02-01T00:00:00+00:00", "account": "ib", "asset": "apple", "new": "4", "old": "1",
         "sequence": 0}
EMPTY = {"accounts": [], "instruments": [], "events": [], "prices": []}
ETHER, BITCOIN = ({"symbol": symbol, "name": None, "isin": None, "type": "crypto", "currency": "EUR"} for symbol in ("ETH", "BTC"))
SWAP = {"kind": "swap", "when": "2026-03-01T20:00:00+00:00", "settles": None, "sequence": 0, "about": None, "movements": [
    {"account": "ib", "asset": "btc", "quantity": "-0.02", "role": "main"},
    {"account": "ib", "asset": "eth", "quantity": "0.559", "role": "main"}],
    "value": {"amount": "1854.030", "currency": "EUR"}}
DIVIDEND = {"kind": "dividend", "when": "2026-03-02T20:00:00+00:00", "settles": None, "sequence": 0, "about": "apple", "movements": [
    {"account": "ib", "asset": "cash:USD", "quantity": "4.55", "role": "main"},
    {"account": "ib", "asset": "cash:USD", "quantity": "-0.68", "role": "tax"}],
    "rate": {"source": "USD", "target": "EUR", "rate": "0.920000000000000000000000000001"}}
PRICE = {"price": "4.20", "currency": "USD", "source": "Rapport annuel"}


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
    assert person.get(URL).json() == EMPTY
    fill(person)
    saved = {"accounts": [{"id": "ib", **BROKER}], "instruments": [{"id": "apple", **APPLE}],
             "events": [{"id": "achat", **BUY}, {"id": "division", **SPLIT}], "prices": []}
    assert person.get(URL).json() == saved
    assert positions(person) == {("ib", "apple"): "40", ("ib", "cash:USD"): "-1501.10"}
    assert positions(person, "2026-01-31T00:00:00+00:00")["ib", "apple"] == "10"
    assert positions(person, "2026-01-01T00:00:00+00:00") == {}
    export = person.get(f"{URL}/export")
    assert "attachment" in export.headers["content-disposition"]
    assert {k: v for k, v in export.json().items() if k in saved} == saved and export.json()["version"] == 2


@emulator
def test_one_person_cannot_reach_the_ledger_of_another(person):
    fill(person)
    before = person.get(URL).json()
    other = person.another()
    assert other.get(URL).json() == EMPTY and positions(other) == {}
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
    assert person.get(URL).json() == EMPTY
    assert person.base.read(person.user_id).lang == "es"  # le reste du compte n'a pas bougé
    fill(person)
    account.Data(person.base).erase(person.user_id)  # suppression du compte sur le site
    assert person.get(URL).json() == EMPTY


@emulator
def test_a_deleted_account_can_no_longer_write(person, monkeypatch):
    data = account.Data(person.base)
    monkeypatch.setattr(account, "data", data)
    assert person.put(f"{URL}/accounts/ib", json=BROKER).status_code == 204
    data.mark(person.user_id)
    assert code(person.put(f"{URL}/accounts/ib", json=BROKER)) == (401, "signed_out")


WRITES = [("PUT", "accounts/ib", BROKER), ("PUT", "instruments/apple", APPLE), ("PUT", "events/achat", BUY),
          ("PUT", "events/division", SPLIT), ("PUT", "instruments/apple/prices/2026-02-01", PRICE),
          ("DELETE", "instruments/apple/prices/2026-02-01", None), ("DELETE", "instruments/apple", None), ("DELETE", "accounts/ib", None)]


@emulator
@pytest.mark.parametrize("method, path, record", WRITES)
def test_a_write_already_under_way_does_not_survive_the_deletion_of_the_account(person, monkeypatch, method, path, record):
    """La suppression se fait en entier entre la vérification de la connexion et l'écriture."""
    data, signed_in = account.Data(person.base), account.signed_in
    monkeypatch.setattr(account, "data", data)
    fill_entered(person)

    def deleted_just_after(request):
        user = signed_in(request)
        data.mark(user["id"])
        data.erase(user["id"])
        return user

    monkeypatch.setattr(account, "signed_in", deleted_just_after)
    assert code(person.request(method, f"{URL}/{path}", json=record)) == (401, "signed_out")
    assert list(person.base.document(person.user_id).collections()) == []


@emulator
def test_a_person_who_comes_back_after_a_deletion_can_write(person, auth0, monkeypatch):  # noqa: F811
    """Le même compte Google garde son identifiant : la trace de l'ancienne suppression ne doit pas le bloquer."""
    monkeypatch.setattr(account, "data", account.Data(person.base))
    account.data.mark(person.user_id)
    assert code(person.put(f"{URL}/accounts/ib", json=BROKER)) == (401, "signed_out")
    auth0.claims = {"sub": person.user_id, "email": "x@example.com"}
    sign_in(person, auth0)
    assert person.put(f"{URL}/accounts/ib", json=BROKER).status_code == 204


def test_every_write_checks_that_the_account_still_exists():
    """Une écriture ajoutée plus tard, en lot par exemple, doit passer par _in_transaction."""
    source = (BACKEND / "ledger" / "store.py").read_text(encoding="utf-8")
    assert source.count("firestore.transactional(") == 1
    assert not re.search(r"(?<!transaction)\.(set|create|update)\(", source)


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


def fill_entered(person):
    """Tout ce qui se saisit à la main : la valeur d'un échange, un taux et des prix."""
    fill(person)
    for path, record in (("instruments/btc", BITCOIN), ("instruments/eth", ETHER), ("events/echange", SWAP),
                         ("events/dividende", DIVIDEND), ("instruments/apple/prices/2026-02-01", PRICE),
                         ("instruments/apple/prices/2025-12-31", {**PRICE, "price": "0.000000000000000000000000000001"})):
        assert person.put(f"{URL}/{path}", json=record).status_code == 204, path


@emulator
def test_entered_values_rates_and_prices_come_back_exactly(person):
    fill_entered(person)
    fill_entered(person)  # un second envoi n'ajoute rien
    saved, export = person.get(URL).json(), person.get(f"{URL}/export").json()
    for found in (saved, export):
        assert found["events"][-2:] == [{"id": "echange", **SWAP}, {"id": "dividende", **DIVIDEND}]
        assert found["prices"] == [
            {"instrument": "apple", "day": "2025-12-31", **PRICE, "price": "0.000000000000000000000000000001"},
            {"instrument": "apple", "day": "2026-02-01", **PRICE}]
    assert not {"value", "rate"} & saved["events"][0].keys()
    raw = person.base.document(person.user_id).collection("ledger").document("main").collection("events").document("achat").get()
    assert raw.to_dict() == {**BUY, "uses": ["apple", "ib"]}  # les autres opérations gardent leur forme


@emulator
def test_one_person_cannot_reach_the_prices_of_another(person):
    fill_entered(person)
    before = person.get(URL).json()
    other, price = person.another(), f"{URL}/instruments/apple/prices/2026-02-01"
    assert other.get(URL).json() == EMPTY
    assert code(other.put(price, json=PRICE)) == (422, "unknown_instrument")
    assert other.delete(price).status_code == 204
    other.put(f"{URL}/instruments/apple", json=APPLE)
    other.put(price, json={**PRICE, "price": "999"})
    other.delete(f"{URL}/instruments/apple")
    other.delete(URL)
    assert person.get(URL).json() == before
    stranger = TestClient(person.app, base_url="https://tradingdata.fr", follow_redirects=False)
    for method in ("PUT", "DELETE"):
        assert code(stranger.request(method, price, json=PRICE)) == (401, "signed_out")


@emulator
def test_changing_and_deleting_a_price(person):
    def prices():
        return [(p["day"], p["price"], p["source"]) for p in person.get(URL).json()["prices"]]
    person.put(f"{URL}/instruments/apple", json=APPLE)
    url = f"{URL}/instruments/apple/prices"
    for day, price in (("2026-02-01", "1"), ("2026-01-01", "2"), ("2026-02-01", "0")):
        assert person.put(f"{url}/{day}", json={"price": price, "currency": "USD"}).status_code == 204
    assert prices() == [("2026-01-01", "2", None), ("2026-02-01", "0", None)]
    for _ in range(2):
        assert person.delete(f"{url}/2026-01-01").status_code == 204
        assert prices() == [("2026-02-01", "0", None)]
    person.delete(f"{url}/2026-02-01")
    assert prices() == [] and person.delete(f"{url}/2026-02-01").status_code == 204


@emulator
def test_prices_follow_their_instrument(person):
    apple, price = f"{URL}/instruments/apple", f"{URL}/instruments/apple/prices/2026-02-01"
    assert code(person.put(price, json=PRICE)) == (422, "unknown_instrument")
    person.put(apple, json={**APPLE, "currency": None})
    assert code(person.put(price, json=PRICE)) == (422, "invalid_instrument")  # 4,20 quoi ?
    person.put(apple, json=APPLE)
    person.put(price, json=PRICE)
    for currency in ("EUR", None):
        assert code(person.put(apple, json={**APPLE, "currency": currency})) == (409, "currency_in_use")
    assert person.put(apple, json={**APPLE, "symbol": "NEW"}).status_code == 204
    assert len(person.get(URL).json()["prices"]) == 1
    assert person.delete(apple).status_code == 204
    assert person.get(URL).json() == EMPTY
    person.put(apple, json=APPLE)
    assert person.get(URL).json()["prices"] == []  # le même identifiant ne retrouve pas d'anciens prix
    assert person.put(apple, json={**APPLE, "currency": "EUR"}).status_code == 204


@emulator
def test_an_instrument_in_use_keeps_its_prices(person):
    fill_entered(person)
    assert code(person.delete(f"{URL}/instruments/apple")) == (409, "in_use")
    assert len(person.get(URL).json()["prices"]) == 2


@emulator
def test_a_price_never_outlives_its_instrument(person):
    from google.api_core.exceptions import Aborted  # la base renonce parfois quand deux demandes s'attendent

    store, price = ledger_api.store, ledger.read_price("2026-02-01", PRICE)

    def attempt(action):
        try:
            action()
        except Aborted:
            pass
        except LedgerError as exc:
            assert exc.code == "unknown_instrument"

    for _ in range(3):
        store.save_instrument(person.user_id, "apple", read_instrument(APPLE))
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(attempt, (lambda: store.save_price(person.user_id, "apple", price),
                                    lambda: store.delete_instrument(person.user_id, "apple"))))
        book = store.load(person.user_id)
        assert book.prices.keys() <= book.instruments.keys()
        store.erase(person.user_id)


@emulator
def test_a_price_saved_during_an_erase_does_not_survive_it(person, monkeypatch):
    """Juste avant et juste après chaque suppression envoyée à la base."""
    from google.cloud.firestore_v1.batch import WriteBatch

    store, commit, attempts = ledger_api.store, WriteBatch.commit, []

    def add():
        if len(attempts) == 20:  # un effacement qui n'en finit pas
            return
        try:
            store.save_price(person.user_id, "apple", ledger.read_price("2026-02-01", PRICE))
            attempts.append("saved")
        except LedgerError as exc:
            attempts.append(exc.code)

    def interrupted(batch, *args, **kwargs):
        add()
        done = commit(batch, *args, **kwargs)
        add()
        return done

    fill_entered(person)
    monkeypatch.setattr(WriteBatch, "commit", interrupted)
    store.erase(person.user_id)
    monkeypatch.undo()
    assert attempts[0] == "saved" and attempts[-1] == "unknown_instrument"
    assert store.load(person.user_id) == ledger.Book()


@emulator
def test_a_transaction_saved_during_an_erase_does_not_survive_it(person, monkeypatch):
    """Dès que les anciennes opérations sont effacées, un autre appareil en enregistre, avant chaque suppression qui suit."""
    from google.cloud.firestore_v1.batch import WriteBatch

    store, commit, attempts = ledger_api.store, WriteBatch.commit, []
    deposit = {"kind": "deposit", "when": BUY["when"], "movements": [{"account": "ib", "asset": "cash:USD", "quantity": "1"}]}

    def add():
        for id, record in (("nouvel-achat", BUY), ("versement", deposit)):
            try:
                store.save_event(person.user_id, read_event(id, record))
                attempts.append((id, "saved"))
            except LedgerError as exc:
                attempts.append((id, exc.code))

    def interrupted(batch, *args, **kwargs):
        if "achat" not in {event.id for event in store.load(person.user_id).events}:
            add()
        return commit(batch, *args, **kwargs)

    fill(person)
    monkeypatch.setattr(WriteBatch, "commit", interrupted)
    store.erase(person.user_id)
    monkeypatch.undo()
    assert attempts[:4] == [("nouvel-achat", "saved"), ("versement", "saved"),  # avant d'effacer les titres
                            ("nouvel-achat", "unknown_instrument"), ("versement", "saved")]  # avant d'effacer les comptes
    assert {result for _, result in attempts[4:]} <= {"unknown_account"}
    assert store.load(person.user_id) == ledger.Book()


@emulator
def test_a_price_in_another_currency_is_refused(person):
    """Un autre appareil a changé la monnaie du titre : 4,20 dollars ne doivent pas devenir 4,20 euros."""
    price = f"{URL}/instruments/apple/prices/2026-02-01"
    person.put(f"{URL}/instruments/apple", json={**APPLE, "currency": "EUR"})
    assert code(person.put(price, json=PRICE)) == (409, "other_currency")
    assert person.get(URL).json()["prices"] == []
    assert person.put(price, json={**PRICE, "currency": "EUR"}).status_code == 204


@emulator
def test_prices_of_an_instrument_are_one_short_index_entry(person):
    """Firestore indexe chaque champ : un champ par jour rendrait une suppression groupée trop grosse pour lui."""
    store = ledger_api.store
    person.put(f"{URL}/instruments/apple", json=APPLE)
    worst = ledger.EnteredPrice(date(2026, 1, 1), Decimal("1" * 20 + "." + "1" * 30), "USD", "x" + "\x01" * 118 + "x")
    days = [replace(worst, day=date(2025, 1, 1) + timedelta(n)) for n in range(500)]
    saved = person.base.document(person.user_id).collection("ledger").document("main").collection("prices").document("apple")
    store.save_price(person.user_id, "apple", days[0])
    assert [type(value) for value in saved.get().to_dict().values()] == [str]
    saved.set(_one_field({price.day.isoformat(): write_price(price) for price in days[:-1]}))  # un par un serait trop long
    store.save_price(person.user_id, "apple", days[-1])
    assert store.load(person.user_id).prices == {"apple": tuple(days)}
    assert len(saved.get().get("days").encode()) < 500_000  # Firestore refuse un document de plus de 1 Mio


@emulator
def test_amounts_in_pence_are_refused_but_still_read(person):
    fill(person)
    deposit = {"kind": "deposit", "when": BUY["when"], "movements": [{"account": "ib", "asset": "cash:GBX", "quantity": "100"}]}
    for path, record in (("accounts/b", {**BROKER, "currency": "GBX"}), ("instruments/b", {**APPLE, "currency": "GBX"}), ("events/b", deposit)):
        assert code(person.put(f"{URL}/{path}", json=record)) == (422, "invalid_currency")
    saved = person.base.document(person.user_id).collection("ledger").document("main")
    saved.collection("events").document("b").set({**deposit, "uses": ["ib"]})  # enregistrée avant ce refus
    assert positions(person)["ib", "cash:GBX"] == "100"


@emulator
def test_limits_on_prices(person, monkeypatch):
    settings = ledger.Store.load.__globals__
    monkeypatch.setitem(settings["MOST"], "prices", 1)
    monkeypatch.setitem(settings, "MOST_DAYS", 2)
    for id in ("a", "b"):
        person.put(f"{URL}/instruments/{id}", json=APPLE)
    for day in ("01", "02", "01"):  # remplacer un prix reste possible
        assert person.put(f"{URL}/instruments/a/prices/2026-01-{day}", json=PRICE).status_code == 204
    assert code(person.put(f"{URL}/instruments/a/prices/2026-01-03", json=PRICE)) == (409, "ledger_full")
    assert code(person.put(f"{URL}/instruments/b/prices/2026-01-01", json=PRICE)) == (409, "ledger_full")


@emulator
def test_erasing_the_entered_prices(person):
    everything = person.base.document(person.user_id).collection("ledger").document("main").collection("prices")
    for erase in (lambda: person.delete(URL), lambda: account.Data(person.base).erase(person.user_id)):
        fill_entered(person)
        assert len(list(everything.stream())) == 1
        erase()
        assert list(everything.stream()) == [] and person.get(URL).json() == EMPTY


@emulator
def test_closed_until_encryption(person, monkeypatch):
    fill_entered(person)
    before = person.get(URL).json()
    monkeypatch.setattr(features, "OPEN", False)
    for path, record in (("events/echange", SWAP), ("events/dividende", DIVIDEND), ("instruments/apple/prices/2026-02-01", PRICE)):
        assert code(person.put(f"{URL}/{path}", json=record)) == (404, "not_available")
    assert code(person.delete(f"{URL}/instruments/apple/prices/2026-02-01")) == (404, "not_available")
    assert person.get(URL).json() == before
    for id, record in (("echange", SWAP), ("dividende", DIVIDEND)):  # sans ces champs, rien ne change
        plain = {k: v for k, v in record.items() if k not in ("value", "rate")}
        assert person.put(f"{URL}/events/{id}", json=plain).status_code == 204


# ------------------------------------------------------------------ forme écrite, sans base

def test_events_are_written_and_read_back():
    for id, record in (("achat", BUY), ("division", SPLIT), ("echange", SWAP), ("dividende", DIVIDEND)):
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


EURO = {"source": "USD", "target": "EUR", "rate": "0.92"}


@pytest.mark.parametrize("record, changes, expected", [
    (SWAP, {"value": {"amount": 1854.03, "currency": "EUR"}}, "invalid_transaction"),
    (SWAP, {"value": 1854.03}, "invalid_transaction"),
    (SWAP, {"value": {"amount": "1854.03"}}, "invalid_transaction"),
    (SWAP, {"value": {"amount": "0", "currency": "EUR"}}, "invalid_amount"),
    (SWAP, {"value": {"amount": "-1", "currency": "EUR"}}, "invalid_amount"),
    (SWAP, {"value": {"amount": "NaN", "currency": "EUR"}}, "invalid_amount"),
    (SWAP, {"value": {"amount": "1", "currency": "EUE"}}, "invalid_currency"),
    (SWAP, {"value": {"amount": "1", "currency": "euro"}}, "invalid_currency"),
    (SWAP, {"rate": EURO}, "invalid_swap"),  # pas de dollars dans cette opération
    (DIVIDEND, {"value": SWAP["value"]}, "invalid_dividend"),  # l'argent reçu est déjà sa valeur
    (DIVIDEND, {"rate": 0.92}, "invalid_transaction"),
    (DIVIDEND, {"rate": {**EURO, "rate": 0.92}}, "invalid_transaction"),
    (DIVIDEND, {"rate": {**EURO, "rate": "0"}}, "invalid_amount"),
    (DIVIDEND, {"rate": {**EURO, "rate": "Infinity"}}, "invalid_amount"),
    (DIVIDEND, {"rate": {**EURO, "target": "EUE"}}, "invalid_currency"),
    (DIVIDEND, {"rate": {**EURO, "target": "USD"}}, "invalid_currency"),
    (DIVIDEND, {"rate": {"source": "EUR", "target": "USD", "rate": "1.08"}}, "invalid_dividend"),  # à l'envers
    (SPLIT, {"rate": EURO}, "invalid_split"),
    (SPLIT, {"value": SWAP["value"]}, "invalid_split"),
])
def test_refused_values_and_rates(record, changes, expected):
    with pytest.raises(LedgerError) as error:
        read_event("x", {**record, **changes})
    assert error.value.code == expected


def test_what_a_value_and_a_rate_can_go_with():
    def accepted(kind, *moves, **rest):
        movements = [{"account": account, "asset": asset, "quantity": quantity} for account, asset, quantity in moves]
        record = {"kind": kind, "when": BUY["when"], "movements": movements, **rest}
        try:
            return write_event(read_event("x", record)) and True
        except LedgerError as exc:
            assert exc.code == f"invalid_{kind}"
            return False
    worth, pound = {"value": {"amount": "5", "currency": "USD"}}, {"source": "USD", "target": "GBP", "rate": "0.8"}
    assert accepted("reward", ("a", "eth", "1"), **worth)
    assert accepted("reward", ("a", "eth", "1"), **worth, rate=pound)  # le taux de la valeur
    assert accepted("transfer", ("a", "eth", "-1"), ("b", "eth", "1"), **worth)
    assert accepted("deposit", ("a", "eth", "1"), **worth)
    assert not accepted("deposit", ("a", "cash:USD", "1"), **worth)
    fee = {"account": "a", "quantity": "-0.001", "role": "fee"}  # frais de réseau, seuls
    for asset, allowed in (("eth", True), ("cash:USD", False)):
        try:
            read_event("x", {"kind": "fee", "when": BUY["when"], "movements": [{**fee, "asset": asset}], **worth})
        except LedgerError as exc:
            assert not allowed and exc.code == "invalid_fee"
        else:
            assert allowed
    assert accepted("deposit", ("a", "cash:CNH", "1"), rate={"source": "CNH", "target": "EUR", "rate": "0.13"})
    assert not accepted("buy", ("a", "eth", "1"), ("a", "cash:USD", "-5"), **worth)
    change = ("a", "cash:USD", "-5"), ("a", "cash:EUR", "4")
    assert accepted("exchange", *change, rate=pound)
    assert not accepted("exchange", *change, rate=EURO)  # le change donne déjà ce taux
    assert accepted("buy", ("a", "eth", "1"), ("a", "cash:USD", "-5"), rate=pound, value=None)


@pytest.mark.parametrize("day, record, expected", [
    ("2026-02-30", PRICE, "invalid_date"), ("20260201", PRICE, "invalid_date"), ("1026-02-01", PRICE, "invalid_date"),
    ("2026-02-01", {**PRICE, "price": "-1"}, "invalid_amount"), ("2026-02-01", {**PRICE, "price": "4,2"}, "invalid_amount"),
    ("2026-02-01", {**PRICE, "price": "NaN"}, "invalid_amount"), ("2026-02-01", {**PRICE, "price": 4.2}, "invalid_price"),
    ("2026-02-01", {}, "invalid_price"), ("2026-02-01", None, "invalid_price"), ("2026-02-01", {"price": "4.2"}, "invalid_price"),
    ("2026-02-01", {**PRICE, "currency": "euro"}, "invalid_currency"), ("2026-02-01", {**PRICE, "extra": 1}, "invalid_price"),
    ("2026-02-01", {**PRICE, "source": "x" * 121}, "invalid_price"),
])
def test_refused_prices(day, record, expected):
    with pytest.raises(LedgerError) as error:
        ledger.read_price(day, record)
    assert error.value.code == expected


def test_the_small_units_refused_are_those_that_prices_convert():
    assert MINOR_UNITS == {code for code in prices.MINOR_UNITS if code.isupper()}


def test_zero_has_no_sign():
    expired = read_event("x", {**BUY, "movements": [BUY["movements"][0], {**BUY["movements"][1], "quantity": "-0.00"}]})
    assert write_event(expired)["movements"][1]["quantity"] == "0.00"
    worthless = ledger.Book(prices={"a": (ledger.read_price("2026-02-01", {**PRICE, "price": "-0"}),)})
    assert worthless.written()["prices"][0]["price"] == "0"
