"""L'essai d'une stratégie : chaque règle comparée à un calcul fait à la main, puis à un autre calcul, écrit séparément."""

import random
from datetime import date, timedelta
from decimal import Decimal

import pytest

import trades
from trades import Rule, Rules, Session, StrategyError, read_rules, run

D = Decimal
ABOVE = {"rule": "above_average", "years": 1, "average": 20, "capital": "10000", "fee": "5"}
CROSS = {**ABOVE, "rule": "averages_cross", "average": 50, "short": 20}
MONTHLY = {"rule": "monthly", "years": 1, "capital": "10000", "fee": "5"}


def rules(rule, **changes):
    """Réglages sans passer par read_rules : de courtes moyennes se calculent à la main."""
    return Rules(**{"rule": rule, "years": 1, "capital": D(1000), "fee": D(10), **changes})


def weekly(*prices, before=0):
    """Une séance par semaine, de (ouverture, clôture), prolongée par la dernière clôture ; la période commence
    à la séance de rang `before`."""
    days = [date(2025, 1, 1) + timedelta(weeks=i - before) for i in range(before)] + [date(2025, 1, 1)]
    while days[-1] < date(2026, 1, 1):
        days.append(min(days[-1] + timedelta(weeks=1), date(2026, 1, 1)))
    last = prices[-1][1]
    prices = [*prices, *[(last, last)] * (len(days) - len(prices))]
    return [Session(day, D(str(opened)), D(str(closed))) for day, (opened, closed) in zip(days, prices, strict=True)]


def walk(seed, sessions=1700, daily=0.02):
    """Une marche au hasard, du lundi au vendredi."""
    rng, close, day, found = random.Random(seed), 100.0, date(2020, 1, 1), []
    while len(found) < sessions:
        day += timedelta(days=1)
        if day.weekday() < 5:
            opened = close * (1 + rng.gauss(0, daily / 2))
            close = opened * (1 + rng.gauss(0.0002, daily))
            found.append(Session(day, D(f"{opened:.7g}"), D(f"{close:.7g}")))
    return found


def orders(outcome):
    return [(o.day, o.quantity, o.price) for o in outcome.orders]


def refusal(*args):
    with pytest.raises(StrategyError) as error:
        run(*args)
    return error.value.code


def test_above_its_average_by_hand():
    # Moyenne de 2 séances. Clôtures : 10, 10 | 12, 12, 9, 9… La période commence à la troisième.
    sessions = weekly((10, 10), (10, 10), (11, 12), (11, 12), (20, 9), (16, 9), before=2)
    result = run(rules(Rule.ABOVE_AVERAGE, average=2), sessions, sessions[-1].day)
    days = result.days
    assert days[0] == date(2025, 1, 1) and days[-1] == date(2026, 1, 1)
    # Veille de la période : 10 n'est pas au-dessus de 10. Puis 12 > 11 : achat à l'ouverture suivante, à 11, avec
    # 1 000 - 10 de frais = 90 titres. Puis 12 = 12 : vente à l'ouverture suivante, à 20. Puis 9 < 10,5, et 9 = 9 : rien.
    assert orders(result.strategy) == [(days[1], D(90), D(11)), (days[2], D(-90), D(20))]
    assert result.strategy.values[:4] == [D(1000), D(1080), D(1790), D(1790)] and result.strategy.fees == 20
    assert result.strategy.pct == pytest.approx(79) and result.strategy.worst_fall == 0
    assert result.strategy.invested_pct == pytest.approx(100 / len(days))  # un seul soir, et entièrement
    # Garder : 990 / 11 = 90 titres dès le premier jour, et 90 × 9 à la fin.
    assert orders(result.holding) == [(days[0], D(90), D(11))]
    assert result.holding.values[-1] == 810 and result.holding.fees == 10
    assert result.holding.pct == pytest.approx(-19) == result.holding.yearly_pct
    assert result.holding.worst_fall == pytest.approx((810 / 1080 - 1) * 100)


