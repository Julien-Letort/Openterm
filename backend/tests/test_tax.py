"""Impôts : points à vérifier et lignes des fichiers, sans base ni réseau. Aucune règle fiscale n'est vérifiée ici."""

import json
from datetime import date
from decimal import Decimal

import pytest
from conftest import BACKEND

import tax
from ledger import Book, in_order, read_account, read_event, read_instrument
from tax import TaxError, UsPerson

IB = {"name": "IBKR", "broker": "Interactive Brokers", "type": "ordinary", "country": "IE", "currency": "USD"}
ACCOUNTS = {
    "pea": {"name": "PEA", "type": "pea", "country": "FR", "currency": "EUR"}, "ib": IB,
    "isa": {"name": "ISA", "type": "isa", "country": "GB", "currency": "GBP"},
    "wallet": {"name": "Ledger", "type": "crypto", "currency": "USD"}}
INSTRUMENTS = {
    "apple": {"symbol": "AAPL", "isin": "US0378331005", "type": "stock", "currency": "USD"},
    "cspx": {"symbol": "CSPX", "isin": "IE00B5BMR087", "type": "etf", "currency": "USD"},
    "spy": {"symbol": "SPY", "isin": "US78462F1030", "type": "etf", "currency": "USD"},
    "btc": {"symbol": "BTC", "type": "crypto"}, "eth": {"symbol": "ETH", "type": "crypto"}}


def moves(*movements):
    return [{"account": a, "asset": asset, "quantity": q, "role": role[0] if role else "main"} for a, asset, q, *role in movements]


def book(*events, accounts=ACCOUNTS, instruments=INSTRUMENTS):
    """Une opération : (type, jour, mouvements, autres champs)."""
    read = [read_event(str(n), {"kind": kind, "when": f"{day}T15:30:00-05:00", **more[0], "sequence": n} if kind == "split" else
                       {"kind": kind, "when": f"{day}T15:30:00-05:00", "movements": moves(*movements), "sequence": n, **(more[0] if more else {})})
            for n, (kind, day, movements, *more) in enumerate(events)]
    return Book({id: read_account(a) for id, a in accounts.items()}, {id: read_instrument(i) for id, i in instruments.items()},
                tuple(in_order(read)))


def rate(source, target, day):
    """1 € = 1,25 $ = 0,80 £ ; rien avant 2026, ni pour les autres monnaies."""
    per_euro = {"EUR": Decimal(1), "USD": Decimal("1.25"), "GBP": Decimal("0.8")}
    if source == target:
        return Decimal(1)
    return per_euro[target] / per_euro[source] if day.year >= 2026 and source in per_euro else None


def rows(the_book, file, *columns):
    found = tax.lines(the_book, file, rate)
    assert all(tuple(row) == tax.COLUMNS[file] for row in found)
    assert all(cell is None or isinstance(cell, str) for row in found for cell in row.values())
    return [{k: v for k, v in row.items() if v is not None} if not columns else tuple(row[c] for c in columns) for row in found]


def buy(asset, day="2026-01-05", account="ib"):
    return "buy", day, [(account, asset, "10"), (account, "cash:USD", "-1000")]


# ------------------------------------------------------------------ points

def shown(the_book, lived, us="no"):
    return {p.id.value: (",".join(p.countries), ",".join(p.accounts or [f.symbol for f in p.funds]))
            for p in tax.points(the_book, lived, us and UsPerson(us))}


def test_someone_who_moved_from_france_to_the_us():
    everything = book(buy("cspx"), buy("spy"), buy("apple"))
    assert shown(everything, ["FR", "US"]) == {
        "foreign_accounts": ("FR,US", "pea,ib,isa,wallet"), "foreign_fund": ("US", "CSPX"),
        "pea": ("US", "pea"), "isa": ("FR,US", "isa")}
    # L'année d'avant, toute en France.
    assert shown(everything, ["FR"]) == {"foreign_accounts": ("FR", "ib,isa,wallet"), "isa": ("FR", "isa")}


def test_us_points_appear_until_the_person_says_no():
    everything = book(buy("cspx"))
    moved = shown(everything, ["FR", "US"])
    assert shown(everything, ["FR"], "yes") == shown(everything, ["FR"], "unknown") == shown(everything, ["FR"], None) == moved
    assert shown(everything, ["GB"]) == {"pea": ("GB", "pea")}
    assert shown(everything, []) == {} and "foreign_fund" in shown(everything, [], None)


