import math
from datetime import timedelta

import pytest

import options as opt


def side(bid=None, ask=None, iv=None, oi=0, volume=0, last=None):
    return {"bid": bid, "ask": ask, "last": last, "iv": iv, "oi": oi, "volume": volume}


def row(strike, call=None, put=None):
    return {"strike": strike, "call": call, "put": put}


def test_realized_vol():
    # Rendements +r, -r, +r, -r : moyenne nulle, variance 4r²/3.
    expected = math.log(1.1) * math.sqrt(4 / 3 * 252) * 100
    assert opt.realized_vol([100, 110, 100, 110, 100], 4) == pytest.approx(expected)
    assert opt.realized_vol([100, 110], 4) is None


def test_summary_figures(today):
    now = today(2026, 3, 2)
    rows = [row(90, call=side(oi=10, volume=100)),
            row(100, call=side(2, 3), put=side(1, 2, volume=50)),
            row(110, put=side(oi=1))]
    s = opt.summary(rows, 100, (now + timedelta(days=30)).isoformat())
    assert s["expectedMove"] == pytest.approx(4)  # 2,5 + 1,5
    assert s["expectedMovePct"] == pytest.approx(4)
    assert s["maxPain"] == 90  # versements : 20 à 90, 110 à 100, 200 à 110
    assert (s["pcVolume"], s["pcOI"], s["days"]) == (0.5, 0.1, 30)


def test_atm_iv_interpolates_and_ignores_strikes_without_a_buyer():
    rows = [row(100, call=side(1, 2, iv=0.2)), row(104, call=side(0, 2, iv=3.0)), row(110, call=side(1, 2, iv=0.3))]
    assert opt.atm_iv(rows, 105) == pytest.approx(0.25)
    assert opt.atm_iv([], 105) is None


def test_30_day_implied_vol(today):
    now = today(2026, 3, 2)
    chains = {(now + timedelta(days=d)).isoformat(): [row(100, call=side(1, 2, iv=iv))]
              for d, iv in ((20, 0.2), (40, 0.3))}
    data = opt.build_vol("X", [], [], 100, chains)
    assert data["iv30"] == pytest.approx(25)
    assert [t["days"] for t in data["term"]] == [20, 40]


def test_smile_uses_out_of_the_money_options():
    rows = [row(60, put=side(1, 2, iv=0.9)), row(90, side(1, 2, iv=0.5), side(1, 2, iv=0.3)),
            row(110, side(1, 2, iv=0.2), side(1, 2, iv=0.6))]
    assert [(p["strike"], p["type"], round(p["iv"])) for p in opt.smile(rows, 100)] == [(90, "put", 30), (110, "call", 20)]


def test_pick_expiries(today):
    now = today(2026, 3, 2)
    days = {(now + timedelta(days=d)).isoformat(): d for d in (0, 1, 6, 32, 200)}
    assert [days[e] for e in opt.pick_expiries(list(days))] == [6, 32, 200]
