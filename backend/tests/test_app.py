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
