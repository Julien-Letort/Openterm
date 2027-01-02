"""Lignes des fichiers pour un comptable : tout l'historique, car ce qui est vendu a pu être acheté une autre année.

    transactions   toutes les opérations, sans exception
    sales          ventes, et échanges d'un titre ou d'un crypto-actif contre un autre
    income         dividendes, intérêts, titres ou crypto-actifs reçus sans payer, et impôts enregistrés seuls
    accounts       comptes

Des codes et des montants en texte, que l'interface traduit. Aucun gain ni impôt n'est calculé.

Une opération donne une ligne. Si ses frais ou son impôt sont dans plusieurs monnaies, ou sur un autre compte, chacun des
suivants a sa propre ligne, avec le même `transaction` : rien n'est perdu ni additionné à tort. Frais et impôts sont
positifs quand ils sont payés, négatifs quand ils sont remboursés.

`rate_source` dit ce que valent les montants convertis de la ligne :
    ecb        taux de la BCE du jour de l'opération
    missing    un taux manque : les cases qui en dépendent sont vides
    no_value   quelque chose a été échangé, reçu ou payé sans argent : sa valeur n'est pas dans le journal
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterator
from datetime import date
from decimal import ROUND_HALF_UP, Context, Decimal
from typing import NamedTuple

from ledger import Book, Event, Kind, Role, Split, Transaction, currency_of

Rate = Callable[[str, str, date], Decimal | None]  # comme rates.rate : unités de la seconde monnaie pour une de la première
Row = dict[str, str | None]

TARGETS = ("EUR", "USD", "GBP")
_WIDE = Context(prec=120)  # par défaut, Decimal arrondit sans rien dire à 28 chiffres
_RATE = Context(prec=10)
_CENT = Decimal("0.01")

ECB, MISSING, NO_VALUE = "ecb", "missing", "no_value"

_MONEY = ("amount", "currency", *(f"{t.lower()}_rate" for t in TARGETS), "rate_source", *(f"amount_{t.lower()}" for t in TARGETS))
_COSTS = tuple(f"{cost}{end}" for cost in ("fee", "tax") for end in ("", "_currency", *(f"_{t.lower()}" for t in TARGETS)))
COLUMNS = {
    "transactions": ("transaction", "day", "time", "settles", "kind", "account", "to_account", "given", "given_isin", "given_quantity",
                     "received", "received_isin", "received_quantity", "security", "security_isin", "split_new", "split_old",
                     *_MONEY, *_COSTS),
    "sales": ("transaction", "day", "settles", "kind", "account", "security", "security_isin", "quantity", "price", "received",
              "received_isin", "received_quantity", *_MONEY, *_COSTS),
    "income": ("transaction", "day", "settles", "kind", "account", "security", "security_isin", "quantity", *_MONEY, *_COSTS),
    "accounts": ("account", "broker", "type", "country", "currency"),
}
FILES = tuple(COLUMNS)
KINDS = {"sales": {Kind.SELL, Kind.SWAP}, "income": {Kind.DIVIDEND, Kind.INTEREST, Kind.REWARD, Kind.TAX}}


def lines(book: Book, file: str, rate: Rate) -> list[Row]:
    """Chaque ligne a toutes les colonnes de COLUMNS[file]."""
    writer = _Writer(book, rate)
    if file == "accounts":
        rows = [{"account": writer.names[id], "broker": a.broker, "type": a.type.value, "country": a.country,
                 "currency": a.currency} for id, a in book.accounts.items()]
    else:
        write = {"transactions": writer.transaction, "sales": writer.sale, "income": writer.income}[file]
        rows = [row for event in book.events if file not in KINDS or _kind(event) in KINDS[file]
                for row in writer.rows(event, write)]
    return [{column: row.get(column) for column in COLUMNS[file]} for row in rows]


def to_check(book: Book, rate: Rate) -> list[dict[str, str | None]]:
    """Opérations dont un montant n'a pas pu être converti, et pourquoi. `asset` : le titre concerné, s'il y en a un."""
    found: dict[str, str] = {}
    for row in lines(book, "transactions", rate):
        reason = row["rate_source"]
        if reason == MISSING or (reason == NO_VALUE and row["transaction"] not in found):
            found[row["transaction"]] = reason
    return [{"transaction": event.id, "reason": found[event.id], "asset": _security(event)}
            for event in book.events if event.id in found]


def _kind(event: Event) -> Kind | None:
    return None if isinstance(event, Split) else event.kind


def _security(event: Event) -> str | None:
    if isinstance(event, Split):
        return event.asset
    return event.about or next((m.asset for m in event.movements if currency_of(m.asset) is None), None)


def _text(value: Decimal) -> str:
    return format(value, "f")


class _Paid(NamedTuple):
    account: str
    asset: str
    quantity: Decimal


Own = tuple[Row, _Paid]


class _Writer:
    def __init__(self, book: Book, rate: Rate) -> None:
        self.book, self.rate = book, rate
        same = Counter(a.name for a in book.accounts.values())
        self.names = {id: a.name if same[a.name] == 1 else f"{a.name} ({id})" for id, a in book.accounts.items()}

    def rows(self, event: Event, write: Callable[[Transaction], Own]) -> Iterator[Row]:
        """La ligne de l'opération, puis celles des frais et impôts qui n'y tiennent pas."""
        common: Row = {"transaction": event.id, "day": event.when.date().isoformat(), "time": event.when.timetz().isoformat()}
        if isinstance(event, Split):
            yield {**common, "kind": "split", "account": self.names[event.account], **self.named("security", event.asset),
                   "split_new": _text(event.new), "split_old": _text(event.old)}
            return
        common |= {"kind": event.kind.value, "settles": event.settles and event.settles.isoformat()}
        costs = {role: self.costs(event, role) for role in (Role.FEE, Role.TAX)}
        about = self.named("security", event.about) if event.about else {}
        if event.main:
            own, paid = write(event)
            account = min(event.main, key=lambda m: m.quantity).account
            first = {role: next((n for n, cost in enumerate(found) if cost.account == account), None) for role, found in costs.items()}
            mine = {role: costs[role].pop(n) for role, n in first.items() if n is not None}
            yield {**common, "account": self.names[account], **about, **own, **self.valued(event, paid, mine)}
        for role, found in costs.items():
            for cost in found:
                yield {**common, "account": self.names[cost.account], **about, **self.valued(event, None, {role: cost})}

    @staticmethod
    def costs(event: Transaction, role: Role) -> list[_Paid]:
        """Frais ou impôts, additionnés par compte et par monnaie."""
        totals: dict[tuple[str, str], Decimal] = {}
        for m in event.movements:
            if m.role is role:
                key = m.account, m.asset
                totals[key] = _WIDE.add(totals.get(key, Decimal(0)), m.quantity)
        return [_Paid(account, asset, total) for (account, asset), total in totals.items()]

    # Ce qui est propre à chaque fichier, et le mouvement qui donne le montant de la ligne.

    def transaction(self, event: Transaction) -> Own:
        main = sorted(event.main, key=lambda m: m.quantity)
        given, received = main if len(main) == 2 else (main[0], None) if main[0].quantity < 0 else (None, main[0])
        row: Row = {}
        for side, m in (("given", given), ("received", received)):
            if m:
                row |= {**self.named(side, m.asset), f"{side}_quantity": _text(m.quantity.copy_abs())}
        if event.kind is Kind.TRANSFER:
            row["to_account"] = self.names[received.account]
        money = next((m for m in main if currency_of(m.asset)), main[0])
        return row, _Paid(money.account, money.asset, money.quantity.copy_abs())

    def sale(self, event: Transaction) -> Own:
        given, received = sorted(event.main, key=lambda m: m.quantity)
        quantity = given.quantity.copy_abs()
        row: Row = {**self.named("security", given.asset), "quantity": _text(quantity)}
        if event.kind is Kind.SWAP:
            row |= {**self.named("received", received.asset), "received_quantity": _text(received.quantity)}
        else:
            row["price"] = _text(_RATE.divide(received.quantity, quantity))
        return row, _Paid(received.account, received.asset, received.quantity)

    def income(self, event: Transaction) -> Own:
        [received] = event.main
        paid = _Paid(received.account, received.asset, received.quantity)
        if event.kind is Kind.REWARD:
            return {**self.named("security", received.asset), "quantity": _text(received.quantity)}, paid
        return {}, paid  # un montant négatif est une correction

    def named(self, column: str, asset: str) -> Row:
        currency = currency_of(asset)
        if currency:
            return {column: currency}
        instrument = self.book.instruments[asset]
        return {column: instrument.symbol, f"{column}_isin": instrument.isin}

    # Montants et conversions. Une valeur ou un taux saisis à la main sur l'opération (#104) se branchent ici seulement.

    def valued(self, event: Transaction, paid: _Paid | None, costs: dict[Role, _Paid]) -> Row:
        row: Row = {}
        sources = set()
        if paid and currency_of(paid.asset):
            source, by_target = self.converted(event, paid)
            sources.add(source)
            row |= {"amount": _text(paid.quantity), "currency": currency_of(paid.asset)}
            for target, (found, amount) in by_target.items():
                row |= {f"{target}_rate": found, f"amount_{target}": amount}
        elif paid and event.kind in (Kind.SWAP, Kind.REWARD):  # un transfert n'est ni une vente ni un revenu
            sources.add(NO_VALUE)
        for role, cost in costs.items():
            owed = cost._replace(quantity=cost.quantity.copy_negate())
            source, by_target = self.converted(event, owed)
            sources.add(source)
            row |= {role.value: _text(owed.quantity), f"{role.value}_currency": self.named("x", cost.asset)["x"]}
            row |= {f"{role.value}_{target}": amount for target, (_, amount) in by_target.items()}
        row["rate_source"] = next((source for source in (MISSING, NO_VALUE, ECB) if source in sources), None)
        return row

    def converted(self, event: Transaction, paid: _Paid) -> tuple[str, dict[str, tuple[str | None, str | None]]]:
        """D'où viennent les taux, puis le taux et le montant dans chaque monnaie."""
        currency = currency_of(paid.asset)
        if currency is None:
            return NO_VALUE, {}
        found: dict[str, tuple[str | None, str | None]] = {}
        for target in TARGETS:
            rate = self.rate(currency, target, event.when.date())
            found[target.lower()] = (None, None) if rate is None else (
                _text(_RATE.plus(rate)),
                _text(_WIDE.multiply(paid.quantity, rate).quantize(_CENT, ROUND_HALF_UP, _WIDE)))
        return (MISSING if any(rate is None for rate, _ in found.values()) else ECB), found
