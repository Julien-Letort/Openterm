import json
import time
from datetime import date

import pytest

import macro
from macro import Indicator

YOY = Indicator("cpi", "FRED", "X", "%", "yoy")


def monthly(start_year: int, values: list[float]) -> list[tuple[date, float]]:
    return [(date(start_year + i // 12, i % 12 + 1, 1), v) for i, v in enumerate(values)]


def without(points, *missing):
    return [p for p in points if p[0] not in missing]


def test_yoy_compares_with_the_same_month_last_year():
    points = monthly(2024, [100.0] * 12 + [103.0] * 12)
    result = macro._transform(YOY, points)
    assert [d for d, _ in result] == [date(2025, m, 1) for m in range(1, 13)]
    assert [v for _, v in result] == pytest.approx([3.0] * 12)


def test_yoy_with_a_missing_month():
    # +1 point par mois : un décalage d'un seul mois fausse le résultat.
    points = monthly(2024, [100.0 + i for i in range(36)])
    result = dict(macro._transform(YOY, without(points, date(2025, 10, 1))))
    assert result[date(2025, 11, 1)] == pytest.approx((122 / 110 - 1) * 100)
    assert result[date(2026, 9, 1)] == pytest.approx((132 / 120 - 1) * 100)
    # Ni octobre 2025 (absent), ni octobre 2026 (rien à quoi le comparer).
    assert date(2025, 10, 1) not in result and date(2026, 10, 1) not in result


def test_quarterly_yoy_with_a_missing_quarter():
    ind = Indicator("gdp", "FRED", "X", "%", "yoy_q")
    points = [(date(2024 + i // 4, 3 * (i % 4) + 1, 1), 100.0 + i) for i in range(12)]
    result = dict(macro._transform(ind, without(points, date(2025, 4, 1))))
    assert result[date(2025, 7, 1)] == pytest.approx((106 / 102 - 1) * 100)
    assert date(2026, 4, 1) not in result


def test_diff_only_uses_consecutive_months():
    ind = Indicator("nfp", "FRED", "X", "k", "diff")
    points = monthly(2024, [10.0, 12.0, 15.0, 19.0, 24.0])
    assert [v for _, v in macro._transform(ind, points)] == [2, 3, 4, 5]
    gap = dict(macro._transform(ind, without(points, date(2024, 3, 1))))
    assert gap == {date(2024, 2, 1): 2, date(2024, 5, 1): 5}  # pas de variation sur deux mois en avril


def test_daily_series_keep_the_last_value_of_each_month():
    ind = Indicator("10y", "FRED", "X", "%", resample="M")
    points = [(date(2025, 12, 30), 4.0), (date(2025, 12, 31), 4.1), (date(2026, 1, 2), 4.2)]
    assert macro._transform(ind, points) == [(date(2025, 12, 1), 4.1), (date(2026, 1, 1), 4.2)]


def test_year_ago_is_empty_when_that_month_is_missing(today):
    today(2026, 11, 15)
    points = monthly(2025, [float(i) for i in range(22)])  # jusqu'à octobre 2026
    assert macro._summary(YOY, points)["yearAgo"]["date"] == "2025-10-01"
    assert macro._summary(YOY, without(points, date(2025, 10, 1)))["yearAgo"] is None


# --------------------------------------------------------------------------- pannes partielles

def fake_fetch(broken: set[str]):
    points = monthly(2024, [100.0 + i for i in range(26)])

    def fetch(ind: Indicator):
        if ind.series in broken:
            raise RuntimeError("série en panne")
        return points
    return fetch


def ids(data):
    return [i["id"] for i in data["indicators"]]


def test_one_failed_series_does_not_hide_the_others(today):
    today(2026, 3, 2)
    complete = macro.build_region("US", fake_fetch(set()))
    partial = macro.build_region("US", fake_fetch({"CPIAUCSL"}))
    assert complete["missing"] == []
    assert ids(partial) == [i for i in ids(complete) if i != "cpi"]
    assert [m["id"] for m in partial["missing"]] == ["cpi"]


def test_a_discontinued_series_is_reported_missing(today):
    today(2026, 3, 2)
    old = [(date(1990, 1, 1), 1.0)]
    data = macro.build_region("US", lambda ind: old if ind.series == "DGS10" else fake_fetch(set())(ind))
    assert [m["id"] for m in data["missing"]] == ["10y"]


def test_spread_needs_both_countries(today):
    today(2026, 3, 2)
    data = macro.build_region("FR", fake_fetch({"IRLTLT01DEM156N"}))
    assert [m["id"] for m in data["missing"]] == ["spread"]
    assert "10y" in ids(data)


def test_everything_down_is_an_error():
    def down(_):
        raise RuntimeError("réseau coupé")
    with pytest.raises(RuntimeError):
        macro.build_region("US", down)


def test_partial_download_is_completed_from_the_cache_and_retried_soon(today, tmp_path, monkeypatch):
    today(2026, 3, 2)
    monkeypatch.setattr(macro, "CACHE_DIR", tmp_path)
    complete = macro.build_region("US", fake_fetch(set()))
    file = tmp_path / "macro_US.json"
    file.write_text(json.dumps({"saved": time.time() - macro.FRESH_SECONDS - 1, "data": complete}))

    calls = []

    def build():
        calls.append(1)
        return macro.build_region("US", fake_fetch({"CPIAUCSL"}))

    data = macro.disk_cached("macro_US", build)
    assert ids(data) == ids(complete)  # même ordre, IPC repris de la version précédente
    assert data["missing"] == []
    macro.disk_cached("macro_US", build)
    assert len(calls) == 1
    # Un nouvel essai a lieu bien avant les 6 heures habituelles.
    now = time.time()
    monkeypatch.setattr(macro.time, "time", lambda: now + macro.RETRY_SECONDS + 1)
    macro.disk_cached("macro_US", build)
    assert len(calls) == 2


def test_a_cache_file_deleted_during_the_read_is_downloaded_again(tmp_path, monkeypatch):
    monkeypatch.setattr(macro, "CACHE_DIR", tmp_path)
    (tmp_path / "x.json").write_text("{}")

    def deleted(self, **options):
        raise FileNotFoundError(self)

    monkeypatch.setattr(type(tmp_path), "read_text", deleted)
    assert macro.disk_cached("x", lambda: {"points": [1]}) == {"points": [1]}
