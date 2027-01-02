import json
import os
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
    # Téléchargé avant la séance demandée : ce n'est pas encore le cours de ce jour-là.
    later = prices.close("MC.PA", TODAY + timedelta(days=1))
    assert (later.day, later.latest) == (TODAY, True)
    source.known["EARLY"] = prices.Daily("EUR", [(DAYS[3], 103.0, 103.0)], [], TODAY)
    early = prices.close("EARLY", TODAY)
    assert (early.day, early.latest) == (DAYS[3], True)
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


def test_a_price_from_before_a_split_is_given_in_the_shares_of_the_requested_day(source):
    # TOPS, 2026-11 : 1 pour 10 un jour sans cotation. Ici le 26, entre les séances du 24 et du 28.
    source.known["X"] = daily(splits=[(date(2026, 12, 26), Fraction(1, 10))])
    assert close("X", date(2026, 12, 24)) == close("X", date(2026, 12, 25)) == Decimal("10.2")
    price = prices.close("X", date(2026, 12, 27))
    assert (price.day, price.open, price.close) == (date(2026, 12, 24), Decimal("101.5"), 102)
    assert [p.close for p in prices.history("X", DAYS[2])] == [Decimal("10.2"), 103]


@pytest.mark.parametrize("ratio", [Fraction(5000), Fraction(1, 1_000_000), Fraction(0), Fraction(-2), None])
def test_an_implausible_split_makes_earlier_traded_prices_missing(source, ratio):
    # NPN.JO, 2023-09-13 : Yahoo annonce 5000 pour 1, mais le cours n'a pas bougé.
    source.known["X"] = daily(splits=[(DAYS[2], ratio)])
    assert close("X", DAYS[1]) is None
    assert close("X", DAYS[2]) == 102
    assert [p.day for p in prices.history("X", DAYS[0])] == DAYS[2:4]
    assert close("X", DAYS[1], adjusted=True) == 101
    assert len(prices.history("X", DAYS[0], adjusted=True)) == 4


@pytest.mark.parametrize("closes", [
    (0.30, 0.32, 3.15, 3.09, 3.01),  # le saut est au jour de la division
    (0.30, 0.32, 0.32, 3.09, 3.01),  # ou à la séance suivante : le premier jour n'a pas eu d'échange
])
def test_prices_that_yahoo_did_not_adjust_are_missing(source, closes):
    source.known["X"] = daily(closes=closes, splits=[(DAYS[2], Fraction(1, 10))])
    for adjusted in (False, True):
        assert close("X", DAYS[1], adjusted=adjusted) is None
        assert {p.close for p in prices.history("X", DAYS[0], adjusted=adjusted)} <= {Decimal("3.15"), Decimal("3.09")}
        assert close("X", DAYS[3], adjusted=adjusted) == Decimal("3.09")


@pytest.mark.parametrize("ratio, closes", [
    (Fraction(4), (25.0, 25.0, 100.0, 101.0, 102.0)),
    (Fraction(2), (14.0, 14.14, 27.02, 27.0, 27.0)),  # RELIANCE.NS, 1997-10-27
    (Fraction(1, 10), (1000.0, 1000.0, 100.0, 101.0, 102.0)),
])
def test_prices_that_yahoo_adjusted_twice_are_missing(source, ratio, closes):
    source.known["X"] = daily(closes=closes, splits=[(DAYS[2], ratio)])
    for adjusted in (False, True):
        assert close("X", DAYS[1], adjusted=adjusted) is None
        assert [p.day for p in prices.history("X", DAYS[0], adjusted=adjusted)] == DAYS[2:4]


@pytest.mark.parametrize("ratio", [Fraction(4), Fraction(1, 10), Fraction(11, 10)])
def test_a_price_converted_for_a_split_is_never_the_latest(source, ratio):
    """Le registre en dépend : si `latest` est vrai, une division depuis `Price.day` n'a pas été prise en compte."""
    converted = 0
    for offset in range(1, 12):
        split = DAYS[0] + timedelta(days=offset)
        source.known[f"S{offset}"] = daily(splits=[(split, ratio)])
        for after in range(12):
            day = split + timedelta(days=after)
            price = prices.close(f"S{offset}", day)
            if price and price.day < split:
                assert not price.latest
                converted += 1
    assert converted


def test_a_split_that_the_cache_does_not_know_leaves_the_price_as_it_was(source):
    close("MC.PA", TODAY)
    split = TODAY + timedelta(days=1)
    source.known["MC.PA"] = daily(closes=[c / 4 for c in (100.0, 101.0, 102.0, 103.0, 104.0)],
                                  splits=[(split, Fraction(4))])
    price = prices.close("MC.PA", split)
    assert (price.day, price.close, price.latest) == (TODAY, 104, True)  # à l'appelant de l'écarter


