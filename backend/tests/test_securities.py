"""Recherche d'un titre, sans réseau. Les réponses de Yahoo sont imitées sous la vraie lecture de yfinance (get_raw_json)."""

from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app
import securities
from ledger import is_isin, read_instrument

LVMH = {"symbol": "MC.PA", "shortname": "LVMH", "longname": "LVMH Moët Hennessy - Louis Vuitton, Société Européenne",
        "quoteType": "EQUITY", "typeDisp": "Equity", "exchange": "PAR", "exchDisp": "Paris", "isYahooFinance": True}
VODAFONE = {"symbol": "VOD.L", "shortname": "VODAFONE GROUP PLC", "quoteType": "EQUITY", "exchange": "LSE", "exchDisp": "London"}
CAC = {"symbol": "^FCHI", "shortname": "CAC 40", "quoteType": "INDEX", "exchange": "PAR", "exchDisp": "Paris"}
EURUSD = {"symbol": "EURUSD=X", "shortname": "EUR/USD", "quoteType": "CURRENCY", "exchange": "CCY", "exchDisp": "CCY"}
CURRENCIES = {"MC.PA": "EUR", "VOD.L": "GBp"}


class Yahoo:
    """Répond aux deux adresses, et note les demandes. Une réponse est un contenu, ou un code d'erreur HTTP."""

    def __init__(self):
        self.calls = []
        self.found = {"lvmh": [LVMH], "MC.PA": [LVMH], "FR0000121014": [LVMH], "vodafone": [VODAFONE]}
        self.search = self.quote = None

    def get(self, url, params=None, timeout=None):
        self.calls.append((url, params))
        if url == securities.SEARCH_URL:
            quotes = self.found.get(params["q"], [])
            answer = self.search or {"count": len(quotes), "quotes": quotes, "news": []}
        else:
            answer = self.quote or {"quoteResponse": {"error": None, "result": [
                {"symbol": s, "currency": CURRENCIES[s]} for s in params["symbols"].split(",") if s in CURRENCIES]}}

        def raise_for_status():
            if isinstance(answer, int):
                raise RuntimeError(f"HTTP Error {answer}: ")
        return SimpleNamespace(raise_for_status=raise_for_status, json=lambda: answer)


@pytest.fixture(params=["auto", "live"])
def yahoo(monkeypatch, request):
    data = pytest.importorskip("yfinance.data")
    fake = Yahoo()
    monkeypatch.setattr(data.YfData, "get", lambda self, url, params=None, timeout=None: fake.get(url, params, timeout))
    monkeypatch.setattr(app, "MODE", request.param)
    monkeypatch.setattr(app, "live", app.LiveProvider())
    monkeypatch.setattr(app, "_pool", ThreadPoolExecutor(max_workers=1))
    return fake


@pytest.fixture(autouse=True)
def empty_cache(monkeypatch):
    monkeypatch.setattr(app, "_cache", {})


@pytest.mark.parametrize("query, isin", [
    ("lvmh", None), ("  MC.PA ", None), ("FR0000121014", "FR0000121014"), ("fr00 0012 1014", "FR0000121014")])
def test_a_name_a_symbol_and_an_isin_find_the_security(yahoo, query, isin):
    assert app.find_securities(query) == {"source": "YAHOO", "isin": isin, "data": [
        {"symbol": "MC.PA", "name": LVMH["longname"], "type": "stock", "currency": "EUR", "priceDivisor": 1,
         "exchange": "Paris"}]}


def test_a_price_in_pence_is_recognised(yahoo):
    [hit] = app.find_securities("vodafone")["data"]
    assert (hit["name"], hit["currency"], hit["priceDivisor"]) == ("VODAFONE GROUP PLC", "GBP", 100)


@pytest.mark.parametrize("code, expected", [
    ("GBp", ("GBP", 100)), ("GBX", ("GBP", 100)), ("GBP", ("GBP", 1)), ("ZAc", ("ZAR", 100)), ("ILA", ("ILS", 100)),
    ("USD", ("USD", 1)), (None, (None, None)), ("", (None, None)), ("usd", (None, None)), ("USDT", (None, None))])
def test_price_currency(code, expected):
    assert securities.price_currency(code) == expected


