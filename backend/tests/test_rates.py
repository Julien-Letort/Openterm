from datetime import date
from decimal import Decimal

import pytest

import macro
import rates

HEADER = "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE\n"
QUOTES = {
    # Le 25 décembre est férié, puis vient un week-end.
    "USD": {"2026-12-28": "1.1800", "2026-12-23": "1.2000", "2026-12-24": "1.2500", "2026-12-25": ""},
    "GBP": {"2026-12-24": "0.8000", "2026-12-25": "NaN", "2026-12-28": "0.8100"},
    "HRK": {"2022-12-30": "7.5365"},
}


@pytest.fixture
def ecb(monkeypatch, tmp_path):
    """La BCE, sans réseau. `down` : elle ne répond plus. `calls` : les monnaies demandées."""
    class Ecb:
        down = False
        calls: list[str] = []
        now = 1_800_000_000.0

    source = Ecb()
    source.calls = []

    def get(url):
        currency = url.split("EXR/D.")[1][:3]
        source.calls.append(currency)
        if source.down:
            raise ConnectionError("en panne")
        return HEADER + "".join(
            f"EXR.D.{currency}.EUR.SP00.A,D,{currency},EUR,SP00,A,{day},{value}\n"
            for day, value in QUOTES.get(currency, {}).items())

    monkeypatch.setattr(macro, "_get", get)
    monkeypatch.setattr(macro, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(macro.time, "time", lambda: source.now)  # le même module « time » que rates
    monkeypatch.setattr(rates, "_memory", {})
    return source


def test_rates_in_each_direction(ecb):
    day = date(2026, 12, 24)
    assert rates.rate("EUR", "USD", day) == Decimal("1.25")
    assert rates.rate("USD", "EUR", day) == Decimal("0.8")
    assert rates.rate("GBP", "USD", day) == Decimal("1.5625")  # 1,25 / 0,80
    assert rates.convert(Decimal("1000"), "USD", "GBP", day) == Decimal("640")


def test_the_rate_is_the_one_of_the_day(ecb):
    assert rates.rate("EUR", "USD", date(2026, 12, 23)) == Decimal("1.2")
    assert rates.rate("EUR", "USD", date(2026, 12, 28)) == Decimal("1.18")


def test_a_day_without_a_rate_takes_the_one_before(ecb):
    for day in (25, 26, 27):
        assert rates.rate("EUR", "USD", date(2026, 12, day)) == Decimal("1.25")
        assert rates.rate("EUR", "GBP", date(2026, 12, day)) == Decimal("0.8")


def test_a_rate_that_is_too_old_is_missing(ecb):
    assert rates.rate("EUR", "USD", date(2027, 1, 4)) == Decimal("1.18")
    assert rates.rate("EUR", "USD", date(2027, 1, 5)) is None
    assert rates.rate("EUR", "HRK", date(2022, 12, 31)) is not None
    assert rates.rate("EUR", "HRK", date(2026, 12, 24)) is None  # la Croatie est passée à l'euro


def test_a_day_before_the_history_is_missing(ecb):
    assert rates.rate("EUR", "USD", date(2026, 12, 22)) is None


def test_the_same_currency_needs_no_source(ecb):
    ecb.down = True
    assert rates.rate("EUR", "EUR", date(1990, 1, 1)) == 1
    assert rates.convert(Decimal("12.34"), "USD", "USD", date(2026, 12, 24)) == Decimal("12.34")
    assert ecb.calls == []


def test_an_unknown_currency_is_missing_and_never_asked_for(ecb):
    assert rates.rate("XYZ", "EUR", date(2026, 12, 24)) is None
    assert rates.rate("../", "EUR", date(2026, 12, 24)) is None
    assert ecb.calls == []


def test_rates_are_downloaded_once(ecb):
    for _ in range(3):
        rates.rate("EUR", "USD", date(2026, 12, 24))
    rates._memory.clear()  # un redémarrage : le disque suffit
    rates.rate("EUR", "USD", date(2026, 12, 24))
    assert ecb.calls == ["USD"]


def test_an_outage_gives_no_rate_and_is_not_retried_at_once(ecb):
    ecb.down = True
    for _ in range(3):
        assert rates.rate("EUR", "USD", date(2026, 12, 24)) is None
    assert ecb.calls == ["USD"]
    ecb.down = False
    ecb.now += rates.FAILURE_SECONDS + 1
    assert rates.rate("EUR", "USD", date(2026, 12, 24)) == Decimal("1.25")


def test_an_outage_keeps_the_known_rates(ecb):
    rates.rate("EUR", "USD", date(2026, 12, 24))
    ecb.down = True
    ecb.now += macro.FRESH_SECONDS + 1
    assert rates.rate("EUR", "USD", date(2026, 12, 24)) == Decimal("1.25")
    assert ecb.calls == ["USD", "USD"]


def test_an_empty_answer_is_an_outage(ecb):
    assert rates.rate("EUR", "CHF", date(2026, 12, 24)) is None