def test_large_reverse_splits_and_ordinary_moves_are_kept(source):
    # DCTH, 2019-12-24 : 1 pour 700, bien ajusté.
    source.known["X"] = daily(closes=(30.1, 29.4, 28.7, 24.0, 21.25), splits=[(DAYS[2], Fraction(1, 700))])
    assert close("X", DAYS[1]) == Decimal("0.042")
    source.known["Y"] = daily(closes=(100.0, 100.0, 80.0, 80.0, 80.0), splits=[(DAYS[2], Fraction(2))])
    assert close("Y", DAYS[1]) == 200
    source.known["Z"] = daily(splits=[(DAYS[2], Fraction(1, 25_000))])
    assert close("Z", DAYS[1]) == Decimal("0.00404")


def test_a_split_without_a_price_after_it_cannot_be_checked(source):
    source.known["X"] = daily(splits=[(TODAY + timedelta(days=1), Fraction(4))])
    assert close("X", TODAY) is None
    assert close("X", TODAY + timedelta(days=2)) is None
    assert close("X", TODAY, adjusted=True) == 104


@pytest.mark.parametrize("quoted, currency", [
    ("GBp", "GBP"), ("GBX", "GBP"), ("ZAc", "ZAR"), ("ILA", "ILS"), ("USX", "USD")])
def test_prices_in_hundredths_are_converted(source, quoted, currency):
    source.known["VUSA.L"] = daily(quoted, closes=[7512.5] * 5)
    assert close("VUSA.L", DAYS[0]) == Decimal("75.125")
    assert prices.currency("VUSA.L") == currency


def test_prices_in_thousandths_are_converted(source):
    source.known["NBK.KW"] = daily("KWF", closes=[1012.0] * 5)
    assert close("NBK.KW", DAYS[0]) == Decimal("1.012")
    assert prices.currency("NBK.KW") == "KWD"


def test_an_index_may_have_no_currency(source):
    source.known["^STOXX50E"] = daily(None)
    assert prices.currency("^STOXX50E") is None
    assert prices.close("^STOXX50E", TODAY).currency is None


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
    monkeypatch.setattr(prices, "MEMORY_POINTS", 20)  # 5 jours par symbole, et 1 pour l'entrée
    source.known = {f"S{i}": daily() for i in range(6)}
    for symbol in source.known:
        assert close(symbol, TODAY) == 104
    assert list(prices._memory) == ["prices_S3", "prices_S4", "prices_S5"]


def test_old_cache_files_are_deleted(source, monkeypatch, tmp_path):
    (tmp_path / "rates_USD.json").write_text("x" * 5000)
    source.known = {f"S{i}": daily() for i in range(6)}
    for i, symbol in enumerate(source.known):
        close(symbol, TODAY)
        os.utime(tmp_path / f"prices_{symbol}.json", (i, i))
    size = (tmp_path / "prices_S0.json").stat().st_size
    monkeypatch.setattr(prices, "DISK_BYTES", 3 * size)
    source.known["NEW"] = daily()
    close("NEW", TODAY)
    assert {p.name for p in tmp_path.iterdir()} == {
        "rates_USD.json", "prices_S3.json", "prices_S4.json", "prices_S5.json", "prices_NEW.json"}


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
    def stamp(day):
        return int(datetime(2024, 6, day, 7, tzinfo=timezone.utc).timestamp())

    quote = {"open": [1200.0, None, 0.0, 121.0], "close": [1208.88, None, 120.888, 121.79]}
    quote |= {"high": quote["close"], "low": quote["close"], "volume": [1, 0, 1, 1]}
    chart({"chart": {"error": None, "result": [{
        "meta": {"currency": "GBp", "instrumentType": "EQUITY", "exchangeTimezoneName": "Europe/London",
                 "validRanges": ["max"]},
        "timestamp": [stamp(d) for d in (5, 6, 7, 11)],
        # Le 10 n'a pas de ligne : la colonne « Stock Splits » de yfinance met la division au 7.
        "events": {"splits": {"x": {"date": stamp(10), "numerator": 1, "denominator": 25_000}}},
        "indicators": {"quote": [quote], "adjclose": [{"adjclose": [1.0, None, 1.0, 1.0]}]}}]}})
    found = prices.Yahoo().daily("X.L", date(2024, 6, 1))
    assert found.currency == "GBp"
    assert found.rows == [(date(2024, 6, 5), 1200.0, 1208.88), (date(2024, 6, 7), None, 120.888),
                          (date(2024, 6, 11), 121.0, 121.79)]
    assert found.splits == [(date(2024, 6, 10), Fraction(1, 25_000))]
    assert abs((found.today - datetime.now(timezone.utc).date()).days) <= 1


def test_yahoo_without_an_answer(chart, monkeypatch):
    chart({"chart": {"result": None, "error": {"code": "Not Found", "description": "No data found"}}})
    with pytest.raises(DataError):
        prices.Yahoo().daily("NOPE", date(2024, 6, 1))
    clock = iter([0.0, 10.0])
    monkeypatch.setattr(prices, "time", type("Slow", (), {"monotonic": staticmethod(lambda: next(clock))}))
    with pytest.raises(prices.SourceDown):
        prices.Yahoo().daily("SLOW", date(2024, 6, 1))