def test_no_point_without_something_to_check():
    home = {"pea": ACCOUNTS["pea"]}
    assert shown(book(accounts=home), ["FR"]) == {} and shown(book(accounts={}), ["FR", "US", "GB"]) == {}


def test_which_funds_may_be_treated_differently_in_the_us():
    kinds = {"cspx": {}, "none": {"isin": None}, "fund": {"type": "fund", "isin": "FR0000120271"}, "stock": {"type": "stock"}, "unused": {}}
    instruments = {id: {**INSTRUMENTS["cspx"], "symbol": id.upper(), **changes} for id, changes in kinds.items()} | {"spy": INSTRUMENTS["spy"]}
    held = book(*(buy(id) for id in instruments if id != "unused"), instruments=instruments)
    [point] = [p for p in tax.points(held, ["US"], UsPerson.NO) if p.id == "foreign_fund"]
    assert [tuple(f) for f in point.funds] == [("cspx", "CSPX", "IE"), ("none", "NONE", None), ("fund", "FUND", "FR")]


# ------------------------------------------------------------------ fichiers

def test_a_sale_in_parts_with_its_fee_and_rates():
    the_book = book(buy("apple"), ("sell", "2026-07-01", [("ib", "apple", "-3"), ("ib", "cash:USD", "400"), ("ib", "cash:USD", "-1", "fee")],
                                   {"settles": "2026-07-02"}),
                    ("sell", "2026-07-01", [("ib", "apple", "-7"), ("ib", "cash:USD", "1000"), ("ib", "cash:USD", "-2", "tax")]))
    first, second = rows(the_book, "sales")
    assert first == {
        "transaction": "1", "day": "2026-07-01", "settles": "2026-07-02", "kind": "sell", "account": "IBKR", "security": "AAPL",
        "security_isin": "US0378331005", "quantity": "3", "price": "133.3333333", "amount": "400", "currency": "USD",
        "eur_rate": "0.8", "usd_rate": "1", "gbp_rate": "0.64", "rate_source": "ecb",
        "amount_eur": "320.00", "amount_usd": "400.00", "amount_gbp": "256.00",
        "fee": "1", "fee_currency": "USD", "fee_eur": "0.80", "fee_usd": "1.00", "fee_gbp": "0.64"}
    assert (second["quantity"], second["amount"], second["tax"], second["tax_gbp"]) == ("7", "1000", "2", "1.28")
    assert rows(the_book, "transactions", "kind", "given", "given_quantity", "received", "received_quantity")[1] == (
        "sell", "AAPL", "3", "USD", "400")


def test_a_missing_rate_is_said_and_never_guessed():
    the_book = book(buy("apple", "2025-12-31"), ("sell", "2026-07-01", [("ib", "apple", "-1"), ("ib", "cash:AED", "500")]),
                    ("fee", "2026-07-01", [("ib", "cash:USD", "-1", "fee")]))
    assert rows(the_book, "transactions", "currency", "eur_rate", "usd_rate", "amount_eur", "amount_usd", "rate_source") == [
        ("USD", None, "1", None, "1000.00", "missing"), ("AED", None, None, None, None, "missing"), (None, None, None, None, None, "ecb")]
    assert tax.to_check(the_book, rate) == [{"transaction": "0", "reason": "missing", "asset": "apple"},
                                            {"transaction": "1", "reason": "missing", "asset": "apple"}]


def test_the_rate_is_the_one_of_the_day_where_it_happened():
    days = []
    the_book = book(("deposit", "2026-07-01", [("ib", "cash:USD", "1")], {"when": "2026-07-01T23:30:00-05:00"}))
    tax.lines(the_book, "transactions", lambda source, target, day: days.append(day))
    assert set(days) == {date(2026, 7, 1)}