@pytest.mark.parametrize("quote", [500, {"quoteResponse": {"result": []}}, {"finance": {"error": "Unauthorized"}}])
def test_an_unknown_currency_is_null(yahoo, quote):
    yahoo.quote = quote
    [hit] = app.find_securities("vodafone")["data"]
    assert hit["symbol"] == "VOD.L" and hit["currency"] is None and hit["priceDivisor"] is None


@pytest.mark.parametrize("answer", [500, {"finance": {"result": None, "error": {"code": "Unauthorized"}}}])
def test_a_failure_is_an_error_and_is_not_kept(yahoo, answer):
    yahoo.search = answer
    for _ in range(3):  # en mode auto, deux pannes de suite font passer les autres données au simulé
        with pytest.raises(HTTPException) as error:
            app.find_securities("lvmh")
        assert error.value.status_code == 502 and error.value.detail["code"] == "live_unavailable"
    yahoo.search = None
    assert app.find_securities("lvmh")["source"] == "YAHOO"


def test_without_yfinance_nothing_is_simulated(monkeypatch):
    monkeypatch.setattr(app, "MODE", "auto")
    monkeypatch.setattr(app, "live", None)
    with pytest.raises(HTTPException) as error:
        app.find_securities("apple")
    assert error.value.status_code == 502


def test_nothing_found_is_not_an_error(yahoo):
    assert app.find_securities("zzzz") == {"source": "YAHOO", "isin": None, "data": []}
    assert len(yahoo.calls) == 1  # pas de monnaie à demander


def test_indices_and_currencies_are_left_out_and_results_are_limited(yahoo):
    yahoo.found["many"] = [CAC, EURUSD] + [{**LVMH, "symbol": f"X{n}"} for n in range(18)]
    assert [hit["symbol"] for hit in app.find_securities("many")["data"]] == [f"X{n}" for n in range(10)]


@pytest.mark.parametrize("quote_type, expected", [
    ("EQUITY", "stock"), ("ETF", "etf"), ("MUTUALFUND", "fund"), ("CRYPTOCURRENCY", "crypto"), ("FUTURE", "future"),
    ("OPTION", "option"), ("WARRANT", "other"), (None, "other")])
def test_types_are_those_of_the_ledger(yahoo, quote_type, expected):
    yahoo.found["x"] = [{**LVMH, "quoteType": quote_type}]
    assert app.find_securities("x")["data"][0]["type"] == expected


def test_results_are_kept_for_a_while(yahoo):
    app.find_securities("lvmh")
    app.find_securities("LVMH")
    assert len(yahoo.calls) == 2  # une recherche et une demande de monnaies


def test_the_cache_does_not_grow_without_limit(monkeypatch):
    monkeypatch.setattr(app, "CACHE_MAX", 3)
    for n in range(10):
        app.cached(str(n), 60, lambda: n)
    assert list(app._cache) == ["7", "8", "9"]


@pytest.mark.parametrize("query", ["", "   ", "x" * 101])
def test_an_empty_or_long_search_is_refused(query):
    answer = TestClient(app.app).get("/api/securities", params={"q": query})
    assert answer.status_code == 400
    assert answer.json()["detail"] == {"code": "invalid_search", "params": {"max": "100"}}


def test_a_wrong_check_digit_is_not_an_isin():
    assert securities.clean("fr0000121015") == "fr0000121015"


@pytest.mark.parametrize("query, symbol", [("apple", "AAPL"), ("vod.l", "VOD.L"), ("FR0000121014", "MC.PA")])
def test_simulated_mode_says_so(query, symbol):
    answer = TestClient(app.app).get("/api/securities", params={"q": query}).json()
    assert answer["source"] == "MOCK" and [hit["symbol"] for hit in answer["data"]] == [symbol]


def test_the_simulated_list_fits_the_ledger():
    for isin, symbol, *_ in securities.MOCK_LIST:
        assert isin is None or is_isin(isin)
        [hit] = [h for h in securities.mock_search(symbol) if h["symbol"] == symbol]
        assert read_instrument({**{k: hit[k] for k in ("symbol", "name", "type", "currency")}, "isin": isin})
