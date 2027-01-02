"""Recherche d'un titre, sans réseau. Les réponses de Yahoo sont imitées sous la vraie lecture de yfinance (get_raw_json)."""

import logging
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app
import securities
import serve
from ledger import is_isin, read_instrument

LVMH = {"symbol": "MC.PA", "shortname": "LVMH", "longname": "LVMH Moët Hennessy - Louis Vuitton, Société Européenne",
        "quoteType": "EQUITY", "typeDisp": "Equity", "exchange": "PAR", "exchDisp": "Paris", "isYahooFinance": True}
VODAFONE = {"symbol": "VOD.L", "shortname": "VODAFONE GROUP PLC", "quoteType": "EQUITY", "exchange": "LSE", "exchDisp": "London"}
CAC = {"symbol": "^FCHI", "shortname": "CAC 40", "quoteType": "INDEX", "exchange": "PAR", "exchDisp": "Paris"}
EURUSD = {"symbol": "EURUSD=X", "shortname": "EUR/USD", "quoteType": "CURRENCY", "exchange": "CCY", "exchDisp": "CCY"}
URL = "/api/securities/search"
CURRENCIES = {"MC.PA": "EUR", "VOD.L": "GBp"}


def find(text):
    return app.find_securities(app.SecuritySearch(q=text))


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
    return fake


@pytest.fixture(autouse=True)
def fresh_state(monkeypatch):
    for name in ("_cache", "_failures", "_open_until", "_last_failed"):
        monkeypatch.setattr(app, name, {}, raising=False)


@pytest.mark.parametrize("query, isin", [
    ("lvmh", None), ("  MC.PA ", None), ("FR0000121014", "FR0000121014"), ("fr00 0012 1014", "FR0000121014")])
def test_a_name_a_symbol_and_an_isin_find_the_security(yahoo, query, isin):
    assert find(query) == {"source": "YAHOO", "isin": isin, "data": [
        {"symbol": "MC.PA", "name": LVMH["longname"], "type": "stock", "currency": "EUR", "priceDivisor": 1,
         "exchange": "Paris"}]}


def test_a_price_in_pence_is_recognised(yahoo):
    [hit] = find("vodafone")["data"]
    assert (hit["name"], hit["currency"], hit["priceDivisor"]) == ("VODAFONE GROUP PLC", "GBP", 100)


@pytest.mark.parametrize("code, expected", [
    ("GBp", ("GBP", 100)), ("GBX", ("GBP", 100)), ("GBP", ("GBP", 1)), ("ZAc", ("ZAR", 100)), ("ILA", ("ILS", 100)),
    ("USD", ("USD", 1)), (None, (None, None)), ("", (None, None)), ("usd", (None, None)), ("USDT", (None, None)),
    ("USX", ("USD", 100)), ("KWF", ("KWD", 1000)), ("XYZ", (None, None))])
def test_price_currency(code, expected):
    assert securities.price_currency(code) == expected


@pytest.mark.parametrize("quote", [500, {"quoteResponse": {"result": []}}, {"finance": {"error": "Unauthorized"}}])
def test_an_unknown_currency_is_null(yahoo, quote):
    yahoo.quote = quote
    [hit] = find("vodafone")["data"]
    assert hit["symbol"] == "VOD.L" and hit["currency"] is None and hit["priceDivisor"] is None


@pytest.mark.parametrize("answer", [500, {"finance": {"result": None, "error": {"code": "Unauthorized"}}}])
def test_a_failure_is_an_error_and_is_not_kept(yahoo, answer):
    yahoo.search = answer
    with pytest.raises(HTTPException) as error:
        find("lvmh")
    assert error.value.status_code == 502 and error.value.detail["code"] == "live_unavailable"
    yahoo.search = None
    assert find("lvmh")["source"] == "YAHOO"


def failure(text):
    with pytest.raises(HTTPException) as error:
        find(text)
    assert error.value.status_code == 502
    return error.value.detail


def test_different_searches_that_fail_pause_the_searches_without_simulating(yahoo, monkeypatch):
    yahoo.search = 500
    for text in ("lvmh", "vodafone"):
        assert failure(text)["reason"] == "HTTP Error 500: "
    paused = {"code": "live_unavailable", "params": {}, "reason": {"code": "paused", "params": {}}}
    assert [failure(text) for text in ("lvmh", "other")] == [paused, paused]
    assert len(yahoo.calls) == 2  # pendant la pause, Yahoo n'est plus interrogé
    yahoo.search = None
    monkeypatch.setattr(app, "_open_until", {"securities": 0})
    assert find("lvmh")["source"] == "YAHOO"


