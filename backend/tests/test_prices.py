import json
import threading
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from fractions import Fraction

import pytest

import macro
import prices
from errors import DataError

TODAY = date(2026, 12, 29)
# Le 25 décembre est férié, puis vient un week-end. Le 29, la séance n'est pas finie.
DAYS = [date(2026, 12, d) for d in (22, 23, 24, 28, 29)]


def daily(currency="EUR", closes=(100.0, 101.0, 102.0, 103.0, 104.0), splits=()):
    return prices.Daily(currency, [(day, c - 0.5, c) for day, c in zip(DAYS, closes)], list(splits), TODAY)


@pytest.fixture
def source(monkeypatch, tmp_path):
    """Une source sans réseau. `down` : elle ne répond plus. `calls` : les symboles demandés, et depuis quand."""
    class Fake:
        down = False
        now = datetime(2026, 12, 29, 12, tzinfo=timezone.utc).timestamp()

        def __init__(self):
            self.calls = []
            self.known = {"MC.PA": daily()}

        def daily(self, symbol, start):
            self.calls.append((symbol, start))
            if self.down:
                raise prices.SourceDown("en panne")
            if symbol not in self.known:
                raise DataError("no_data", symbol=symbol)
            return self.known[symbol]

    class Frozen(date):
        @classmethod
        def today(cls):
            return TODAY

    fake = Fake()
    monkeypatch.setattr(prices, "source", fake)
    monkeypatch.setattr(prices, "date", Frozen)
    monkeypatch.setattr(prices, "_memory", {})
    monkeypatch.setattr(prices, "_down_until", 0.0)
    monkeypatch.setattr(macro, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(macro.time, "time", lambda: fake.now)  # le même module « time » que prices
    return fake


def close(symbol, day, **options):
    price = prices.close(symbol, day, **options)
    return price and price.close


def test_the_price_is_the_one_of_the_day(source):
    price = prices.close("MC.PA", date(2026, 12, 23))
    assert price == prices.Price(date(2026, 12, 23), Decimal("100.5"), Decimal("101"), "EUR")
    assert prices.currency("MC.PA") == "EUR"


def test_a_closed_day_takes_the_price_before(source):
    for day in (25, 26, 27):
        assert prices.close("MC.PA", date(2026, 12, day)).day == date(2026, 12, 24)
    assert close("MC.PA", date(2026, 12, 25), max_age=timedelta(0)) is None


def test_a_price_that_is_too_old_or_before_the_history_is_missing(source):
    assert close("MC.PA", date(2027, 1, 5)) == 104
    assert close("MC.PA", date(2027, 1, 6)) is None
    assert close("MC.PA", date(2026, 12, 21)) is None


def test_the_session_of_today_is_not_a_close(source):
    assert prices.close("MC.PA", TODAY).latest
    assert not prices.close("MC.PA", date(2026, 12, 28)).latest
    assert [p.day for p in prices.history("MC.PA", date(2026, 12, 23))] == DAYS[1:4]
    # Le lendemain, la clôture remplace le dernier cours, et entre dans l'historique.
    source.known["MC.PA"] = prices.Daily("EUR", [(TODAY, 103.0, 105.0)], [], TODAY + timedelta(days=1))
    source.now += 24 * 3600
    assert prices.history("MC.PA", TODAY) == [prices.Price(TODAY, Decimal(103), Decimal(105), "EUR")]


def test_prices_before_a_split_are_those_traded_at_the_time(source):
    # 4 pour 1 le 24, puis un regroupement de 3 en 1 le 28 : la source a tout ramené aux actions d'aujourd'hui.
    source.known["X"] = daily(closes=(300.0, 303.0, 306.0, 309.0, 312.0),
                              splits=[(date(2026, 12, 24), Fraction(4)), (date(2026, 12, 28), Fraction(1, 3))])
    traded = prices.history("X", DAYS[0])
    assert [p.close for p in traded] == [400, 404, 102, 309]
    assert traded[0].open == Decimal("399.3333")
    assert [p.close for p in prices.history("X", DAYS[0], adjusted=True)] == [300, 303, 306, 309]
    assert close("X", date(2026, 12, 23)) == 404
    assert close("X", date(2026, 12, 23), adjusted=True) == 303


@pytest.mark.parametrize("quoted, currency", [("GBp", "GBP"), ("GBX", "GBP"), ("ZAc", "ZAR"), ("ILA", "ILS")])
def test_prices_in_hundredths_are_converted(source, quoted, currency):
    source.known["VUSA.L"] = daily(quoted, closes=[7512.5] * 5)
    assert close("VUSA.L", DAYS[0]) == Decimal("75.125")
    assert prices.currency("VUSA.L") == currency


def test_prices_in_pounds_are_kept(source):
    source.known["VUSA.L"] = daily("GBP", closes=[75.125] * 5)
    assert close("VUSA.L", DAYS[0]) == Decimal("75.125")


def test_float_noise_is_removed_and_the_disk_keeps_text(source, tmp_path):
    source.known["X"] = daily(closes=(186.39999389648438, 93429.203125, 0.000012345, 101.0, -37.630001))
    assert [p.close for p in prices.history("X", DAYS[0])] == [
        Decimal("186.4"), Decimal("93429.2"), Decimal("0.000012345"), 101]
    points = json.loads((tmp_path / "prices_X.json").read_text())["data"]["points"]
    assert [p[2] for p in points] == ["186.4", "93429.2", "0.000012345", "101", "-37.63"]


def test_an_unsafe_symbol_is_missing_and_never_asked_for(source):
    for symbol in ("", "../X", "A/B", "A_B", "A B", "A\n", ".", "A%2F", "A?b", "X" * 41, "FR0000121014"):
        assert close(symbol, TODAY) is None
        assert prices.history(symbol, TODAY) is None
        assert prices.currency(symbol) is None
    assert source.calls == []


@pytest.mark.parametrize("symbol", [
    "MC.PA", "mc.pa", "BTC-USD", "VUSA.L", "^STOXX50E", "EURUSD=X", "M&M.NS", "0P0000ZWX4.F"])
def test_usual_symbols_are_accepted(source, symbol):
    source.known[symbol.upper()] = daily()
    assert close(symbol, TODAY) == 104


def test_prices_are_downloaded_once(source):
    for day in DAYS:
        close("MC.PA", day)
    prices._memory.clear()  # un redémarrage : le disque suffit
    close("MC.PA", TODAY)
    assert source.calls == [("MC.PA", date(2021, 1, 1))]


def test_the_whole_history_is_downloaded_only_for_an_old_date(source):
    close("MC.PA", date(2021, 1, 8))
    assert source.calls == [("MC.PA", date(2021, 1, 1))]
    close("MC.PA", date(2021, 1, 7))
    assert source.calls[1:] == [("MC.PA", prices.FIRST_DAY)]


def test_the_whole_history_serves_recent_dates_too(source):
    close("MC.PA", date(2010, 1, 4))
    assert close("MC.PA", TODAY) == 104
    assert prices.currency("MC.PA") == "EUR"
    assert len(source.calls) == 1


def test_an_outage_gives_no_price_and_is_not_retried_at_once(source):
    source.down = True
    for symbol in ("MC.PA", "MC.PA", "AIR.PA"):  # le deuxième symbole n'attend pas la source à son tour
        assert prices.close(symbol, TODAY) is None
        assert prices.history(symbol, TODAY) is None
    assert len(source.calls) == 1
    source.down = False
    source.now += prices.FAILURE_SECONDS + 1
    assert close("MC.PA", TODAY) == 104


def test_an_unknown_symbol_does_not_block_the_others(source):
    assert close("NOPE", TODAY) is None
    assert close("NOPE", TODAY) is None
    assert close("MC.PA", TODAY) == 104
    assert len(source.calls) == 2


def test_an_outage_keeps_the_known_prices(source):
    close("MC.PA", TODAY)
    source.down = True
    source.now += macro.FRESH_SECONDS + 1
    assert close("MC.PA", TODAY) == 104
    assert len(source.calls) == 2


def test_an_empty_answer_is_missing(source):
    source.known["X"] = prices.Daily("EUR", [], [], TODAY)
    assert close("X", TODAY) is None


def test_several_symbols_are_prepared_together(source):
    symbols = [f"S{i}" for i in range(20)]
    source.known = {s: daily() for s in symbols}
    prices.load(symbols + symbols, TODAY)
    assert sorted(s for s, _ in source.calls) == sorted(symbols)
    assert all(close(s, TODAY) == 104 for s in symbols)
    assert len(source.calls) == 20


def test_simultaneous_requests_download_once(source):
    threads = [threading.Thread(target=close, args=("MC.PA", TODAY)) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(source.calls) == 1


def test_memory_is_bounded(source, monkeypatch):
    monkeypatch.setattr(prices, "MEMORY_SERIES", 3)
    for i in range(6):
        close(f"S{i}", TODAY)
    assert len(prices._memory) == 3


def test_simulated_mode_has_no_price():
    assert prices.source is None  # conftest : TERMINAL_DATA=mock
    assert prices.close("MC.PA", TODAY) is None
    assert prices.history("MC.PA", TODAY) is None
    assert prices.currency("MC.PA") is None
    prices.load(["MC.PA"], TODAY)
    assert prices._memory == {}


@pytest.fixture
def chart(monkeypatch, tmp_path):
    """Le vrai yfinance, avec une réponse de Yahoo écrite ici d'après ce que yfinance lit."""
    import yfinance as yf
    from yfinance.data import YfData

    def serve(answer):
        class Response:
            text = ""

            def json(self):
                return answer

        monkeypatch.setattr(yf.Ticker, "_get_ticker_tz", lambda self, timeout: "Europe/London", raising=True)
        monkeypatch.setattr(YfData, "get", lambda self, url, params=None, timeout=0: Response())
    return serve


def test_reading_yahoo_through_yfinance(chart):
    stamps = [int(datetime(2024, 6, d, 7, tzinfo=timezone.utc).timestamp()) for d in (5, 6, 7, 10)]
    quote = {"open": [1200.0, None, 120.0, 121.0], "close": [1208.88, None, 120.888, 121.79]}
    quote |= {"high": quote["close"], "low": quote["close"], "volume": [1, 0, 1, 1]}
    chart({"chart": {"error": None, "result": [{
        "meta": {"currency": "GBp", "instrumentType": "EQUITY", "exchangeTimezoneName": "Europe/London",
                 "validRanges": ["max"]},
        "timestamp": stamps,
        "events": {"splits": {"x": {"date": stamps[3], "numerator": 1, "denominator": 3}}},
        "indicators": {"quote": [quote], "adjclose": [{"adjclose": [1.0, None, 1.0, 1.0]}]}}]}})
    found = prices.Yahoo().daily("X.L", date(2024, 6, 1))
    assert found.currency == "GBp"
    assert found.rows == [(date(2024, 6, 5), 1200.0, 1208.88), (date(2024, 6, 7), 120.0, 120.888),
                          (date(2024, 6, 10), 121.0, 121.79)]
    assert found.splits == [(date(2024, 6, 10), Fraction(1, 3))]
    assert abs((found.today - datetime.now(timezone.utc).date()).days) <= 1


def test_yahoo_without_an_answer(chart, monkeypatch):
    chart({"chart": {"result": None, "error": {"code": "Not Found", "description": "No data found"}}})
    with pytest.raises(DataError):
        prices.Yahoo().daily("NOPE", date(2024, 6, 1))
    clock = iter([0.0, 10.0])
    monkeypatch.setattr(prices, "time", type("Slow", (), {"monotonic": staticmethod(lambda: next(clock))}))
    with pytest.raises(prices.SourceDown):
        prices.Yahoo().daily("SLOW", date(2024, 6, 1))
