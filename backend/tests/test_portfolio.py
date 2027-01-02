"""Valeur et gains. Les montants attendus sont calculés à la main, avec des taux ronds."""

import random
from datetime import UTC, date, datetime
from decimal import Decimal as D

import pytest

import ledger
from ledger import Book, Kind, Movement, Role, Split, Transaction, cash, read_account, read_instrument
from portfolio import Price, value

D1, D2, D3 = date(2026, 1, 5), date(2026, 2, 2), date(2026, 3, 2)
EUROS = {  # euros pour une unité
    D1: {"EUR": D(1), "USD": D("0.80"), "GBP": D("1.20")},
    D2: {"EUR": D(1), "USD": D("0.90"), "GBP": D("1.25")},
    D3: {"EUR": D(1), "USD": D("1.00"), "GBP": D("1.10")},
}
PRICES = {
    ("apple", D1): ("200", "USD"), ("apple", D2): ("120", "USD"), ("apple", D3): ("130", "USD"),  # divisé par 2 le D2
    ("vodafone", D1): ("5", "GBP"), ("vodafone", D2): ("5.5", "GBP"), ("vodafone", D3): ("6", "GBP"),
    ("btc", D1): ("3000", "EUR"), ("btc", D2): ("3600", "EUR"), ("btc", D3): ("4000", "EUR"),
    ("eth", D1): ("150", "EUR"), ("eth", D2): ("180", "EUR"), ("eth", D3): ("170", "EUR"),
}
INSTRUMENTS = {id: read_instrument({"symbol": id.upper(), "type": "stock", "currency": currency}) for id, currency in (
    ("apple", "USD"), ("vodafone", "GBP"), ("btc", None), ("eth", None), ("obscure", "EUR"))}
ACCOUNTS = {id: read_account({"name": id, "type": "ordinary", "currency": "EUR"}) for id in ("a", "b")}


def price(asset, day):
    found = PRICES.get((asset, day))
    return Price(D(found[0]), found[1]) if found else None


def convert(amount, source, target, day):
    table = EUROS[day]
    return amount * table[source] / table[target] if source in table and target in table else None


def event(day, kind, *movements, about=None):
    """Un mouvement : (actif ou monnaie, quantité, rôle, compte)."""
    def movement(asset, quantity, role="main", account="a"):
        return Movement(account, cash(asset) if len(asset) == 3 and asset.isupper() else asset, D(quantity), Role(role))
    event.count += 1
    return Transaction(f"e{event.count:05}", Kind(kind), datetime(day.year, day.month, day.day, 12, tzinfo=UTC),
                       tuple(movement(*m) for m in movements), about, sequence=event.count)


event.count = 0


def split(day, asset, new, old, account="a"):
    event.count += 1
    return Split(f"e{event.count:05}", datetime(day.year, day.month, day.day, 12, tzinfo=UTC), account, asset, D(new), D(old),
                 event.count)


def valued(events, currency="EUR", day=D3, accounts=None, prices=price):
    return value(Book(ACCOUNTS, INSTRUMENTS, tuple(ledger.in_order(events))), prices, currency, day, accounts, convert)


def near(amount):
    return pytest.approx(D(amount), abs=D("1e-20"))


def balanced(v):
    """Rien n'est perdu ni compté deux fois : valeur − versements = gain + impôts."""
    return v.value.amount - v.paid_in.amount == near(v.gain.amount + v.tax.amount)


def example():
    return [
        event(D1, "deposit", ("EUR", "10000")),
        event(D1, "exchange", ("EUR", "-2000"), ("USD", "2450")),  # 2 450 $ valent 1 960 € : 40 € de perte
        event(D1, "buy", ("apple", "10"), ("USD", "-2000"), ("USD", "-5", "fee")),
        event(D1, "buy", ("vodafone", "100"), ("GBP", "-500")),  # à découvert en livres
        event(D1, "buy", ("btc", "1"), ("EUR", "-3000")),
        split(D2, "apple", "2", "1"),
        event(D2, "sell", ("apple", "-5"), ("USD", "600")),
        event(D2, "dividend", ("USD", "20"), ("USD", "-3", "tax"), about="apple"),
        event(D2, "swap", ("btc", "-0.5"), ("eth", "10")),
    ]