def test_one_search_that_keeps_failing_does_not_pause_the_others(yahoo):
    yahoo.search = 429
    for text in ("odd", "ODD", "odd", "ódd"):
        failure(text)
    yahoo.search = None
    assert find("lvmh")["source"] == "YAHOO"


def test_a_search_is_never_shown_to_the_next_person(yahoo, monkeypatch):
    def fail(query):
        raise RuntimeError(f"no answer for {query}")
    monkeypatch.setattr(app.live, "securities", fail, raising=False)
    failure("secret-one")
    failure("secret-two")
    assert "secret" not in str(failure("third"))
    assert "secret" not in str(vars(app)["_last_failed"])


def test_an_answer_without_results_does_not_repeat_the_search(yahoo):
    yahoo.search = {"finance": {"result": None}}
    assert "secret-search" not in str(failure("secret-search"))


def test_hanging_searches_do_not_hold_up_the_quotes(yahoo, monkeypatch):
    release = threading.Event()
    monkeypatch.setattr(yahoo, "get", lambda *args: release.wait(10) and None)
    monkeypatch.setitem(app.SLOW_METHODS, "securities", 0.2)
    monkeypatch.setattr(app, "LIVE_TIMEOUT", 1)
    monkeypatch.setattr(app.live, "quotes", lambda symbols: ["real"], raising=False)

    def one(n):
        with pytest.raises(HTTPException):
            find(f"x{n}")
    try:
        with ThreadPoolExecutor(12) as people:
            list(people.map(one, range(12)))
        assert app.fetch("quotes", ["AAPL"]) == (["real"], "YAHOO")
    finally:
        release.set()


def test_without_yfinance_nothing_is_simulated(monkeypatch):
    monkeypatch.setattr(app, "MODE", "auto")
    monkeypatch.setattr(app, "live", None)
    with pytest.raises(HTTPException) as error:
        find("apple")
    assert error.value.status_code == 502


def test_nothing_found_is_not_an_error(yahoo):
    assert find("zzzz") == {"source": "YAHOO", "isin": None, "data": []}
    assert len(yahoo.calls) == 1  # pas de monnaie à demander


def test_indices_and_currencies_are_left_out_and_results_are_limited(yahoo):
    yahoo.found["many"] = [CAC, EURUSD] + [{**LVMH, "symbol": f"X{n}"} for n in range(18)]
    assert [hit["symbol"] for hit in find("many")["data"]] == [f"X{n}" for n in range(10)]


@pytest.mark.parametrize("quote_type, expected", [
    ("EQUITY", "stock"), ("ETF", "etf"), ("MUTUALFUND", "fund"), ("CRYPTOCURRENCY", "crypto"), ("FUTURE", "future"),
    ("MONEYMARKET", "fund"), ("MONEY_MARKET", "fund"), ("OPTION", "option"), ("WARRANT", "other"), (None, "other")])
def test_types_are_those_of_the_ledger(yahoo, quote_type, expected):
    yahoo.found["x"] = [{**LVMH, "quoteType": quote_type}]
    assert find("x")["data"][0]["type"] == expected


def test_the_type_of_the_currency_request_wins(yahoo):
    yahoo.found["btcc"] = [{**LVMH, "symbol": "BTCC-B.TO", "quoteType": "EQUITY"}]
    yahoo.quote = {"quoteResponse": {"result": [{"symbol": "BTCC-B.TO", "currency": "CAD", "quoteType": "ETF"}]}}
    assert find("btcc")["data"][0]["type"] == "etf"


def test_a_missing_currency_is_asked_again(yahoo):
    yahoo.quote = 500
    assert find("vodafone")["data"][0]["currency"] is None
    yahoo.quote = None
    assert find("vodafone")["data"][0]["currency"] == "GBP"


def test_results_are_kept_for_a_while(yahoo):
    find("lvmh")
    find("LVMH")
    assert len(yahoo.calls) == 2  # une recherche et une demande de monnaies


def test_the_cache_does_not_grow_without_limit(monkeypatch):
    monkeypatch.setattr(app, "CACHE_MAX", 3)
    for n in range(10):
        app.cached(str(n), 60, lambda: n)
    assert list(app._cache) == ["7", "8", "9"]


