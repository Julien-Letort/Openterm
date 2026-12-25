from datetime import date

import pytest

import screens


def test_performance_over_year_end():
    series = [(date(2025, 3, 2), 50.0), (date(2025, 12, 31), 80.0), (date(2026, 1, 30), 100.0),
              (date(2026, 2, 23), 110.0), (date(2026, 2, 27), 125.0), (date(2026, 3, 2), 120.0)]
    m = screens.metrics(series)
    assert m["d1"] == pytest.approx(-4)
    assert m["w1"] == pytest.approx((120 / 110 - 1) * 100)
    assert m["m1"] == pytest.approx(20)  # 31 janvier : week-end, on prend le 30
    assert m["ytd"] == pytest.approx(50)
    assert m["y1"] == pytest.approx(140)


def test_performance_with_short_or_empty_history():
    m = screens.metrics([(date(2026, 3, 1), 10.0), (date(2026, 3, 2), 11.0)])
    assert m["d1"] == pytest.approx(10)
    assert (m["w1"], m["ytd"], m["y1"]) == (None, None, None)
    assert screens.metrics([(date(2026, 3, 2), 11.0)]) is None


def test_year_ago_from_a_leap_day():
    m = screens.metrics([(date(2023, 3, 1), 80.0), (date(2023, 3, 2), 1.0), (date(2024, 2, 29), 100.0)])
    assert m["y1"] == pytest.approx(25)  # 365 jours avant le 29 février 2024 : 1er mars 2023


def test_currency_cross_rates():
    days = [date(2026, 3, 1), date(2026, 3, 2)]
    closes = {"EURUSD=X": list(zip(days, (1.0, 1.1))), "USDJPY=X": list(zip(days, (150.0, 150.0)))}
    m = screens.fx_matrix(closes)
    eur, jpy, usd, gbp = (m["currencies"].index(c) for c in ("EUR", "JPY", "USD", "GBP"))
    assert m["rate"][eur][jpy] == pytest.approx(165)
    assert m["rate"][jpy][eur] == pytest.approx(1 / 165)
    assert m["rate"][usd][jpy] == pytest.approx(150)
    assert m["change"][eur][jpy] == pytest.approx(10)
    assert m["rate"][eur][gbp] is None and m["rate"][eur][eur] is None


def test_yield_curve_spreads_in_basis_points():
    hist = {date(2025, 3, 3): {"2A": 4.0, "10A": 3.5}, date(2026, 1, 30): {"2A": 4.0, "10A": 4.25},
            date(2026, 3, 3): {"2A": 3.5, "10A": 4.0, "30A": 4.6}}
    data = screens.build_curve("US", hist, "TEST")
    two_ten, three_month, ten_thirty = data["spreads"]
    assert [two_ten[k] for k in ("now", "m1", "y1")] == pytest.approx([50, 25, -50])
    assert ten_thirty["now"] == pytest.approx(60) and ten_thirty["m1"] is None
    assert three_month["now"] is None
    assert [c["date"] for c in data["curves"]] == ["2026-03-03", "2026-01-30", "2025-03-03"]


def test_compare_starts_at_zero():
    data = screens.compare({"A": [{"time": 1, "close": None}, {"time": 2, "close": 50}, {"time": 3, "close": 60}],
                            "B": []}, {"A": "Alpha"})
    assert [p["value"] for p in data[0]["points"]] == pytest.approx([0, 20])
    assert data[1] == {"symbol": "B", "name": "B", "points": []}