def test_two_averages_crossing_by_hand():
    # Moyennes de 2 et 3 séances. Clôtures : 10, 10, 10 | 16, 16, 4, 4, 4…
    sessions = weekly((10, 10), (10, 10), (10, 10), (10, 16), (18, 16), (19, 4), (5, 4), before=3)
    result = run(rules(Rule.AVERAGES_CROSS, average=3, short=2), sessions, sessions[-1].day)
    # Après 16 : 13 > 12, achat à 18. Après 16, 16 : 16 > 14, on garde. Après 4 : 10 < 12, vente à 5. Ensuite, jamais.
    assert orders(result.strategy) == [(result.days[1], D(55), D(18)), (result.days[3], D(-55), D(5))]
    assert result.strategy.values[:4] == [D(1000), D(55 * 16), D(55 * 4), D(55 * 5 - 10)]
    assert result.strategy.pct == pytest.approx(-73.5)
    assert result.strategy.worst_fall == pytest.approx(-78)  # 220, depuis les 1 000 du départ


def test_buying_every_month_by_hand():
    sessions = weekly((10, 10))
    result = run(rules(Rule.MONTHLY, capital=D(1300), fee=D(5)), sessions, sessions[-1].day)
    firsts = [min(d for d in result.days if (d.year, d.month) == month) for month in
              [*((2025, m) for m in range(1, 13)), (2026, 1)]]
    # 13 mois, le premier et le dernier compris : 100 chacun, dont 5 de frais, donc 9,5 titres à 10.
    assert orders(result.strategy) == [(day, D("9.5"), D(10)) for day in firsts]
    assert result.strategy.values[0] == 1295 and result.strategy.values[-1] == 1300 - 65
    assert result.holding.values[-1] == 1295


def test_monthly_amounts_differ_by_a_cent_at_most_and_use_all_the_capital():
    sessions = walk(1)
    result = run(rules(Rule.MONTHLY, years=5, capital=D("10000.01"), fee=D(0)), sessions, sessions[-1].day)
    spent = [o.quantity * o.price for o in result.strategy.orders]
    assert len(spent) in (60, 61) and max(spent) - min(spent) < D("0.011")
    assert abs(sum(spent) - D("10000.01")) < D("1e-7") and sum(spent) <= D("10000.01")


def test_monthly_purchases_are_compared_from_the_day_each_is_due():
    """Un cours qui monte de 10 % par an : sur tout le capital, l'achat mensuel gagne moins, car l'argent attend ; par an, à
    partir du jour de chaque achat, les deux se valent."""
    first = date(2022, 1, 3)
    days = [first + timedelta(days=i) for i in range((date(2025, 1, 3) - first).days + 1)]
    sessions = [Session(d, price, price) for d in days for price in [D(f"{100 * 1.1 ** ((d - first).days / 365):.12g}")]]
    result = run(rules(Rule.MONTHLY, years=3, fee=D(0)), sessions, days[-1])
    assert result.holding.pct == pytest.approx(33.1, abs=0.1)
    assert 10 < result.strategy.pct < 20 and 45 < result.strategy.invested_pct < 60
    assert result.strategy.yearly_pct == pytest.approx(10, abs=1e-3) == result.holding.yearly_pct


def reference(chosen, sessions):
    """Le même essai, en virgule flottante et sans rien partager avec trades : (valeurs, nombre d'ordres, pire baisse)."""
    opens, closes = [float(s.open) for s in sessions], [float(s.close) for s in sessions]
    last = sessions[-1].day
    first = max(i for i, s in enumerate(sessions) if s.day <= last.replace(year=last.year - chosen.years))
    months = {(s.day.year, s.day.month) for s in sessions[first:]}
    cash, held, count, seen, values = float(chosen.capital), 0.0, 0, set(), []
    for i in range(first, len(sessions)):
        month = (sessions[i].day.year, sessions[i].day.month)
        if chosen.rule == "monthly":
            buy, sell, budget = month not in seen, False, float(chosen.capital) / len(months)
        else:
            known = closes[:i]
            level = known[-1] if chosen.rule == "above_average" else sum(known[-chosen.short:]) / chosen.short
            up = level > sum(known[-chosen.average:]) / chosen.average
            buy, sell, budget = up and not held, held and not up, cash
        seen.add(month)
        if buy:
            held += (budget - float(chosen.fee)) / opens[i]
            cash -= budget
        elif sell:
            cash += held * opens[i] - float(chosen.fee)
            held = 0.0
        count += bool(buy or sell)
        values.append(cash + held * closes[i])
    fall = min(v / max([float(chosen.capital), *values[:i + 1]]) - 1 for i, v in enumerate(values))
    return values, count, fall * 100


@pytest.mark.parametrize("seed", range(3))
@pytest.mark.parametrize("record", [{**ABOVE, "average": 200, "years": 5}, ABOVE, {**CROSS, "years": 5},
                                    {**CROSS, "average": 200, "years": 3}, {**MONTHLY, "years": 5}, MONTHLY])