def test_income_before_tax_and_what_was_withheld():
    the_book = book(
        ("dividend", "2026-03-02", [("ib", "cash:USD", "100"), ("ib", "cash:USD", "-15", "tax")], {"about": "apple"}),
        ("dividend", "2026-03-03", [("ib", "cash:USD", "-10")], {"about": "apple"}),  # correction
        ("tax", "2026-03-04", [("ib", "cash:USD", "-15", "tax")], {"about": "apple"}),  # prélevé à part
        ("tax", "2026-03-05", [("ib", "cash:USD", "5", "tax")]),  # remboursé
        ("interest", "2026-03-06", [("ib", "cash:EUR", "2")]),
        ("reward", "2026-03-07", [("wallet", "eth", "0.01")]))
    assert rows(the_book, "income", "kind", "security", "quantity", "amount", "amount_eur", "tax", "tax_eur", "rate_source") == [
        ("dividend", "AAPL", None, "100", "80.00", "15", "12.00", "ecb"), ("dividend", "AAPL", None, "-10", "-8.00", None, None, "ecb"),
        ("tax", "AAPL", None, None, None, "15", "12.00", "ecb"), ("tax", None, None, None, None, "-5", "-4.00", "ecb"),
        ("interest", None, None, "2", "2.00", None, None, "ecb"), ("reward", "ETH", "0.01", None, None, None, None, "no_value")]


def test_swaps_transfers_exchanges_and_splits_are_kept():
    the_book = book(
        ("swap", "2026-04-01", [("wallet", "btc", "-0.1"), ("wallet", "eth", "2"), ("wallet", "eth", "-0.01", "fee")]),
        ("transfer", "2026-04-02", [("wallet", "eth", "-1"), ("ib", "eth", "1")]),
        ("transfer", "2026-04-03", [("ib", "cash:USD", "-50"), ("wallet", "cash:USD", "50")]),
        ("exchange", "2026-04-04", [("ib", "cash:EUR", "-100"), ("ib", "cash:USD", "124")]),
        ("split", "2026-04-05", None, {"account": "ib", "asset": "apple", "new": "4", "old": "1"}))
    assert rows(the_book, "transactions", "kind", "account", "to_account", "given", "given_quantity", "received", "received_quantity",
                "amount_usd", "rate_source") == [
        ("swap", "Ledger", None, "BTC", "0.1", "ETH", "2", None, "no_value"),
        ("transfer", "Ledger", "IBKR", "ETH", "1", "ETH", "1", None, None),
        ("transfer", "IBKR", "Ledger", "USD", "50", "USD", "50", "50.00", "ecb"),
        ("exchange", "IBKR", None, "EUR", "100", "USD", "124", "125.00", "ecb"),
        ("split", "IBKR", None, None, None, None, None, None, None)]
    assert rows(the_book, "transactions", "security", "split_new", "split_old", "fee", "fee_currency")[::4] == [
        (None, None, None, "0.01", "ETH"), ("AAPL", "4", "1", None, None)]
    # Un échange cède un titre : il est aussi parmi les ventes, sans montant inventé.
    assert rows(the_book, "sales", "kind", "security", "quantity", "received", "received_quantity", "amount", "rate_source") == [
        ("swap", "BTC", "0.1", "ETH", "2", None, "no_value")]
    assert tax.to_check(the_book, rate) == [{"transaction": "0", "reason": "no_value", "asset": "btc"}]


def test_fees_in_several_currencies_or_accounts_each_have_a_line():
    the_book = book(("sell", "2026-05-01", [
        ("ib", "apple", "-1"), ("ib", "cash:USD", "200"), ("ib", "cash:USD", "-1", "fee"), ("ib", "cash:USD", "-0.5", "fee"),
        ("ib", "cash:EUR", "-2", "fee"), ("wallet", "cash:USD", "-3", "fee"), ("wallet", "cash:GBP", "-4", "tax")]),
        ("fee", "2026-05-02", [("ib", "cash:USD", "-6", "fee"), ("pea", "cash:EUR", "-7", "fee")]))
    sale = [("0", "IBKR", "200", "1.5", "USD", None), ("0", "IBKR", None, "2", "EUR", None), ("0", "Ledger", None, "3", "USD", None),
            ("0", "Ledger", None, None, None, "4")]
    columns = "transaction", "account", "amount", "fee", "fee_currency", "tax"
    assert rows(the_book, "sales", *columns) == sale
    assert rows(the_book, "transactions", *columns) == [*sale, ("1", "IBKR", None, "6", "USD", None), ("1", "PEA", None, "7", "EUR", None)]