def test_three_currencies_a_dividend_a_split_a_partial_sale_and_a_swap():
    v = valued(example())
    found = {p.asset: (p.quantity, p.value, p.unrealised, p.price_effect, p.currency_effect) for p in v.positions}
    expected = {
        # 15 × 130 $ à 1,00 ; payé 1 500 $ à 0,80.
        "apple": ("15", "1950", "750", "360", "390"),
        "vodafone": ("100", "660", "60", "120", "-60"),
        "btc": ("0.5", "2000", "500", "500", "0"),
        "eth": ("10", "1700", "-100", "-100", "0"),
        # 445 $ à 0,80 et 617 $ à 0,90 : 911,30 €.
        "cash:USD": ("1062", "1062", "150.70", "0", "150.70"),
        "cash:GBP": ("-500", "-550", "50", "0", "50"),
        "cash:EUR": ("5000", "5000", "0", "0", "0"),
    }
    assert found == {asset: tuple(near(x) for x in row) for asset, row in expected.items()}
    assert v.value.amount == near("11822") and v.paid_in.amount == near("10000")
    assert v.unrealised.amount == near("1410.70")
    assert v.price_effect.amount == near("880") and v.currency_effect.amount == near("530.70")
    assert v.results["apple"].realised.amount == near("140")  # 600 $ à 0,90, moins un quart de 1 600 €
    assert v.results["btc"].realised.amount == near("300")  # 10 ETH à 180 €, moins la moitié de 3 000 €
    assert v.realised.amount == near("400")  # et 40 € perdus au change
    assert v.results["apple"].dividends.amount == v.dividends.amount == near("18")
    assert v.fees.amount == near("-4") and v.tax.amount == near("-2.70")
    assert v.gain.amount == near("1824.70")
    assert not v.gain.missing and not v.value.missing and balanced(v)
    apple = next(p for p in v.positions if p.asset == "apple")
    assert (apple.average_cost, apple.price, apple.currency) == (near("100"), D("130"), "USD")
    assert sum(p.weight for p in v.positions) == near("100")


def test_someone_who_counts_in_dollars_sees_no_gain_from_the_euro():
    """Le défaut de la démo, qui calcule en euros."""
    def flat(asset, day):
        return Price(D(100), "USD")
    events = [event(D1, "deposit", ("USD", "1000")), event(D1, "buy", ("apple", "10"), ("USD", "-1000"))]
    dollars = valued(events, "USD", prices=flat)
    assert dollars.value.amount == near("1000") and dollars.gain.amount == 0
    euros = valued(events, "EUR", prices=flat)
    assert euros.gain.amount == euros.currency_effect.amount == near("200") and euros.price_effect.amount == 0


def test_the_past_ignores_later_transactions():
    v = valued(example(), day=D1)
    assert {p.asset: p.quantity for p in v.positions}["apple"] == 10
    assert not v.results and balanced(v)


def test_a_security_without_a_price_stays_visible_and_the_total_says_so():
    events = [event(D1, "deposit", ("EUR", "100")), event(D1, "buy", ("obscure", "4"), ("EUR", "-60"))]
    v = valued(events)
    [_, obscure] = sorted(v.positions, key=lambda p: p.asset)
    assert (obscure.quantity, obscure.average_cost) == (4, 15)
    assert (obscure.price, obscure.value, obscure.weight, obscure.unrealised) == (None,) * 4
    assert v.value.amount == 40 and v.value.missing == v.gain.missing == {"obscure"}
    sold = valued([*events, event(D2, "sell", ("obscure", "-4"), ("EUR", "80"))])  # le gain, lui, est connu
    assert sold.gain.amount == 20 and not sold.gain.missing


def test_a_missing_rate_makes_the_amounts_unknown():
    v = valued([event(D1, "deposit", ("JPY", "1000")), event(D1, "deposit", ("EUR", "10"))])
    assert v.value.amount == 10 and v.value.missing == v.paid_in.missing == {"cash:JPY"}


def test_a_swap_without_any_price_leaves_the_cost_unknown():
    v = valued([event(D1, "deposit", ("EUR", "60")), event(D1, "buy", ("obscure", "4"), ("EUR", "-60")),
                event(date(2026, 1, 5), "swap", ("obscure", "-4"), ("eth", "1"))],
               prices=lambda asset, day: price(asset, day) if day == D3 else None)
    assert v.value.amount == 170 and not v.value.missing
    assert v.unrealised.missing == {"eth"} and v.realised.missing == {"obscure"} and v.gain.missing == {"eth", "obscure"}


