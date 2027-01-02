"""Ce que la personne a saisi, et sa forme dans la base, dans l'API et dans l'export.

    profile   {"us_person": "yes" | "no" | "unknown"}
    2026      {"stays": [{"country": "FR", "from": "2026-01-01"}, …], "points": {"isa": Checked, …}}

« unknown » est une réponse : « je préfère ne pas le dire ».
"""

from __future__ import annotations

import re
from collections.abc import Callable
from datetime import date
from typing import Annotated, Any, TypeVar

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

import personal
from tax.points import Country, Point, PointId, UsPerson

FORMAT = {"format": "tradingdata.fr/tax", "version": 1}  # en tête de l'export
PROFILE = "profile"
MOST = 60  # le profil, et une soixantaine d'années


class TaxError(ValueError):
    """Saisie refusée. Comme dans errors.py : un code, que l'interface traduit."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class _Record(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    def written(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True)


class Stay(_Record):
    """Un séjour commence un jour de l'année, et finit la veille du suivant ; le dernier, avec l'année."""

    country: Country
    start: Annotated[str, Field(alias="from", max_length=10)]


Stays = Annotated[list[Stay], Field(max_length=20)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class Seen(_Record):
    """Ce qui était affiché quand le point a été marqué comme vérifié. Un compte, un fonds ou un pays de plus le rouvre."""

    countries: list[Country] = []
    accounts: list[str] = []
    funds: list[str] = []


class Checked(_Record):
    done: Seen | None = None
    ticked: list[str] = []  # comptes vérifiés un par un
    note: Note = ""

    def covers(self, point: Point) -> bool:
        return self.done is not None and (
            set(point.countries) <= set(self.done.countries) and set(point.accounts) <= set(self.done.accounts)
            and {fund.instrument for fund in point.funds} <= set(self.done.funds))


class Year(_Record):
    stays: Stays = []
    points: dict[PointId, Checked] = {}


class PointChange(_Record):
    """Ce qui change sur un point ; le reste ne bouge pas, même si un autre appareil le change au même moment."""

    done: Annotated[bool, Field(strict=True)] | None = None
    ticked: Annotated[dict[str, Annotated[bool, Field(strict=True)]], Field(max_length=100)] = {}
    note: Note | None = None


class _Residence(_Record):
    stays: Stays


class _Profile(_Record):
    us_person: UsPerson


R = TypeVar("R", bound=_Record)


def _read(shape: type[R], record: Any) -> R:
    try:
        return shape.model_validate(record)
    except ValidationError:
        raise TaxError("invalid_tax") from None  # sans le détail, qui contient ce que la personne a écrit


def read_year(text: str) -> int:
    if not re.fullmatch(r"(19|20|21)[0-9]{2}", text):
        raise TaxError("invalid_date")
    return int(text)


def read_stays(year: int, record: Any) -> list[Stay]:
    """Le premier séjour commence avec l'année, les autres le suivent : aucun jour n'est sans pays. Une liste vide efface."""
    stays = _read(_Residence, record).stays
    previous = None
    for stay in stays:
        try:
            start = date.fromisoformat(stay.start)
        except ValueError:
            raise TaxError("invalid_date") from None
        if start.isoformat() != stay.start or start.year != year:
            raise TaxError("invalid_date")
        if start <= previous if previous else start != date(year, 1, 1):
            raise TaxError("invalid_date")
        previous = start
    return stays


def read_us_person(record: Any) -> UsPerson:
    return _read(_Profile, record).us_person


def read_point_id(text: str) -> PointId:
    if text not in list(PointId):
        raise TaxError("invalid_tax")
    return PointId(text)


def read_change(record: Any) -> PointChange:
    return _read(PointChange, record)


class Store:
    """Une panne de la base lève l'exception de la bibliothèque ; un refus, TaxError ou personal.Refused."""

    def __init__(self, document: Callable[[str], Any]) -> None:
        self._records = personal.Records(document, "tax", MOST)

    def us_person(self, person: str) -> UsPerson | None:
        """None : pas encore répondu."""
        saved = self._records.read(person, PROFILE)
        return _Profile.model_validate(saved).us_person if saved else None

    def save_us_person(self, person: str, answer: UsPerson) -> None:
        self._records.write(person, PROFILE, _Profile(us_person=answer).written())

    def year(self, person: str, year: int) -> Year:
        return Year.model_validate(self._records.read(person, str(year)) or {})

    def _change(self, person: str, year: int, action: Callable[[Year], dict[str, Any]]) -> None:
        def change(saved: dict[str, Any] | None) -> dict[str, Any] | None:
            before = Year.model_validate(saved or {})
            after = before.model_copy(update=action(before))
            return None if after == Year() else after.written()

        self._records.change(person, str(year), change)

    def save_stays(self, person: str, year: int, stays: list[Stay]) -> None:
        self._change(person, year, lambda _: {"stays": stays})

    def save_point(self, person: str, year: int, id: PointId, change: PointChange, shown: Point | None,
                   accounts: set[str]) -> None:
        """`shown` : le point tel qu'il est affiché, None s'il ne l'est pas. `accounts` : ceux du journal ; on oublie les
        coches de ceux qui n'y sont plus."""
        if not change.ticked.keys() <= accounts:
            raise TaxError("unknown_account")

        def action(year: Year) -> dict[str, Any]:
            before = year.points.get(id, Checked())
            ticks = {**{account: True for account in before.ticked if account in accounts}, **change.ticked}
            done = before.done
            if change.done is not None:
                done = _seen(shown) if change.done and shown else None
            after = Checked(done=done, ticked=sorted(account for account, ticked in ticks.items() if ticked),
                            note=before.note if change.note is None else change.note)
            others = {key: checked for key, checked in year.points.items() if key != id}
            return {"points": others if after == Checked() else {**others, id: after}}

        self._change(person, year, action)

    def export(self, person: str) -> dict[str, Any]:
        saved = self._records.all(person)
        profile = saved.pop(PROFILE, None)
        return {"us_person": profile and _Profile.model_validate(profile).us_person,
                "years": {year: Year.model_validate(record).written() for year, record in sorted(saved.items())}}

    def erase(self, person: str) -> None:
        self._records.erase(person)


def _seen(point: Point) -> Seen:
    return Seen(countries=list(point.countries), accounts=list(point.accounts),
                funds=[fund.instrument for fund in point.funds])
