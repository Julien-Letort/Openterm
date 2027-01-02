"""Ce qu'il y a à vérifier pour une année, d'après les pays où la personne a vécu, ses comptes et ses titres.

Dans le doute, le point est affiché : un point de trop se vérifie et se coche, un point oublié ne se voit pas. On regarde
donc tous les comptes et tous les titres du journal, quelle que soit l'année des opérations : un historique incomplet peut
cacher ce qui était détenu avant.

Un fonds est « à vérifier » pour les États-Unis si c'est un fonds ou un ETF dont le code ISIN ne commence pas par « US »,
donc enregistré ailleurs, ou qui n'a pas de code ISIN. Ni son nom, ni sa monnaie, ni sa bourse ne suffisent : un ETF
irlandais peut être coté en dollars. Un fonds saisi comme une action n'est pas reconnu.
"""

from __future__ import annotations

from collections.abc import Collection
from enum import StrEnum
from typing import NamedTuple

from ledger import AccountType, Book, InstrumentType, Split


class Country(StrEnum):
    FR = "FR"
    US = "US"
    GB = "GB"


class UsPerson(StrEnum):
    """Citoyenneté américaine ou carte verte."""

    YES = "yes"
    NO = "no"
    UNKNOWN = "unknown"


class PointId(StrEnum):
    FOREIGN_ACCOUNTS = "foreign_accounts"
    FOREIGN_FUND = "foreign_fund"
    PEA = "pea"
    ISA = "isa"


class Fund(NamedTuple):
    instrument: str
    symbol: str
    registered: str | None  # début du code ISIN ; None s'il manque


class Point(NamedTuple):
    id: PointId
    countries: tuple[Country, ...]  # où le vérifier
    accounts: tuple[str, ...] = ()
    funds: tuple[Fund, ...] = ()


# Pays où vérifier chaque point, dans l'ordre d'affichage.
COUNTRIES = {
    PointId.FOREIGN_ACCOUNTS: (Country.FR, Country.US),
    PointId.FOREIGN_FUND: (Country.US,),
    PointId.PEA: (Country.US, Country.GB),
    PointId.ISA: (Country.FR, Country.US),
}


def points(book: Book, lived: Collection[Country], us_person: UsPerson | None) -> list[Point]:
    """`lived` : pays où la personne a vécu dans l'année. Les États-Unis comptent aussi par la citoyenneté, même quand elle
    n'est pas précisée."""
    concerned = set(lived) | ({Country.US} if us_person is not UsPerson.NO else set())
    found = []
    for id, where in COUNTRIES.items():
        countries = tuple(country for country in where if country in concerned)
        accounts: tuple[str, ...] = ()
        funds: tuple[Fund, ...] = ()
        if id is PointId.FOREIGN_ACCOUNTS:
            # Un compte dont le pays n'est pas indiqué est peut-être à l'étranger.
            abroad = {country: [key for key, a in book.accounts.items() if a.country != country] for country in countries}
            countries = tuple(country for country in countries if abroad[country])
            accounts = tuple(key for key in book.accounts if any(key in abroad[country] for country in countries))
        elif id is PointId.FOREIGN_FUND:
            funds = _foreign_funds(book)
        else:
            accounts = tuple(key for key, a in book.accounts.items() if a.type is AccountType(id.value))
        if countries and (accounts or funds):
            found.append(Point(id, countries, accounts, funds))
    return found


def _foreign_funds(book: Book) -> tuple[Fund, ...]:
    used = set()
    for event in book.events:
        used |= {event.asset} if isinstance(event, Split) else {m.asset for m in event.movements} | {event.about}
    return tuple(Fund(key, i.symbol, i.isin[:2] if i.isin else None) for key, i in book.instruments.items()
                 if key in used and i.type in (InstrumentType.ETF, InstrumentType.FUND) and not (i.isin or "").startswith("US"))