def test_the_cost_is_the_same_on_every_account():
    """Décidé par Simon le 2027-01-02."""
    events = [event(D1, "deposit", ("EUR", "1000")), event(D1, "deposit", ("EUR", "1000", "main", "b")),
              event(D1, "buy", ("obscure", "1"), ("EUR", "-100")),
              event(D1, "buy", ("obscure", "3", "main", "b"), ("EUR", "-420", "main", "b"))]
    assert {p.account: p.average_cost for p in valued(events).positions if p.asset == "obscure"} == {"a": 130, "b": 130}
    [_, alone] = valued(events, accounts=["a"]).positions
    assert alone.average_cost == 130  # même si un seul compte est affiché
    events.append(event(D2, "sell", ("obscure", "-1"), ("EUR", "150")))
    assert valued(events).realised.amount == valued(events, accounts=["a"]).realised.amount == 20
    assert valued(events, accounts=["b"]).realised.amount == 0


def test_money_sold_is_a_gain_of_the_account_that_sold_it():
    events = [event(D1, "deposit", ("USD", "100")), event(D1, "deposit", ("USD", "100", "main", "b")),
              event(D2, "exchange", ("USD", "-50", "main", "b"), ("EUR", "45", "main", "b"))]
    assert [valued(events, accounts=shown).realised.amount for shown in (None, ["a"], ["b"])] == [near("5"), 0, near("5")]


def test_a_transfer_is_not_a_gain():
    events = [event(D1, "deposit", ("USD", "1000")), event(D1, "buy", ("apple", "4"), ("USD", "-800")),
              event(D2, "transfer", ("apple", "-1"), ("apple", "1", "main", "b")),
              event(D2, "transfer", ("USD", "-100"), ("USD", "100", "main", "b"))]
    v = valued(events)
    assert v.realised.amount == 0 and v.paid_in.amount == near("800") and balanced(v)
    assert {p.account: p.average_cost for p in v.positions if p.asset == "apple"} == {"a": 200, "b": 200}
    b = valued(events, accounts=["b"])
    assert b.paid_in.amount == near("240")  # 200 $ + 100 $ à 0,80
    assert b.value.amount == near("230") and balanced(b) and balanced(valued(events, accounts=["a"]))


def test_a_transfer_of_more_than_is_known_changes_no_cost():
    events = [event(D1, "deposit", ("EUR", "3000")), event(D1, "buy", ("btc", "0.9"), ("EUR", "-2700")),
              event(D2, "transfer", ("btc", "-1"), ("btc", "1", "main", "b"))]
    v = valued(events)
    assert v.realised.amount == 0 and balanced(v)
    assert {p.account: (p.quantity, p.average_cost) for p in v.positions if p.asset == "btc"} == {
        "a": (D("-0.1"), near("3000")), "b": (1, near("3000"))}


@pytest.mark.parametrize("received", ["101", "150"])
def test_money_transferred_after_an_overdraft_keeps_the_price_of_the_day(received):
    events = [event(D1, "withdrawal", ("USD", "-100")), event(D2, "deposit", ("USD", received)),
              event(D2, "transfer", ("USD", "-50"), ("USD", "50", "main", "b"))]
    assert valued(events, accounts=["b"]).paid_in.amount == near("45")
    assert balanced(valued(events))


def test_money_transferred_the_day_it_arrives_mixes_old_and_new():
    events = [event(D1, "deposit", ("USD", "100")), event(D2, "deposit", ("USD", "100")),
              event(D2, "transfer", ("USD", "-50"), ("USD", "50", "main", "b"))]
    assert valued(events, accounts=["b"]).paid_in.amount == near("42.5")  # 50 $ à 0,85


def test_money_that_moves_both_ways_is_a_gain_only_for_the_account_that_sold():
    events = [event(D1, "deposit", ("USD", "100", "main", "b")), event(D2, "deposit", ("USD", "50")),
              event(D2, "withdrawal", ("USD", "-100", "main", "b"))]
    assert [valued(events, accounts=shown).realised.amount for shown in (None, ["a"], ["b"])] == [near("5"), 0, near("5")]


@pytest.mark.parametrize("order", ["ab", "ba"])
def test_the_order_of_a_split_between_accounts_changes_nothing(order):
    events = [event(D1, "buy", ("eth", "20"), ("EUR", "-2000")),
              event(D1, "sell", ("eth", "-10", "main", "b"), ("EUR", "1000", "main", "b")),
              *(split(D2, "eth", "2", "1", account) for account in order)]
    v = valued(events)
    assert v.realised.amount == 0 and v.unrealised.amount == near("2400") and balanced(v)  # 20 × 170 € − 1 000 €
    assert [p.average_cost for p in v.positions if p.asset == "eth"] == [near("50")] * 2


