"""L'essai d'une stratégie, à travers son adresse. Les cours viennent d'une source factice, par le vrai prices.py."""

import threading
from datetime import date, timedelta

import pytest
from fastapi import HTTPException
from starlette.testclient import TestClient
from test_auth import auth0, client, sign_in  # noqa: F401  (fixtures)
from test_strategy import ABOVE, CROSS, MONTHLY

import macro
import prices
import trades
import trades_api

URL = "/api/trades/strategies/test"
DAYS = [day for i in range(2500, 0, -1) if (day := date.today() - timedelta(days=i)).weekday() < 5]


def code(response):
    return response.status_code, response.json()["detail"]["code"]


class Source:
    code = "YAHOO"
    calls = 0

    def daily(self, symbol, start):
        self.calls += 1
        if symbol == "NEW":
            days = DAYS[-100:]
        elif symbol == "MC.PA":
            days = [d for d in DAYS if d >= start]
        else:
            raise ValueError("inconnu")
        rows = [(d, 100.0 + i % 90, 101.0 + i % 90) for i, d in enumerate(days)]
        return prices.Daily("EUR", rows, [], date.today())


@pytest.fixture
def source(monkeypatch, tmp_path):
    fake = Source()
    monkeypatch.setattr(prices, "source", fake)
    monkeypatch.setattr(prices, "_memory", {})
    monkeypatch.setattr(prices, "_down_until", 0.0)
    monkeypatch.setattr(macro, "CACHE_DIR", tmp_path)
    return fake


@pytest.fixture
def person(client, auth0, monkeypatch):  # noqa: F811
    monkeypatch.setattr(trades_api, "turns", trades_api.Turns())
    sign_in(client, auth0)
    return client


def ask(person, record=ABOVE, symbol="MC.PA"):
    return person.post(URL, json={"symbol": symbol, **record})


@pytest.mark.parametrize("record", [ABOVE, CROSS, MONTHLY, {**ABOVE, "years": 5, "average": 200}])
def test_the_answer(person, source, record):
    answer = ask(person, record, "mc.pa").json()
    assert (answer["source"], answer["symbol"], answer["currency"]) == ("YAHOO", "MC.PA", "EUR")
    assert answer["to"] == DAYS[-1].isoformat() == answer["days"][-1] and answer["from"] == answer["days"][0]
    assert answer["sessions"] == len(answer["days"]) == len(answer["lines"]["strategy"]) == len(answer["lines"]["holding"])
    assert answer["filled_at"] == "next_open" and answer["limits"] == list(trades.LIMITS)
    for name in ("strategy", "holding"):
        outcome = answer[name]
        assert isinstance(outcome.pop("orders"), int) and all(isinstance(v, str) for v in outcome.values())
        assert float(answer["lines"][name][-1]) == pytest.approx(100 + float(outcome["pct"]), abs=0.011)
        assert float(outcome["value"]) == pytest.approx(100 * (100 + float(outcome["pct"])), abs=0.51)
    assert answer["holding"]["fees"] == "5"


def test_a_result_that_cannot_be_given_is_a_code(person, source):
    assert code(ask(person, symbol="NEW")) == (422, "too_little_history")
    assert code(ask(person, symbol="GONE")) == (502, "price_unavailable")
    assert ask(person, symbol="GONE").json()["detail"]["params"] == {"symbol": "GONE"}


def test_there_is_no_simulated_answer(person, monkeypatch):
    monkeypatch.setattr(prices, "source", None)  # ce que fait TERMINAL_DATA=mock
    assert code(ask(person)) == (502, "price_unavailable")


@pytest.mark.parametrize("symbol", ["", "../X", "A B", "FR0000121014", "A" * 41, 5, None, ["MC.PA"]])
def test_a_wrong_symbol_is_refused_before_any_download(person, source, symbol):
    assert code(ask(person, symbol=symbol)) == (422, "invalid_symbol") and source.calls == 0


def test_wrong_settings_are_refused_before_any_download(person, source):
    assert code(ask(person, {**ABOVE, "years": 40})) == (422, "invalid_strategy")
    assert code(ask(person, {**ABOVE, "fee": 5})) == (422, "invalid_amount")
    assert source.calls == 0


def test_only_signed_in_people(person, source):
    stranger = TestClient(person.app, base_url="https://tradingdata.fr", follow_redirects=False)
    assert code(ask(stranger)) == (401, "signed_out")


def test_tests_are_limited_for_each_person(person, source, auth0):  # noqa: F811
    assert [ask(person).status_code for _ in range(11)] == [200] * 10 + [429]
    assert code(ask(person)) == (429, "too_many_tests")
    other = TestClient(person.app, base_url="https://tradingdata.fr", follow_redirects=False)
    auth0.claims = {"sub": "auth0|2"}
    sign_in(other, auth0)
    assert ask(other).status_code == 200


def test_the_limits_over_time(monkeypatch):
    now = [0.0]
    monkeypatch.setattr(trades_api.time, "monotonic", lambda: now[0])
    turns, done = trades_api.Turns(), 0
    for now[0] in range(0, 3500, 5):
        try:
            with turns.turn("a"):
                done += 1
        except HTTPException:
            pass
    assert done == 60
    now[0] = 8000.0
    with turns.turn("b"):
        assert list(turns.past) == ["b"]  # « a » est oubliée au bout d'une heure


def test_one_test_at_a_time_and_few_in_all(person, source, monkeypatch):
    entered, go = threading.Semaphore(0), threading.Event()

    def slow(*args, **kwargs):
        entered.release()
        go.wait(10)

    monkeypatch.setattr(prices, "history", slow)
    first = threading.Thread(target=ask, args=(person,))
    first.start()
    assert entered.acquire(timeout=10)
    try:
        assert code(ask(person)) == (429, "too_many_tests")
        with trades_api.turns.turn("b"), trades_api.turns.turn("c"), trades_api.turns.turn("d"):
            with pytest.raises(HTTPException) as error, trades_api.turns.turn("e"):
                pass
            assert error.value.status_code == 429
    finally:
        go.set()
        first.join()
    assert trades_api.turns.running == set()  # une panne aussi rend la place
