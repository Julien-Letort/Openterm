"""Positions à une date, calculées à partir des opérations. Aucune n'est enregistrée : corriger une opération suffit."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime
from decimal import Context, Decimal, Inexact
from typing import NamedTuple

from ledger.model import MAX_DECIMALS, Event, LedgerError, Split

# Par défaut, Decimal arrondit sans rien dire à 28 chiffres : trop peu pour un milliard de jetons à 18 décimales. Ici,
# un résultat qui ne tient pas lève Inexact. 200 chiffres suffisent largement aux limites de model.py.
_EXACT = Context(prec=200, traps=[Inexact])
_ROUNDED = Context(prec=200)
_SPLIT_UNIT = Decimal(1).scaleb(-18)


class Holding(NamedTuple):
    account: str
    asset: str


def in_order(events: Iterable[Event]) -> list[Event]:
    """Du plus ancien au plus récent. L'identifiant départage : le résultat ne dépend pas de l'ordre de lecture."""
    return sorted(events, key=lambda e: (e.when, e.sequence, e.id))


def holdings(events: Iterable[Event], at: datetime | None = None) -> dict[Holding, Decimal]:
    """Quantité de chaque actif sur chaque compte, à l'instant `at` compris, ou aujourd'hui.

    Une quantité négative est une vente à découvert, un découvert, ou le signe d'un historique incomplet. Les positions
    soldées n'y sont pas.
    """
    if at is not None and at.utcoffset() is None:
        raise LedgerError("no_time_zone")
    held: dict[Holding, Decimal] = {}
    for event in in_order(events):
        if at is not None and event.when > at:
            break
        if isinstance(event, Split):
            key = Holding(event.account, event.asset)
            if key in held:
                held[key] = after_split(held[key], event)
            continue
        for m in event.movements:
            key = Holding(m.account, m.asset)
            held[key] = _EXACT.add(held.get(key, Decimal(0)), m.quantity)
    return {key: quantity for key, quantity in held.items() if quantity}


def after_split(quantity: Decimal, split: Split) -> Decimal:
    """Quantité après la division. Exacte si possible ; sinon arrondi à 18 décimales (10 titres regroupés par 3 en font 3,333…)."""
    total = _EXACT.multiply(quantity, split.new)
    try:
        exact = _EXACT.divide(total, split.old)
    except Inexact:
        exact = None
    if exact is not None and -exact.as_tuple().exponent <= MAX_DECIMALS:
        return exact
    return _ROUNDED.quantize(_ROUNDED.divide(total, split.old), _SPLIT_UNIT)