def test_each_rule_gives_the_same_as_an_independent_calculation(record, seed):
    sessions, chosen = walk(seed), read_rules(record)
    result = run(chosen, sessions, sessions[-1].day).strategy
    values, count, fall = reference(chosen, sessions)
    # Chaque part mensuelle est arrondie au centime.
    assert [float(v) for v in result.values] == pytest.approx(values, abs=0.05 if chosen.rule == "monthly" else 1e-5)
    assert len(result.orders) == count > 3 and result.fees == 5 * count
    assert result.worst_fall == pytest.approx(fall, abs=1e-3)


@pytest.mark.parametrize("record", [ABOVE, CROSS, MONTHLY])
def test_the_future_changes_nothing_before_it(record):
    sessions, chosen = walk(4), read_rules(record)
    whole = run(chosen, sessions, sessions[-1].day)
    start = len(sessions) - len(whole.days)
    for cut in range(start, len(sessions), 23):
        # À partir de cette clôture, tout est différent. L'ordre de ce jour-là, à l'ouverture, ne doit pas changer.
        later = [Session(s.day, s.open if i == cut else s.open * 3, s.close * (5 if i % 2 else D("0.2")))
                 for i, s in enumerate(sessions[cut:], cut)]
        other = run(chosen, sessions[:cut] + later, sessions[-1].day)
        day = sessions[cut].day
        for a, b in ((whole.strategy, other.strategy), (whole.holding, other.holding)):
            assert a.values[:cut - start] == b.values[:cut - start]
            assert [o for o in a.orders if o.day <= day] == [o for o in b.orders if o.day <= day]


def test_an_order_is_filled_at_the_open_that_follows_the_signal():
    sessions, chosen = walk(5), read_rules(ABOVE)
    by_day = {s.day: i for i, s in enumerate(sessions)}
    found = run(chosen, sessions, sessions[-1].day).strategy.orders
    for order in found:
        i = by_day[order.day]
        known = [s.close for s in sessions[i - 20:i]]
        assert order.price == sessions[i].open and (known[-1] * 20 > sum(known)) is (order.quantity > 0)
    assert len(found) > 10


def test_an_order_that_the_money_does_not_cover_is_not_placed():
    # Achat à 11, puis le titre ne vaut presque plus rien : 90 × 0,1 = 9 ne paie pas les 10 de frais d'une vente.
    sessions = weekly((10, 10), (10, 10), (11, 12), (11, 12), ("0.1", "0.1"), before=2)
    result = run(rules(Rule.ABOVE_AVERAGE, average=2), sessions, sessions[-1].day)
    assert len(result.strategy.orders) == 1 and result.strategy.fees == 10 and result.strategy.values[-1] == 9
    assert result.limits == [*trades.LIMITS, "orders_not_placed"]
    # 100 en 13 achats, avec 50 de frais chacun : aucun n'est possible, et l'argent reste là.
    sessions = weekly((10, 10))
    result = run(rules(Rule.MONTHLY, capital=D(100), fee=D(50)), sessions, sessions[-1].day)
    assert result.strategy.orders == [] and result.strategy.values[-1] == 100 and result.strategy.pct == 0
    assert "orders_not_placed" in result.limits
    assert all(v >= 0 for v in result.holding.values)


def test_money_is_exact_and_never_overspent():
    sessions = walk(6)
    chosen = read_rules({**ABOVE, "years": 5, "capital": "999999999.9999", "fee": "0.0001"})
    result = run(chosen, sessions, sessions[-1].day)
    cash = chosen.capital
    for order in result.strategy.orders:
        cash -= order.quantity * order.price + chosen.fee
        assert cash >= 0
    held = sum(o.quantity for o in result.strategy.orders)
    assert result.strategy.values[-1] == cash + held * sessions[-1].close


def test_a_split_in_the_adjusted_series_changes_nothing():
    """Une division après la période divise tous les cours ajustés par le même nombre."""
    sessions = walk(7)
    divided = [Session(s.day, s.open / 4, s.close / 4) for s in sessions]
    for record in (ABOVE, CROSS, MONTHLY):
        a, b = (run(read_rules(record), s, s[-1].day) for s in (sessions, divided))
        assert [o.day for o in a.strategy.orders] == [o.day for o in b.strategy.orders]
        assert [float(v) for v in a.strategy.values] == pytest.approx([float(v) for v in b.strategy.values], abs=1e-6)