def test_the_cache_holds_its_limit_with_several_threads(monkeypatch):
    monkeypatch.setattr(app, "CACHE_MAX", 50)
    interval = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    try:
        with ThreadPoolExecutor(8) as threads:
            list(threads.map(lambda n: app.cached(str(n), 60, lambda: n), range(20_000)))
    finally:
        sys.setswitchinterval(interval)
    assert len(app._cache) == 50


def test_the_cache_shrinks_back_to_its_limit(monkeypatch):
    monkeypatch.setattr(app, "CACHE_MAX", 3)
    app._cache.update({f"old{n}": (0, n) for n in range(6)})
    app.cached("new", 60, lambda: 1)
    assert list(app._cache) == ["old4", "old5", "new"]


@pytest.mark.parametrize("text, sent", [
    ("Société Générale", "Societe Generale"), ("L’Oréal", "L'Oreal"), ("Hermès", "Hermes"), ("Moët", "Moet"),
    ("Crédit Agricole", "Credit Agricole"), ("Münchener Rück", "Munchener Ruck"), ("Ørsted", "Orsted"), ("Mærsk", "Maersk"),
    ("ŁÓDŹ", "LODZ"), ("Œuvre Straße", "OEuvre Strasse"), ("A–B", "A-B"), ("iShares® S&P 500", "iShares S&P 500"),
    ("socie\u0301te\u0301", "societe"), ("^FCHI", "^FCHI"), ("a\tb\u00a0c", "a b c"),
    ("a\u200bb\ufeff\u202a", "ab"), ("FR00\u200b00121014", "FR0000121014"), ("Dr. A/S", "Dr. A/S"), ("A...", "A...")])
def test_yahoo_receives_the_text_without_accents(yahoo, text, sent):
    find(text)
    assert yahoo.calls[0][1]["q"] == sent


@pytest.mark.parametrize("text", ["日本", "Газпром", "🙂", "Apple 🙂", "<script>", "a>b", "a\x00b", "\u200b", "€", "&", "\ud800",
                                  "a../b", "a..\\b", "a/..", "a.. /b", "．．／a", "‥/a", "a.\u200b./", "a.\u0301./", "a.®./", "%2e%2e%2f", "a%2Fb"])
def test_a_text_yahoo_cannot_search_is_refused_before_asking(yahoo, text):
    with pytest.raises(HTTPException) as error:
        find(text)
    assert error.value.status_code == 400 and error.value.detail["code"] == "invalid_search"
    assert yahoo.calls == []


@pytest.mark.parametrize("body", [{"q": "secret-search"}, {"q": ["secret-search"]}, {"other": "secret-search"}, {"q": "<secret-search>"}])
def test_the_search_is_never_in_the_address_or_the_logs(yahoo, caplog, body):
    yahoo.found["secret-search"] = [LVMH]
    yahoo.quote = 500  # écrit un avertissement
    with caplog.at_level(logging.DEBUG):
        answer = TestClient(serve.app).post(URL, json=body, auth=("testeur", "clé:secrète"))
    assert answer.status_code == (200 if body == {"q": "secret-search"} else 400 if isinstance(body.get("q"), str) else 422)
    assert "secret-search" not in str(answer.request.url) + caplog.text


@pytest.mark.parametrize("query", ["", "   ", "x" * 101])
def test_an_empty_or_long_search_is_refused(query):
    answer = TestClient(app.app).post(URL, json={"q": query})
    assert answer.status_code == 400
    assert answer.json()["detail"] == {"code": "invalid_search", "params": {"max": "100"}}


def test_a_wrong_check_digit_is_not_an_isin():
    assert securities.clean("fr0000121015") == "fr0000121015"


@pytest.mark.parametrize("query, symbol", [("apple", "AAPL"), ("vod.l", "VOD.L"), ("moët", "MC.PA"), ("FR0000121014", "MC.PA")])
def test_simulated_mode_says_so(query, symbol):
    answer = TestClient(app.app).post(URL, json={"q": query}).json()
    assert answer["source"] == "MOCK" and [hit["symbol"] for hit in answer["data"]] == [symbol]


def test_the_simulated_list_fits_the_ledger():
    for isin, symbol, *_ in securities.MOCK_LIST:
        assert isin is None or is_isin(isin)
        [hit] = [h for h in securities.mock_search(symbol) if h["symbol"] == symbol]
        assert read_instrument({**{k: hit[k] for k in ("symbol", "name", "type", "currency")}, "isin": isin})