def test_an_option_that_expires_and_exact_amounts():
    long = "12345678901234567890.123456789012345678901234567891"
    the_book = book(("sell", "2026-05-01", [("ib", "apple", "-1"), ("ib", "cash:USD", "0")]), ("deposit", "2026-05-01", [("ib", "cash:USD", long)]),
                    ("withdrawal", "2026-05-01", [("ib", "cash:USD", f"-{long}"), ("ib", "cash:USD", "-1e-7", "fee")]))
    assert rows(the_book, "sales", "price", "amount", "amount_eur") == [("0", "0", "0.00")]
    sold, *others = rows(the_book, "transactions", "given_quantity", "received_quantity", "amount", "amount_eur", "fee")
    assert sold == ("1", "0", "0", "0.00", None)
    assert others == [(None, long, long, "9876543120987654312.10", None), (long, None, long, "9876543120987654312.10", "0.0000001")]


def test_two_accounts_with_the_same_name_can_be_told_apart():
    accounts = {"a": IB, "b": {**IB, "country": None}, "c": {**IB, "name": "Autre"}}
    assert rows(book(accounts=accounts), "accounts", "account", "broker", "type", "country", "currency") == [
        ("IBKR (a)", "Interactive Brokers", "ordinary", "IE", "USD"), ("IBKR (b)", "Interactive Brokers", "ordinary", None, "USD"),
        ("Autre", "Interactive Brokers", "ordinary", "IE", "USD")]


def test_the_example_of_the_demo_loses_nothing():
    data = json.loads((BACKEND.parent / "frontend" / "src" / "demo" / "ledger.json").read_text(encoding="utf-8"))
    bare = {name: {item["id"]: {k: v for k, v in item.items() if k != "id"} for item in data[name]} for name in data}
    the_book = Book({id: read_account(r) for id, r in bare["accounts"].items()}, {id: read_instrument(r) for id, r in bare["instruments"].items()},
                    tuple(in_order(read_event(id, r) for id, r in bare["events"].items())))
    assert {row[0] for row in rows(the_book, "transactions", "transaction")} == set(bare["events"])
    sold = sum(e["kind"] == "sell" for e in data["events"])
    assert len(rows(the_book, "sales")) == sold > 0 and len(rows(the_book, "accounts")) == 4


# ------------------------------------------------------------------ saisie

@pytest.mark.parametrize("stays, expected", [
    ([("FR", "2026-01-01")], None), ([("FR", "2026-01-01"), ("US", "2026-07-01"), ("GB", "2026-12-31")], None), ([], None),
    ([("FR", "2026-01-02")], "invalid_date"), ([("FR", "2025-01-01")], "invalid_date"), ([("FR", "20260101")], "invalid_date"),
    ([("FR", "2026-01-01"), ("US", "2026-01-01")], "invalid_date"), ([("FR", "2026-01-01"), ("US", "2027-01-01")], "invalid_date"),
    ([("FR", "2026-01-01"), ("US", "2026-02-30")], "invalid_date"), ([("FR", "2026-01-01"), ("US", "2026-07-01"), ("FR", "2026-06-01")], "invalid_date"),
    ([("ES", "2026-01-01")], "invalid_tax"), ([("FR", None)], "invalid_tax"), ([("FR", "2026-01-01")] * 21, "invalid_tax")])
def test_stays(stays, expected):
    record = {"stays": [{"country": country, "from": start} for country, start in stays]}
    if expected:
        with pytest.raises(TaxError, match=expected):
            tax.read_stays(2026, record)
    else:
        assert [stay.written() for stay in tax.read_stays(2026, record)] == record["stays"]


def test_refused_entries():
    for year in ("1899", "2200", "26", "", "２０２６", "2026 "):
        with pytest.raises(TaxError, match="invalid_date"):
            tax.read_year(year)
    for read, records in (
            (tax.read_us_person, [None, {}, {"us_person": None}, {"us_person": "maybe"}, {"us_person": "yes", "x": 1}]),
            (tax.read_change, [[], {"done": "yes"}, {"done": 1}, {"ticked": ["ib"]}, {"ticked": {"ib": 1}}, {"note": "x" * 501},
                               {"note": "\ud800"}, {"other": 1}]),
            (lambda r: tax.read_stays(2026, r), [None, {}, {"stays": {}}, {"stays": [{"country": "FR", "start": "2026-01-01"}]}]),
            (tax.read_point_id, ["", "FOREIGN_FUND", "other"])):
        for record in records:
            with pytest.raises(TaxError, match="invalid_tax"):
                read(record)
