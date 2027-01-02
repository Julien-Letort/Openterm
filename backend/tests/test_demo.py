"""Le journal d'exemple de la démo a la forme du vrai : ses écrans pourront recevoir l'un ou l'autre."""

import json
from datetime import date
from decimal import Decimal

from conftest import BACKEND

import ledger

FILE = BACKEND.parent / "frontend" / "src" / "demo" / "ledger.json"


def test_the_real_ledger_accepts_the_example():
    data = json.loads(FILE.read_text(encoding="utf-8"))
    without_id = lambda item: {k: v for k, v in item.items() if k != "id"}  # noqa: E731
    book = ledger.Book({a["id"]: ledger.read_account(without_id(a)) for a in data["accounts"]},
                       {i["id"]: ledger.read_instrument(without_id(i)) for i in data["instruments"]},
                       tuple(ledger.in_order(ledger.read_event(e["id"], without_id(e)) for e in data["events"])))
    assert book.written() == {**data, "prices": []}  # déjà dans l'ordre, et rien n'est perdu
    assert {(h.account, h.asset): q for h, q in ledger.holdings(book.events).items()} == {
        ("kraken", "btc"): Decimal("0.12"), ("isa", "vusa"): 110, ("ibkr", "aapl"): 40, ("ibkr", "nvda"): 60,
        ("ibkr", "cash:USD"): 3180, ("pea", "mc"): 12, ("pea", "asml"): 8, ("pea", "tte"): 90, ("pea", "alneo"): 250,
        ("pea", "cash:EUR"): 4210}
    # Jamais plus dépensé que versé, à aucun moment.
    for event in book.events:
        assert min(ledger.holdings(book.events, event.when).values()) >= 0, event.id


def test_the_real_ledger_accepts_what_the_demo_lets_people_enter():
    """La démo compte en euros et en nombres : sa valeur, son taux et son prix saisis, dans la forme du vrai journal."""
    text = lambda number: format(Decimal(repr(number)), "f")  # noqa: E731

    def converted(event):
        record = {k: v for k, v in event.items() if k not in ("value", "rate")}
        if "value" in event:
            record["value"] = {"amount": text(event["value"]), "currency": "EUR"}
        if "rate" in event:
            [currency] = {m["asset"].removeprefix("cash:") for m in event["movements"]} - {"cash:EUR"}
            record["rate"] = {"source": currency, "target": "EUR", "rate": text(event["rate"])}
        return record

    # transaction.test.ts : un échange saisi ; data.ts : le dividende importé dont le taux manque, réglé à 0,92.
    swap = {"kind": "swap", "when": "2026-12-14T20:00:00Z", "about": None, "value": 1854.03, "movements": [
        {"account": "kraken", "asset": "btc", "quantity": "-0.02", "role": "main"},
        {"account": "kraken", "asset": "eth", "quantity": "0.559", "role": "main"}]}
    dividend = {"kind": "dividend", "when": "2026-12-14T00:00:00Z", "about": "msft", "settles": None, "sequence": 0, "rate": 0.92, "movements": [
        {"account": "ibkr", "asset": "cash:USD", "quantity": "4.55", "role": "main"},
        {"account": "ibkr", "asset": "cash:USD", "quantity": "-0.68", "role": "tax"}]}
    swap, dividend = (ledger.read_event("x", converted(event)) for event in (swap, dividend))
    assert swap.value == ledger.Money(Decimal("1854.03"), "EUR")
    assert dividend.rate == ledger.ExchangeRate("USD", "EUR", Decimal("0.92"))
    entered = {"price": 4.2, "day": "2026-12-14"}
    price = ledger.read_price(entered["day"], {"price": text(entered["price"]), "currency": "EUR"})  # Alnéo est en euros
    assert price == ledger.EnteredPrice(date(2026, 12, 14), Decimal("4.2"), "EUR")