def test_a_split_that_leaves_no_security_closes_its_cost():
    v = valued([event(D1, "buy", ("eth", "6"), ("EUR", "-600")),
                event(D1, "sell", ("eth", "-2", "main", "b"), ("EUR", "200", "main", "b")), split(D2, "eth", "1", "3")])
    assert v.realised.amount == near("-400") and balanced(v)


def test_a_transfer_from_an_empty_account():
    """Il manque l'achat : un compte doit ce que l'autre détient."""
    v = valued([event(D1, "transfer", ("btc", "-1"), ("btc", "1", "main", "b"))])
    assert [(p.quantity, p.average_cost, p.unrealised) for p in v.positions] == [(-1, None, 0), (1, None, 0)]
    assert v.value.amount == v.gain.amount == 0


def test_a_transfer_of_an_unknown_cost_realises_nothing():
    v = valued([event(D1, "deposit", ("obscure", "2")), event(D2, "transfer", ("obscure", "-2"), ("obscure", "2", "main", "b"))])
    assert not v.realised.missing and v.unrealised.missing == {"obscure"}


def test_an_exchange_with_one_unknown_rate_is_not_a_loss():
    for sides in ((("EUR", "-2000"), ("TWD", "70000")), (("TWD", "70000"), ("EUR", "-2000"))):
        v = valued([event(D1, "deposit", ("EUR", "10000")), event(D1, "exchange", *sides)])
        assert v.realised.amount == v.gain.amount == 0 and v.gain.missing == {"cash:TWD"}


@pytest.mark.parametrize("unknown", [None, Price(D("5"), "TWD")])
def test_a_swap_uses_what_is_given_when_what_is_received_has_no_value(unknown):
    v = valued([event(D1, "deposit", ("EUR", "3000")), event(D1, "buy", ("btc", "1"), ("EUR", "-3000")),
                event(D2, "swap", ("btc", "-1"), ("eth", "20"))],
               prices=lambda asset, day: unknown if (asset, day) == ("eth", D2) else price(asset, day))
    assert v.realised.amount == near("600")
    assert next(p for p in v.positions if p.asset == "eth").average_cost == near("180") and balanced(v)


def test_money_kept_from_one_day_to_another_gains_with_its_rate():
    events = [event(D1, "deposit", ("USD", "100")), event(D2, "exchange", ("USD", "-50"), ("EUR", "45"))]
    v = valued(events)
    assert v.realised.amount == near("5") and v.unrealised.amount == near("10") and balanced(v)
    moved = valued([events[0], event(D2, "transfer", ("USD", "-100"), ("USD", "100", "main", "b"))])
    assert moved.realised.amount == 0 and moved.unrealised.amount == near("20")


def test_a_security_deposited_counts_at_its_value_of_that_day():
    v = valued([event(D1, "deposit", ("vodafone", "10")), event(D2, "withdrawal", ("vodafone", "-5"))])
    assert v.paid_in.amount == near("25.625")  # 50 £ à 1,20, moins 27,50 £ à 1,25
    assert v.realised.amount == near("4.375") and balanced(v)


def test_debts_alone_have_no_weight():
    assert [p.weight for p in valued([event(D1, "withdrawal", ("EUR", "-5"))]).positions] == [None]


def test_a_short_sale_gains_when_the_price_falls():
    events = [event(D1, "sell", ("vodafone", "-10"), ("GBP", "50")), event(D2, "buy", ("vodafone", "15"), ("GBP", "-60"))]
    v = valued(events, "GBP")
    assert v.results["vodafone"].realised.amount == near("10")  # vendu 5 £, racheté 4 £
    held = next(p for p in v.positions if p.asset == "vodafone")
    assert (held.quantity, held.average_cost, held.unrealised) == (5, near("4"), near("10")) and balanced(v)


def test_money_changed_and_spent_the_same_day_is_not_a_sale_of_older_money():
    v = valued([event(D1, "deposit", ("USD", "100")), event(D2, "deposit", ("EUR", "90")),
                event(D2, "buy", ("apple", "1"), ("USD", "-100")), event(D2, "exchange", ("EUR", "-90"), ("USD", "100"))])
    assert v.realised.amount == 0 and balanced(v)
    dollars = next(p for p in v.positions if p.asset == "cash:USD")
    assert dollars.currency_effect == near("20")  # 100 $ gardés depuis le début : de 80 à 100 €


