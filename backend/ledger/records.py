"""Le journal écrit en JSON : la même forme dans la base, dans l'API et dans l'export.

Quantités et montants sont du texte (« "0.1" ») : ni JSON ni Firestore n'ont de nombre décimal exact. Les dates gardent leur
décalage horaire d'origine (« 2026-01-03T15:30:00-05:00 »).

Rien n'est ignoré à la lecture : une opération sautée en silence donnerait des positions fausses.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any, Literal, TypeVar

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from ledger.model import (
    EnteredPrice, Event, ExchangeRate, Kind, LedgerError, Money, Movement, Role, Split, Transaction, amount, cash, currency_of,
)

FORMAT = {"format": "tradingdata.fr/ledger", "version": 2}  # en tête de l'export ; 2 : valeurs, taux et prix saisis
SPLIT = "split"  # à la place du type d'opération


class AccountType(StrEnum):
    ORDINARY = "ordinary"
    PEA = "pea"
    LIFE_INSURANCE = "life_insurance"
    ISA = "isa"
    RETIREMENT = "retirement"  # PER, IRA, 401(k), SIPP…
    CRYPTO = "crypto"
    OTHER = "other"


class InstrumentType(StrEnum):
    STOCK = "stock"
    ETF = "etf"
    FUND = "fund"
    BOND = "bond"
    OPTION = "option"
    FUTURE = "future"
    CRYPTO = "crypto"
    OTHER = "other"


def is_id(text: str) -> bool:
    """Identifiant d'un compte, d'un instrument ou d'une opération. Jamais « cash:… », qui désigne une monnaie."""
    return bool(re.fullmatch(r"[A-Za-z0-9-]{1,64}", text))


def _id(text: str) -> str:
    if not is_id(text):
        raise LedgerError("incomplete")
    return text


def _asset(text: str) -> str:
    currency = currency_of(text)
    return _id(text) if currency is None else cash(currency)


def _currency(text: str) -> str:
    cash(text)
    return text


def is_isin(text: str) -> bool:
    """Le dernier chiffre est une clé de contrôle : elle attrape presque toutes les fautes de frappe."""
    if not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}[0-9]", text):
        return False
    digits = "".join(str(int(c, 36)) for c in text)
    total = sum(sum(divmod(int(d) * (1 + n % 2), 10)) for n, d in enumerate(reversed(digits)))
    return total % 10 == 0


def _isin(text: str) -> str:
    if not is_isin(text):
        raise LedgerError("invalid_isin")
    return text


def _when(text: str) -> datetime:
    try:
        when = datetime.fromisoformat(text)
    except ValueError:
        raise LedgerError("invalid_date") from None
    if not 1900 <= when.year <= 2200:
        raise LedgerError("invalid_date")
    return when


def read_day(text: str) -> date:
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", text):
        raise LedgerError("invalid_date")
    return _when(text).date()


Id = Annotated[str, AfterValidator(_id)]
Asset = Annotated[str, AfterValidator(_asset)]
Currency = Annotated[str, AfterValidator(_currency)]
Amount = Annotated[str, Field(max_length=60)]
Sequence = Annotated[int, Field(strict=True, ge=0, le=1_000_000)]


def _text(longest: int) -> Any:
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=longest)]


