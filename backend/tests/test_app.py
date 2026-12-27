"""Les routes sont appelées directement : serve.py ajoute le mot de passe à la même application."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import app
import options as opt

EXPIRY = "2099-01-16"


@pytest.fixture(autouse=True)
def empty_cache(monkeypatch):
    monkeypatch.setattr(app, "_cache", {})


def fake_source(monkeypatch, quote_source="YAHOO", quote=True):
    """Yahoo répond, mais sans cours du sous-jacent dans la chaîne d'options."""
    rows = opt.mock_rows("AAPL", 200, EXPIRY)

    def fetch(method, *args):
        if method == "quotes":
            if not quote:
                raise HTTPException(502, "panne")
            return [app._quote("AAPL", 200.0, 199.0, 1)], quote_source
        return {"option_expirations": {"spot": None, "name": "Apple", "expirations": [EXPIRY]},
                "option_chain": {"spot": None, "name": "Apple", "rows": rows}}[method], "YAHOO"
    monkeypatch.setattr(app, "fetch", fetch)


def test_option_chain_without_a_price_uses_the_quote(monkeypatch):
    fake_source(monkeypatch)
    data = app.options_chain("AAPL")
    assert data["spot"] == 200
    assert data["summary"]["atmStrike"] == pytest.approx(200, abs=5)


@pytest.mark.parametrize("quote", [{"quote": False}, {"quote_source": "MOCK"}])
def test_option_chain_never_mixes_in_a_simulated_price(monkeypatch, quote):
    fake_source(monkeypatch, **quote)
    with pytest.raises(HTTPException) as error:
        app.options_chain("AAPL")
    assert error.value.status_code == 502
    assert error.value.detail == {"code": "price_unavailable", "params": {"symbol": "AAPL"}}


def live_with_options(*expirations):
    provider = object.__new__(app.LiveProvider)
    provider.yf = SimpleNamespace(Ticker=lambda symbol: SimpleNamespace(options=expirations))
    return provider


@pytest.mark.parametrize("symbol", ["^FCHI", "^GDAXI", "^STOXX50E", "MC.PA", "EURUSD=X", "BTC-USD"])
def test_securities_without_options(symbol):
    assert live_with_options().option_expirations(symbol)["expirations"] == []
    assert app.mock.option_expirations(symbol)["expirations"] == []


@pytest.mark.parametrize("symbol", ["AAPL", "SPY", "^SPX", "^VIX"])
def test_empty_answer_for_us_securities_is_a_failure(symbol):
    with pytest.raises(RuntimeError):
        live_with_options().option_expirations(symbol)


def test_unknown_interval_is_refused():
    for call in (lambda: app.history("AAPL", "1y", "xm"), lambda: app.compare("AAPL,MSFT", "1y", "xm")):
        with pytest.raises(HTTPException) as error:
            call()
        assert error.value.status_code == 400


@pytest.mark.parametrize("period, interval", [("1d", "5m"), ("5d", "30m"), ("1y", "1d"), ("5y", "1wk"), ("max", "1mo")])
def test_intervals_used_by_the_interface(period, interval):
    assert len(app.history("AAPL", period, interval)["candles"]) >= 20


@pytest.mark.parametrize("period, interval", [
    ("1d", "5m"), ("1d", "30m"), ("5d", "5m"), ("5d", "30m"), ("1mo", "30m"), ("1mo", "1d"), ("6mo", "1d"),
    ("6mo", "1wk"), ("ytd", "1d"), ("1y", "1d"), ("1y", "1mo"), ("5y", "1d"), ("5y", "1mo")])
def test_earlier_candles_for_indicators(period, interval):
    warmup = 200 if interval not in ("1wk", "1mo") else 60
    result = app.history("AAPL", period, interval, warmup=warmup)
    times = [c["time"] for c in result["candles"]]
    assert times == sorted(set(times))
    assert times.index(result["start"]) == warmup
    assert "day" not in result["candles"][0]
    assert set(result["sessions"]) <= set(times)
    assert bool(result["sessions"]) == (interval in ("5m", "30m"))


def test_period_without_earlier_candles_is_unchanged():
    result = app.history("AAPL", "1y", "1d", warmup=0)
    assert result["start"] == result["candles"][0]["time"]


def test_simulated_prices_do_not_depend_on_the_period():
    short, long = (app.mock.history("MC.PA", p, "1d") for p in ("3mo", "2y"))
    # Le dernier cours simulé bouge toutes les 15 s : on compare des formes, pas des niveaux.
    assert [c["time"] for c in short] == [c["time"] for c in long[-len(short):]]
    ratio = long[-1]["close"] / short[-1]["close"]
    assert short[0]["close"] * ratio == pytest.approx(long[-len(short)]["close"], rel=1e-4)


@pytest.mark.parametrize("day", [2, 7, 8])  # vendredi, puis un week-end
@pytest.mark.parametrize("interval", ["1d", "1wk", "1mo"])
def test_simulated_dates_are_distinct(monkeypatch, day, interval):
    class Frozen(app.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 3, day, 12, tzinfo=tz)

    monkeypatch.setattr(app, "datetime", Frozen)
    times = [c["time"] for c in app.mock.history("AAPL", "5y", interval)]
    assert len(times) == len(set(times)) >= 50


def test_session_day_uses_the_exchange_time_zone(monkeypatch):
    # Tokyo ouvre à 9 h, soit minuit UTC : le jour de bourse vient du fuseau de la place, pas de l'heure UTC.
    days = [{"time": i, "day": d, "open": 1, "high": 1, "low": 1, "close": 1, "volume": 1}
            for i, d in enumerate(["2026-03-02", "2026-03-02", "2026-03-03", "2026-03-03"])]
    monkeypatch.setattr(app, "fetch", lambda *a: (days, "TEST"))
    result = app.history("TOKYO-TEST", "1d", "5m", warmup=100)
    assert result["start"] == 2
    assert result["sessions"] == [0, 2]