def test_too_little_history_gives_a_code():
    sessions, chosen = walk(8), read_rules(ABOVE)
    today = sessions[-1].day
    first = next(i for i, s in enumerate(sessions) if s.day == run(chosen, sessions, today).days[0])
    assert run(chosen, sessions[first - 20:], today).strategy  # juste assez
    assert refusal(chosen, sessions[first - 19:], today) == "too_little_history"
    assert refusal(read_rules(MONTHLY), sessions[first + 1:], today) == "too_little_history"  # la période n'est pas raccourcie
    assert run(read_rules(MONTHLY), sessions[first:], today).days[0] == sessions[first].day
    for few in ([], sessions[-1:]):
        assert refusal(chosen, few, today) == refusal(read_rules(MONTHLY), few, today) == "too_little_history"


def test_a_gap_or_a_missing_price_gives_a_code():
    sessions, chosen = walk(9), read_rules(ABOVE)
    today = sessions[-1].day
    assert refusal(chosen, sessions[:-100] + sessions[-88:], today) == "missing_prices"
    assert run(chosen, sessions[:-100] + sessions[-92:], today)  # 11 jours : une Bourse peut fermer aussi longtemps
    assert run(chosen, sessions[:300] + sessions[400:], today)  # avant la période et sa moyenne, peu importe
    assert refusal(chosen, sessions, today + timedelta(days=15)) == "missing_prices"  # le titre n'est plus coté
    assert refusal(chosen, [*sessions[:-9], sessions[-9]._replace(close=D("-37.63")), *sessions[-8:]], today) == "missing_prices"
    without = [s._replace(open=None) for s in sessions]
    assert refusal(chosen, without, today) == "missing_prices"
    # Une ouverture absente ne compte que si un ordre en dépend.
    whole = run(chosen, sessions, today)
    ordered = {o.day for o in whole.strategy.orders + whole.holding.orders}
    partial = [s if s.day in ordered else s._replace(open=None) for s in sessions]
    assert run(chosen, partial, today) == whole


def test_a_period_that_ends_on_february_29():
    sessions = [s for s in walk(10) if s.day <= date(2024, 2, 29)]
    assert run(read_rules(MONTHLY), sessions, date(2024, 3, 1)).days[0] == date(2023, 2, 28)


@pytest.mark.parametrize("record, code", [
    ({}, "invalid_strategy"),
    ({**ABOVE, "rule": "other"}, "invalid_strategy"),
    ({**ABOVE, "rule": ["above_average"]}, "invalid_strategy"),
    ({**ABOVE, "years": 10}, "invalid_strategy"),
    ({**ABOVE, "years": True}, "invalid_strategy"),
    ({**ABOVE, "years": "1"}, "invalid_strategy"),
    ({**ABOVE, "average": 10**9}, "invalid_strategy"),
    ({**ABOVE, "average": 20.0}, "invalid_strategy"),
    ({**ABOVE, "short": 20}, "invalid_strategy"),  # inutile à cette règle
    ({**ABOVE, "other": 1}, "invalid_strategy"),
    ({**CROSS, "short": 50}, "invalid_strategy"),
    ({**MONTHLY, "average": 20}, "invalid_strategy"),
    ({**ABOVE, "fee": "-1"}, "invalid_amount"),
    ({**ABOVE, "fee": "100.01"}, "invalid_amount"),
    ({**ABOVE, "fee": 5}, "invalid_amount"),
    ({**ABOVE, "fee": "NaN"}, "invalid_amount"),
    ({**ABOVE, "fee": "0.00001"}, "invalid_amount"),
    ({**ABOVE, "fee": "0e999999999"}, "invalid_amount"),
    ({**ABOVE, "capital": "1e999999999"}, "invalid_amount"),
    ({**ABOVE, "capital": "99"}, "invalid_amount"),
    ({**ABOVE, "capital": "1e10"}, "invalid_amount"),
    ({**ABOVE, "capital": "100", "fee": "100"}, "invalid_amount"),
])
def test_wrong_settings_are_refused(record, code):
    with pytest.raises(StrategyError) as error:
        read_rules(record)
    assert error.value.code == code


@pytest.mark.parametrize("fee", ["0", "-0", "0e30", "0.0000"])
def test_no_fee_is_written_as_zero(fee):
    assert float(text := format(read_rules({**ABOVE, "fee": fee}).fee * 13, "f")) == 0 and "-" not in text and len(text) < 8
