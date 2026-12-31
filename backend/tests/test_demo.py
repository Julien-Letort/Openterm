"""Le journal d'exemple de la démo a la forme du vrai : ses écrans pourront recevoir l'un ou l'autre."""

import json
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
    assert book.written() == data  # déjà dans l'ordre, et rien n'est perdu
    assert {(h.account, h.asset): q for h, q in ledger.holdings(book.events).items()} == {
        ("kraken", "btc"): Decimal("0.12"), ("isa", "vusa"): 110, ("ibkr", "aapl"): 40, ("ibkr", "nvda"): 60,
        ("ibkr", "cash:USD"): 3180, ("pea", "mc"): 12, ("pea", "asml"): 8, ("pea", "tte"): 90, ("pea", "alneo"): 250,
        ("pea", "cash:EUR"): 4210}
    # Jamais plus dépensé que versé, à aucun moment.
    for event in book.events:
        assert min(ledger.holdings(book.events, event.when).values()) >= 0, event.id