def test_a_fee_taken_from_what_was_just_bought():
    v = valued([event(D1, "deposit", ("EUR", "3000")), event(D1, "buy", ("btc", "1"), ("EUR", "-3000"), ("btc", "-0.01", "fee"))])
    assert v.fees.amount == near("-30") and v.realised.amount == near("0")
    assert next(p for p in v.positions if p.asset == "btc").average_cost == near("3000") and balanced(v)


def test_a_reward_and_a_fee_paid_in_crypto():
    v = valued([event(D1, "reward", ("eth", "2")),
                event(D2, "transfer", ("eth", "-1"), ("eth", "1", "main", "b"), ("eth", "-0.5", "fee"))])
    assert v.fees.amount == near("-90") and v.results["eth"].realised.amount == near("90")
    assert v.value.amount == v.unrealised.amount == v.gain.amount == near("255") and balanced(v)


def test_interest_and_an_expired_option():
    v = valued([event(D1, "deposit", ("EUR", "100")), event(D1, "buy", ("obscure", "1"), ("EUR", "-30")),
                event(D2, "sell", ("obscure", "-1"), ("EUR", "0")), event(D2, "interest", ("EUR", "2"))])
    assert (v.realised.amount, v.interest.amount, v.gain.amount, v.value.amount) == (-30, 2, -28, 72)


def test_a_closed_position_disappears_after_an_inexact_split():
    v = valued([event(D1, "deposit", ("EUR", "100")), event(D1, "buy", ("eth", "10"), ("EUR", "-100")), split(D2, "eth", "1", "3"),
                event(D2, "sell", ("eth", "-3.333333333333333333"), ("EUR", "130"))])
    assert [p.asset for p in v.positions] == ["cash:EUR"] and v.gain.amount == near("30")


@pytest.mark.parametrize("seed", range(40))
def test_nothing_is_lost_or_counted_twice(seed):
    """Des opérations au hasard, avec découverts et ventes à découvert. Les quantités sont aussi celles du journal."""
    r = random.Random(seed)

    def some():
        day, account, asset = r.choice([D1, D2, D3]), r.choice("ab"), r.choice(["apple", "vodafone", "btc", "eth"])
        money, n, amount = r.choice(["EUR", "USD", "GBP"]), str(r.randint(1, 9)), str(r.randint(1, 900))
        return r.choice([
            lambda: event(day, "deposit", (money, amount, "main", account)),
            lambda: event(day, "withdrawal", (asset, "-" + n, "main", account)),
            lambda: event(day, "buy", (asset, n, "main", account), (money, "-" + amount, "main", account), ("USD", "-1", "fee", account)),
            lambda: event(day, "sell", (asset, "-" + n, "main", account), (money, amount, "main", account), ("btc", "-0.1", "fee", account)),
            lambda: event(day, "exchange", ("EUR", "-" + n, "main", account), ("USD", n, "main", account)),
            lambda: event(day, "swap", ("btc", "-" + n, "main", account), ("eth", n, "main", account)),
            lambda: event(day, "transfer", (asset, "-" + n, "main", "a"), (asset, n, "main", "b")),
            lambda: event(day, "transfer", (money, "-" + n, "main", "b"), (money, n, "main", "a")),
            lambda: event(day, "dividend", (money, n, "main", account), (money, "-1", "tax", account), about=asset),
            lambda: event(day, "reward", (asset, n, "main", account)),
            lambda: split(day, asset, n, "3", account),
        ])()
    events = [some() for _ in range(40)]
    for currency in ("EUR", "USD", "GBP"):
        every, a, b = (valued(events, currency, accounts=accounts) for accounts in (None, ["a"], ["b"]))
        assert balanced(every)
        for v in (every, a, b):
            assert not v.gain.missing and v.unrealised.amount == near(v.price_effect.amount + v.currency_effect.amount)
        # Les deux comptes font le tout.
        for name in ("value", "unrealised", "realised", "dividends", "fees", "tax", "gain", "paid_in"):
            assert getattr(a, name).amount + getattr(b, name).amount == near(getattr(every, name).amount), name
        for v, shown in ((every, "ab"), (a, "a"), (b, "b")):
            assert {(p.account, p.asset): p.quantity for p in v.positions} == {
                key: q for key, q in ledger.holdings(events).items() if key.account in shown}