class _Record(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Account(_Record):
    """Compte-titres, PEA, portefeuille crypto…"""

    name: _text(60)
    broker: _text(60) | None = None
    type: AccountType
    country: Annotated[str, Field(pattern=r"^[A-Z]{2}$")] | None = None
    currency: Currency


class Instrument(_Record):
    """Titre ou crypto-actif. Les opérations le désignent par son identifiant : son symbole peut donc changer."""

    symbol: _text(40)
    name: _text(120) | None = None
    isin: Annotated[str, AfterValidator(_isin)] | None = None
    type: InstrumentType
    currency: Currency | None = None


class _Movement(_Record):
    account: Id
    asset: Asset
    quantity: Amount
    role: Role = Role.MAIN


class _Money(_Record):
    amount: Amount
    currency: Currency


class _ExchangeRate(_Record):
    source: Currency
    target: Currency
    rate: Amount


class _Price(_Record):
    price: Amount
    currency: Currency  # répétée : si un autre appareil a changé celle du titre, ce prix est refusé
    source: _text(120) | None = None


class _Transaction(_Record):
    kind: Kind
    when: Annotated[str, Field(max_length=40)]
    movements: Annotated[list[_Movement], Field(max_length=20)]
    about: Id | None = None
    settles: Annotated[str, Field(max_length=10)] | None = None
    sequence: Sequence = 0
    value: _Money | None = None
    rate: _ExchangeRate | None = None


class _Split(_Record):
    kind: Literal["split"]
    when: Annotated[str, Field(max_length=40)]
    account: Id
    asset: Id
    new: Amount
    old: Amount
    sequence: Sequence = 0


R = TypeVar("R", bound=_Record)


def read(shape: type[R], record: Any, otherwise: str) -> R:
    """Vérifie `record`. L'erreur est celle du journal s'il y en a une, sinon `otherwise`."""
    try:
        return shape.model_validate(record)
    except ValidationError as exc:
        causes = (error.get("ctx", {}).get("error") for error in exc.errors())
        raise next((cause for cause in causes if isinstance(cause, LedgerError)), LedgerError(otherwise)) from None


def read_account(record: Any) -> Account:
    return read(Account, record, "invalid_account")


def read_instrument(record: Any) -> Instrument:
    return read(Instrument, record, "invalid_instrument")


def read_event(id: str, record: Any) -> Event:
    if isinstance(record, Mapping) and record.get("kind") == SPLIT:
        s = read(_Split, record, "invalid_split")
        return Split(id, _when(s.when), s.account, s.asset, amount(s.new), amount(s.old), s.sequence)
    t = read(_Transaction, record, "invalid_transaction")
    movements = tuple(Movement(m.account, m.asset, amount(m.quantity), m.role) for m in t.movements)
    return Transaction(id, t.kind, _when(t.when), movements, t.about, t.settles and read_day(t.settles), t.sequence,
                       t.value and Money(amount(t.value.amount), t.value.currency),
                       t.rate and ExchangeRate(t.rate.source, t.rate.target, amount(t.rate.rate)))


def read_price(day: str, record: Any) -> EnteredPrice:
    p = read(_Price, record, "invalid_price")
    return EnteredPrice(read_day(day), amount(p.price), p.currency, p.source)


def _write(value: Decimal) -> str:
    return format(value or value.copy_abs(), "f")  # str() écrirait parfois « 1E-7 » ; copy_abs : « 0 », pas « -0 »


def write_event(event: Event) -> dict[str, Any]:
    if isinstance(event, Split):
        return {"kind": SPLIT, "when": event.when.isoformat(), "account": event.account, "asset": event.asset,
                "new": _write(event.new), "old": _write(event.old), "sequence": event.sequence}
    record = {
        "kind": event.kind.value, "when": event.when.isoformat(),
        "movements": [{"account": m.account, "asset": m.asset, "quantity": _write(m.quantity), "role": m.role.value}
                      for m in event.movements],
        "about": event.about, "settles": event.settles and event.settles.isoformat(), "sequence": event.sequence}
    # Absents s'ils n'ont pas été saisis : les autres opérations gardent leur forme.
    if event.value:
        record["value"] = {"amount": _write(event.value.amount), "currency": event.value.currency}
    if event.rate:
        record["rate"] = {"source": event.rate.source, "target": event.rate.target, "rate": _write(event.rate.rate)}
    return record


def write_price(price: EnteredPrice) -> dict[str, Any]:
    return {"price": _write(price.price), "currency": price.currency, "source": price.source}


def currencies(event: Event) -> set[str]:
    return set() if isinstance(event, Split) else {c for m in event.movements if (c := currency_of(m.asset))}


def uses(event: Event) -> tuple[set[str], set[str]]:
    """Comptes et instruments dont l'opération a besoin."""
    if isinstance(event, Split):
        return {event.account}, {event.asset}
    assets = {m.asset for m in event.movements if currency_of(m.asset) is None}
    return {m.account for m in event.movements}, assets | ({event.about} if event.about else set())


@dataclass(frozen=True, slots=True)
class Book:
    """Tout le journal d'une personne."""

    accounts: dict[str, Account] = field(default_factory=dict)
    instruments: dict[str, Instrument] = field(default_factory=dict)
    events: tuple[Event, ...] = ()
    prices: dict[str, tuple[EnteredPrice, ...]] = field(default_factory=dict)  # par titre, du plus ancien au plus récent

    def written(self) -> dict[str, Any]:
        def listed(items: Mapping[str, _Record]) -> list[dict[str, Any]]:
            return [{"id": key, **item.model_dump(mode="json")} for key, item in items.items()]
        return {"accounts": listed(self.accounts), "instruments": listed(self.instruments),
                "events": [{"id": event.id, **write_event(event)} for event in self.events],
                "prices": [{"instrument": id, "day": price.day.isoformat(), **write_price(price)}
                           for id, prices in self.prices.items() for price in prices]}
