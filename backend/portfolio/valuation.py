"""Valeur et gains d'un portefeuille, calculés directement dans la monnaie d'affichage.

Chaque opération compte au taux de change de sa date. Calculer en euros puis convertir au taux du jour donnerait un gain
à un Américain dont les actions américaines n'ont pas bougé.

Le prix de revient est un prix moyen pondéré, par compte et sans les frais, qui sont à part. Ce n'est pas un calcul
d'impôt : chaque pays a sa règle (module tax).

L'argent est un actif comme un autre : des dollars gardés par quelqu'un qui compte en euros gagnent ou perdent aussi.

Il y a toujours : valeur − versements = gain + impôts retenus (négatifs).

Le jour d'une opération est celui de son propre fuseau. Des opérations du même jour saisies dans des fuseaux très éloignés
peuvent donc compter dans un autre ordre : le total reste juste, mais pas toujours sa part réalisée.

Un cours ou un taux qui manque donne un montant inconnu, et le total qui en dépend dit lesquels. Pendant le calcul, un
montant inconnu est NaN : il rend inconnu tout ce qu'il touche, sans qu'une addition puisse l'oublier.
"""

from __future__ import annotations

from collections.abc import Callable, Collection
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, localcontext
from typing import NamedTuple

import ledger
import rates
from ledger import Book, Kind, Movement, Role, Split, Transaction, currency_of

ZERO = Decimal(0)
UNKNOWN = Decimal("NaN")
DIGITS = 80  # les quantités du journal ont au plus 50 chiffres : leurs sommes restent exactes


class Price(NamedTuple):
    amount: Decimal
    currency: str


# Cours d'un titre ce jour-là, ou le dernier avant ; None s'il manque. Toujours un vrai cours, jamais un cours simulé, et
# celui qui était affiché à l'époque : beaucoup de sources divisent les anciens cours lors d'une division du titre.
Prices = Callable[[str, date], Price | None]
Convert = Callable[[Decimal, str, str, date], Decimal | None]


@dataclass(slots=True)
class Total:
    """Somme de ce qui est connu. `missing` : les actifs qui n'y sont pas, faute de cours ou de taux."""

    amount: Decimal = ZERO
    missing: set[str] = field(default_factory=set)

    def add(self, amount: Decimal | None, asset: str) -> None:
        if amount is None or amount.is_nan():
            self.missing.add(asset)
        else:
            self.amount += amount


@dataclass(frozen=True, slots=True)
class Position:
    """Montants dans la monnaie d'affichage, sauf `price` et `average_cost`, dans celle du cours. None : inconnu."""

    account: str
    asset: str
    quantity: Decimal
    currency: str | None  # celle du cours
    price: Decimal | None
    average_cost: Decimal | None
    value: Decimal | None
    weight: Decimal | None  # en % du total connu
    unrealised: Decimal | None
    price_effect: Decimal | None  # part du gain due au cours, au taux de l'achat
    currency_effect: Decimal | None  # le reste, dû au taux de change


@dataclass(frozen=True, slots=True)
class Result:
    """Ce qu'un titre a déjà rapporté, même s'il n'est plus détenu."""

    realised: Total = field(default_factory=Total)
    dividends: Total = field(default_factory=Total)


@dataclass(frozen=True, slots=True)
class Valuation:
    currency: str
    day: date
    positions: list[Position]
    results: dict[str, Result]
    value: Total
    unrealised: Total
    price_effect: Total
    currency_effect: Total
    realised: Total  # titres, et argent changé
    dividends: Total  # avant l'impôt retenu
    interest: Total
    fees: Total  # négatifs
    gain: Total  # somme de : unrealised, realised, dividends, interest, fees
    tax: Total  # négatif ; à part, comme dans l'interface
    paid_in: Total  # versements moins retraits


@dataclass(slots=True)
class _Lot:
    """Coûts du même signe que la quantité : négatifs pour une vente à découvert ou un découvert."""

    quantity: Decimal = ZERO
    cost: Decimal = ZERO  # monnaie d'affichage
    native: Decimal = ZERO  # monnaie du cours

    def move(self, quantity: Decimal, cost: Decimal, native: Decimal) -> Decimal:
        """Ajoute ou retire, pour ce montant. Rend le gain réalisé sur ce qui est retiré."""
        before = self.quantity
        self.quantity += quantity
        if before * quantity >= 0:
            self.cost += cost
            self.native += native
            return ZERO
        if abs(quantity) < abs(before):
            left = self.quantity / before
            out = self.cost - self.cost * left
            self.cost *= left
            self.native *= left
            return -cost - out
        # Tout est retiré ; ce qui dépasse ouvre une position dans l'autre sens.
        opened = self.quantity / quantity
        gain = -cost * (1 - opened) - self.cost
        self.cost = cost * opened if self.quantity else ZERO
        self.native = native * opened if self.quantity else ZERO
        return gain


