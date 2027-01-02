"""Journal des opérations : chaque résultat attendu est calculé à la main."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal as D
from itertools import permutations

import pytest

from ledger import Kind, LedgerError, Movement, Role, Split, Transaction, amount, cash, currency_of, holdings

USD, EUR = cash("USD"), cash("EUR")
BROKER, WALLET = "courtier", "portefeuille crypto"


def day(n, hour=12):
    return datetime(2026, 1, n, hour, tzinfo=UTC)


def tx(kind, when, *moves, account=BROKER, **rest):
    """moves : (actif, quantité) ou (actif, quantité, rôle)."""
    movements = tuple(Movement(account, asset, D(quantity), *role) for asset, quantity, *role in moves)
    return Transaction(rest.pop("id", f"{kind}-{when}"), kind, when, movements, **rest)


def held(events, at=None, account=BROKER):
    return {key.asset: quantity for key, quantity in holdings(events, at).items() if key.account == account}


def test_a_year_of_transactions():
    events = [
        tx(Kind.DEPOSIT, day(1), (EUR, "10000")),
        tx(Kind.EXCHANGE, day(2), (EUR, "-5000"), (USD, "5500"), (USD, "-2", Role.FEE)),
        tx(Kind.BUY, day(3), ("AAPL", "10"), (USD, "-1500"), (USD, "-1", Role.FEE)),
        tx(Kind.DIVIDEND, day(4), (USD, "2.40"), (USD, "-0.36", Role.TAX), about="AAPL"),
        Split("division", day(5), BROKER, "AAPL", D(4), D(1)),
        tx(Kind.SELL, day(6), ("AAPL", "-15"), (USD, "675"), (USD, "-1", Role.FEE)),
        tx(Kind.INTEREST, day(7), (EUR, "3.21")),
        tx(Kind.FEE, day(8), (EUR, "-5", Role.FEE)),
        tx(Kind.WITHDRAWAL, day(9), (EUR, "-100")),
    ]
    # 10 × 4 − 15 = 25. 5500 − 2 − 1500 − 1 + 2,40 − 0,36 + 675 − 1 = 4673,04. 10000 − 5000 + 3,21 − 5 − 100 = 4898,21.
    assert held(events) == {"AAPL": D(25), USD: D("4673.04"), EUR: D("4898.21")}
    assert held(events, day(4)) == {"AAPL": D(10), USD: D("3999.04"), EUR: D(5000)}  # avant la division, jour compris
    assert held(events, day(4, hour=11))[USD] == D(3997)  # avant le dividende du même jour
    assert held(events, day(1, hour=0)) == {}


def test_a_crypto_swap_and_a_transfer_to_ones_own_wallet():
    events = [
        tx(Kind.BUY, day(1), ("BTC", "0.5"), (EUR, "-30000")),
        tx(Kind.SWAP, day(2), ("BTC", "-0.1"), ("ETH", "2.123456789012345678"), ("ETH", "-0.000000000000000001", Role.FEE)),
        tx(Kind.REWARD, day(3), ("ETH", "0.01")),
        Transaction("t", Kind.TRANSFER, day(4), (
            Movement(BROKER, "BTC", D("-0.4")), Movement(WALLET, "BTC", D("0.4")),
            Movement(WALLET, "BTC", D("-0.0001"), Role.FEE))),
    ]
    assert held(events) == {EUR: D(-30000), "ETH": D("2.133456789012345677")}  # BTC soldé : absent
    assert held(events, account=WALLET) == {"BTC": D("0.3999")}


def test_quantities_stay_exact():
    # 0,1 + 0,2 en float donne 0,30000000000000004 ; Decimal arrondit à 28 chiffres si on ne fait rien.
    assert held([tx(Kind.DEPOSIT, day(1), (EUR, "0.1")), tx(Kind.DEPOSIT, day(2), (EUR, "0.2"))]) == {EUR: D("0.3")}
    big, small = "99999999999999999999", "0.000000000000000000000000000001"
    total = held([tx(Kind.REWARD, day(1), ("SHIB", big)), tx(Kind.REWARD, day(2), ("SHIB", small))])["SHIB"]
    assert str(total) == "99999999999999999999.000000000000000000000000000001"


def test_a_reverse_split_with_the_fraction_paid_in_cash():
    events = [
        tx(Kind.BUY, day(1), ("X", "10"), (USD, "-10")),
        Split("regroupement", day(2), BROKER, "X", D(1), D(3)),
    ]
    third = D("0.333333333333333333")
    assert held(events)["X"] == 3 + third
    events.append(tx(Kind.SELL, day(2), ("X", str(-third)), (USD, "1"), sequence=1))
    assert held(events) == {"X": D(3), USD: D(-9)}


@pytest.mark.parametrize("quantity, new, old, expected", [
    ("2", 1, 3, "0.666666666666666667"),
    ("1", 1, 7, "0.142857142857142857"),
    ("7", 1, 8, "0.875"),
    ("99999999999999999999", 3, 2, "149999999999999999998.5"),
    ("0.000000000000000000000000000001", 1, 1, "0.000000000000000000000000000001"),
])
def test_splits_are_exact_or_rounded_to_18_decimals(quantity, new, old, expected):
    events = [tx(Kind.REWARD, day(1), ("X", quantity)), Split("s", day(2), BROKER, "X", D(new), D(old))]
    assert held(events)["X"] == D(expected)


def test_a_split_only_changes_what_was_held_then_on_that_account():
    split = Split("s", day(5), BROKER, "X", D(3), D(2))
    before, after = tx(Kind.REWARD, day(1), ("X", "10")), tx(Kind.REWARD, day(6), ("X", "10"))
    elsewhere = tx(Kind.REWARD, day(1), ("X", "10"), account=WALLET, id="ailleurs")
    assert held([split, after]) == {"X": D(10)}
    events = [split, after, before, elsewhere]  # l'achat ancien, ajouté après coup, est divisé aussi
    assert held(events) == {"X": D(25)} and held(events, account=WALLET) == {"X": D(10)}


def test_the_result_does_not_depend_on_the_reading_order():
    events = [
        tx(Kind.REWARD, day(1), ("X", "4"), id="b"),
        Split("a", day(1), BROKER, "X", D(2), D(1), sequence=1),
        tx(Kind.REWARD, day(1), ("X", "1"), id="c", sequence=2),
    ]
    assert {held(order)["X"] for order in permutations(events)} == {D(9)}


def test_time_zones_decide_the_order():
    new_york = datetime(2026, 1, 1, 20, tzinfo=timezone(timedelta(hours=-5)))  # le 2 janvier à 1 h UTC
    late = tx(Kind.DEPOSIT, new_york, (USD, "1"))
    assert held([late], datetime(2026, 1, 2, 0, tzinfo=UTC)) == {}
    assert held([late], datetime(2026, 1, 2, 1, tzinfo=UTC)) == {USD: D(1)}


def test_short_sales_and_overdrafts_are_negative():
    assert held([tx(Kind.SELL, day(1), ("X", "-5"), (USD, "50"))]) == {"X": D(-5), USD: D(50)}


def test_an_option_expires_worthless():
    events = [tx(Kind.BUY, day(1), ("CALL", "1"), (USD, "-120")), tx(Kind.SELL, day(2), ("CALL", "-1"), (USD, "0"))]
    assert held(events) == {USD: D(-120)}


@pytest.mark.parametrize("kind, moves", [
    (Kind.BUY, [("X", "-1"), (USD, "-1")]),
    (Kind.BUY, [("X", "1"), (USD, "1")]),
    (Kind.BUY, [("X", "1")]),
    (Kind.BUY, [("X", "0"), (USD, "-1")]),
    (Kind.BUY, [("X", "1"), ("Y", "-1")]),
    (Kind.BUY, [("X", "1"), (USD, "-1"), (EUR, "-1")]),
    (Kind.SELL, [("X", "1"), (USD, "1")]),
    (Kind.EXCHANGE, [(USD, "1"), ("X", "-1")]),
    (Kind.EXCHANGE, [(USD, "1"), (USD, "-1")]),
    (Kind.EXCHANGE, [(USD, "1"), (EUR, "1")]),
    (Kind.SWAP, [("X", "1"), (USD, "-1")]),
    (Kind.TRANSFER, [("X", "1"), ("X", "-1")]),  # même compte
    (Kind.DEPOSIT, [(USD, "-1")]),
    (Kind.WITHDRAWAL, [(USD, "1")]),
    (Kind.REWARD, [(USD, "1")]),
    (Kind.DIVIDEND, [(USD, "1")]),  # de quel titre ?
    (Kind.FEE, [(USD, "-1")]),
    (Kind.FEE, []),
    (Kind.TAX, [(USD, "-1", Role.FEE)]),
    (Kind.BUY, [("X", "1"), (USD, "-1"), (USD, "0", Role.FEE)]),
])
def test_inconsistent_transactions_are_refused(kind, moves):
    with pytest.raises(LedgerError) as error:
        tx(kind, day(1), *moves)
    assert error.value.code == f"invalid_{kind}"


def test_a_transfer_loses_nothing_on_the_way():
    moves = Movement(BROKER, "X", D(-2)), Movement(WALLET, "X", D(1))
    with pytest.raises(LedgerError, match="invalid_transfer"):
        Transaction("t", Kind.TRANSFER, day(1), moves)


@pytest.mark.parametrize("text", ["", "abc", "1,5", "NaN", "Infinity", "1e20", "0." + "0" * 30 + "1",
                                  # Courts à écrire, mais trop grands pour un calcul, ou trop longs une fois écrits en entier.
                                  "1e999999999", "-1e999999999", "1e-999999999", "0e999999999"])
def test_unreadable_amounts_are_refused(text):
    with pytest.raises(LedgerError, match="invalid_amount"):
        amount(text)


def test_floats_are_refused():
    assert amount("-0.10") == D("-0.1")
    with pytest.raises(TypeError):
        amount(0.1)
    with pytest.raises(TypeError):
        Movement(BROKER, "X", 0.1)


def test_a_date_without_a_time_zone_is_refused():
    naive = datetime(2026, 1, 1)
    good = tx(Kind.DEPOSIT, day(1), (USD, "1"))
    for attempt in (lambda: replace(good, when=naive), lambda: holdings([good], naive),
                    lambda: Split("s", naive, BROKER, "X", D(2), D(1))):
        with pytest.raises(LedgerError, match="no_time_zone"):
            attempt()


@pytest.mark.parametrize("new, old, asset", [(0, 1, "X"), (2, 0, "X"), (-2, 1, "X"), (2, 1, USD)])
def test_impossible_splits_are_refused(new, old, asset):
    with pytest.raises(LedgerError, match="invalid_split"):
        Split("s", day(1), BROKER, asset, D(new), D(old))


def test_currencies():
    assert currency_of(EUR) == "EUR" and currency_of("AAPL") is None
    with pytest.raises(LedgerError, match="invalid_currency"):
        cash("euro")