class _Calculation:
    def __init__(self, book: Book, prices: Prices, currency: str, day: date, accounts: Collection[str] | None,
                 convert: Convert) -> None:
        self.book, self.prices, self.currency, self.day, self.convert = book, prices, currency, day, convert
        self.accounts = accounts
        self.lots: dict[tuple[str, str], _Lot] = {}
        self.results: dict[str, Result] = {}
        self.exchanged, self.interest, self.fees, self.tax, self.paid_in = (Total() for _ in range(5))
        self.natives: dict[str, str | None] = {}
        self.today: dict[tuple[str, str], tuple[Decimal, Decimal]] = {}  # argent du jour : quantité et coût

    def shown(self, account: str) -> bool:
        return self.accounts is None or account in self.accounts

    def lot(self, account: str, asset: str) -> _Lot:
        return self.lots.setdefault((account, asset), _Lot())

    def result(self, asset: str) -> Result:
        return self.results.setdefault(asset, Result())

    def native(self, asset: str) -> str | None:
        """Monnaie du cours : celle du dernier cours connu, sinon celle que la personne a donnée au titre."""
        if asset not in self.natives:
            price = self.prices(asset, self.day)
            self.natives[asset] = price.currency if price else self.book.instruments[asset].currency
        return self.natives[asset]

    def converted(self, amount: Decimal, source: str | None, target: str | None, day: date) -> Decimal:
        if not amount:
            return ZERO
        if amount.is_nan() or source is None or target is None:
            return UNKNOWN
        found = self.convert(amount, source, target, day)
        return UNKNOWN if found is None else found

    def worth(self, asset: str, quantity: Decimal, day: date) -> tuple[Decimal, str | None]:
        """Valeur de marché, et sa monnaie."""
        money = currency_of(asset)
        if money is not None:
            return quantity, money
        price = self.prices(asset, day)
        return (quantity * price.amount, price.currency) if price else (UNKNOWN, None)

    def move(self, m: Movement, amount: Decimal, currency: str | None, day: date) -> Decimal:
        """Fait entrer ou sortir un actif pour ce montant. Rend le montant dans la monnaie d'affichage."""
        cost = self.converted(amount, currency, self.currency, day)
        self.place(m.account, m.asset, m.quantity, cost,
                   m.quantity if currency_of(m.asset) else self.converted(amount, currency, self.native(m.asset), day))
        return cost

    def place(self, account: str, asset: str, quantity: Decimal, cost: Decimal, native: Decimal) -> None:
        if currency_of(asset):
            held, paid = self.today.get((account, asset), (ZERO, ZERO))
            self.today[account, asset] = held + quantity, paid + cost
        else:
            self.enter(account, asset, quantity, cost, native)

    def settle(self, *keys: tuple[str, str]) -> None:
        """L'argent d'une même journée se compense : changer des euros pour payer un titre en dollars, ou l'impôt retenu sur
        un dividende, n'est pas vendre les dollars déjà détenus."""
        for key in keys or tuple(self.today):
            quantity, cost = self.today.pop(key, (ZERO, ZERO))
            if quantity:
                self.enter(*key, quantity, cost, quantity)

    def enter(self, account: str, asset: str, quantity: Decimal, cost: Decimal, native: Decimal) -> None:
        gain = self.lot(account, asset).move(quantity, cost, native)
        if self.shown(account) and gain != 0:  # NaN != 0 : un gain inconnu est compté comme manquant
            (self.exchanged if currency_of(asset) else self.result(asset).realised).add(gain, asset)

    def add(self, total: Total, m: Movement, amount: Decimal) -> None:
        if self.shown(m.account):
            total.add(amount, m.asset)

    def split(self, s: Split) -> None:
        """Ni gain ni perte : le même prix payé, pour un autre nombre de titres."""
        lot = self.lot(s.account, s.asset)
        lot.quantity = ledger.after_split(lot.quantity, s)

    def transaction(self, t: Transaction) -> None:
        day = t.when.date()
        main = t.main
        match t.kind:
            case Kind.BUY | Kind.SELL:
                security, money = sorted(main, key=lambda m: currency_of(m.asset) is not None)
                self.move(security, -money.quantity, currency_of(money.asset), day)
                if money.quantity:
                    self.move(money, money.quantity, currency_of(money.asset), day)
            case Kind.SWAP:
                # Une vente puis un achat, à la valeur de ce qui est reçu ; à défaut, de ce qui est donné.
                given, received = sorted(main, key=lambda m: m.quantity)
                amount, currency = self.worth(received.asset, received.quantity, day)
                if self.converted(amount, currency, self.currency, day).is_nan():
                    amount, currency = self.worth(given.asset, -given.quantity, day)
                self.move(given, -amount, currency, day)
                self.move(received, amount, currency, day)
            case Kind.TRANSFER:
                self.transfer(main, day)
            case Kind.EXCHANGE:
                # Écart entre le taux obtenu et celui du jour. Inconnu si un seul des deux côtés l'est.
                given, received = (self.move(m, m.quantity, currency_of(m.asset), day) for m in main)
                self.add(self.exchanged, main[0] if given.is_nan() else main[1], given + received)
            case Kind.REWARD:
                # Rien n'a été payé : tout ce que vaut le titre est un gain.
                self.move(main[0], ZERO, None, day)
            case _:
                for m in main:
                    amount = self.move(m, *self.worth(m.asset, m.quantity, day), day)
                    match t.kind:
                        case Kind.DEPOSIT | Kind.WITHDRAWAL:
                            self.add(self.paid_in, m, amount)
                        case Kind.INTEREST:
                            self.add(self.interest, m, amount)
                        case Kind.DIVIDEND:
                            if self.shown(m.account):
                                self.result(t.about).dividends.add(amount, t.about)
        # Après l'échange : les frais d'un achat de crypto-actif sont souvent pris sur ce qui vient d'être reçu.
        for m in t.movements:
            if m.role is not Role.MAIN and m.quantity:
                # Des frais payés en crypto-actif en sont aussi une vente.
                amount = self.move(m, *self.worth(m.asset, m.quantity, day), day)
                self.add(self.fees if m.role is Role.FEE else self.tax, m, amount)

    def transfer(self, main: tuple[Movement, ...], day: date) -> None:
        """Ni achat ni vente : le prix de revient suit. Pour un seul des deux comptes, c'est un versement à ce prix."""
        given, received = sorted(main, key=lambda m: m.quantity)
        self.settle((given.account, given.asset), (received.account, received.asset))
        source, quantity = self.lot(given.account, given.asset), received.quantity
        cost = native = ZERO
        covered = min(max(source.quantity, ZERO), quantity)
        if covered:
            part = covered / source.quantity
            cost, native = source.cost * part, source.native * part
            source.quantity -= covered
            source.cost = source.cost - cost if source.quantity else ZERO
            source.native = source.native - native if source.quantity else ZERO
        if rest := quantity - covered:  # découvert, ou historique incomplet : ce qui manque compte à sa valeur du jour
            amount, currency = self.worth(given.asset, rest, day)
            more = self.converted(amount, currency, self.currency, day)
            also = rest if currency_of(given.asset) else self.converted(amount, currency, self.native(given.asset), day)
            self.enter(given.account, given.asset, -rest, -more, -also)
            cost, native = cost + more, native + also
        self.enter(received.account, received.asset, quantity, cost, native)
        if self.shown(given.account) != self.shown(received.account):
            self.add(self.paid_in, given, -cost)
            self.add(self.paid_in, received, cost)

    def position(self, account: str, asset: str, lot: _Lot) -> dict:
        money = currency_of(asset)
        price = Price(Decimal(1), money) if money else self.prices(asset, self.day)
        worth = lot.quantity * price.amount if price else UNKNOWN
        value = self.converted(worth, price and price.currency, self.currency, self.day)
        unrealised = value - lot.cost
        # Rien payé : pas de taux d'achat, tout vient du cours.
        effect = (worth - lot.native) * (lot.cost / lot.native) if lot.native else unrealised
        return {"account": account, "asset": asset, "quantity": lot.quantity, "currency": money or self.native(asset),
                "price": price and _known(price.amount), "average_cost": _known(lot.native / lot.quantity), "value": _known(value),
                "unrealised": _known(unrealised), "price_effect": _known(effect), "currency_effect": _known(unrealised - effect)}

    def run(self) -> Valuation:
        last = None
        for event in self.book.events:
            day = event.when.date()
            if day > self.day:
                continue
            if day != last:
                self.settle()
                last = day
            self.split(event) if isinstance(event, Split) else self.transaction(event)
        self.settle()

        found = [self.position(account, asset, lot) for (account, asset), lot in sorted(self.lots.items())
                 if lot.quantity and self.shown(account)]
        totals = {name: Total() for name in ("value", "unrealised", "price_effect", "currency_effect")}
        for p in found:
            for name, total in totals.items():
                total.add(p[name], p["asset"])
        whole = totals["value"].amount
        positions = [Position(**p, weight=p["value"] / whole * 100 if p["value"] is not None and whole > 0 else None)
                     for p in found]
        realised = _sum(self.exchanged, *(r.realised for r in self.results.values()))
        dividends = _sum(*(r.dividends for r in self.results.values()))
        gain = _sum(totals["unrealised"], realised, dividends, self.interest, self.fees)
        return Valuation(self.currency, self.day, positions, self.results, **totals, realised=realised, dividends=dividends,
                         interest=self.interest, fees=self.fees, gain=gain, tax=self.tax, paid_in=self.paid_in)


def _known(amount: Decimal) -> Decimal | None:
    return None if amount.is_nan() else amount


def _sum(*totals: Total) -> Total:
    return Total(sum((t.amount for t in totals), ZERO), set().union(*(t.missing for t in totals)))


def value(book: Book, prices: Prices, currency: str, day: date, accounts: Collection[str] | None = None,
          convert: Convert = rates.convert) -> Valuation:
    """Le portefeuille à la fin de `day`, en `currency`. `accounts` : ceux à montrer, tous par défaut.

    Rien n'est arrondi : c'est à l'affichage de le faire.
    """
    with localcontext(prec=DIGITS):
        return _Calculation(book, prices, currency, day, accounts, convert).run()
