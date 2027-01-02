"""Adresses des impôts (backend/tax), sous /api/tax. Chacun n'atteint que les siens : l'identifiant vient de la session.

Fermées en production tant que ces données ne sont pas chiffrées : voir features.py.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Any, TypeVar

from fastapi import APIRouter, Body, Depends, Request
from fastapi.responses import JSONResponse

import account
import features
import ledger
import personal
import preferences
import rates
import tax
from errors import http_error

# Refus que l'interface traduit.
CODES = {"incomplete", "invalid_date", "invalid_tax", "limit_reached", "unknown_account"}

log = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/tax", dependencies=[Depends(features.new_personal_data)])
store = tax.Store(preferences.store.document) if preferences.store else None
books = ledger.Store(preferences.store.document) if preferences.store else None

T = TypeVar("T")


def _run(request: Request, action: Callable[[tax.Store, str], T]) -> T:
    user = account.signed_in(request)
    if not store:
        raise http_error(503, "tax_unavailable")
    try:
        return action(store, user["id"])
    except (tax.TaxError, personal.Refused) as exc:
        raise http_error(409 if exc.code == "limit_reached" else 422, exc.code) from None
    except _LedgerDown:
        raise http_error(503, "ledger_unavailable") from None
    except Exception as exc:  # le message de la bibliothèque contient l'identifiant de la personne
        log.error("Impôts inaccessibles : %s", type(exc).__name__)
        raise http_error(503, "tax_unavailable") from None


class _LedgerDown(Exception):
    pass


def _book(user_id: str) -> ledger.Book:
    """Le journal, en entier ou pas du tout : sans lui, la liste des points serait vide à tort."""
    try:
        return books.load(user_id)
    except Exception as exc:
        log.error("Journal inaccessible : %s", type(exc).__name__)
        raise _LedgerDown from None


@router.put("/profile", status_code=204)
def save_profile(request: Request, record: dict[str, Any] = Body()) -> None:
    """{"us_person": "yes" | "no" | "unknown"}"""
    _run(request, lambda own, user_id: own.save_us_person(user_id, tax.read_us_person(record)))


@router.get("/years/{year}")
def read_year(request: Request, year: str) -> dict:
    """Réponses et points à vérifier. `us_person` : null tant que la personne n'a pas répondu ; les points des États-Unis
    sont alors affichés. `stays` vide : on ne sait pas où elle a vécu, et des points peuvent manquer."""
    def read(own: tax.Store, user_id: str) -> dict:
        number = tax.read_year(year)
        saved, book, us_person = own.year(user_id, number), _book(user_id), own.us_person(user_id)
        shown = []
        for point in tax.points(book, {stay.country for stay in saved.stays}, us_person):
            checked = saved.points.get(point.id)
            shown.append({
                "id": point.id, "countries": point.countries, "accounts": point.accounts,
                "funds": [fund._asdict() for fund in point.funds], "done": bool(checked and checked.covers(point)),
                "ticked": [id for id in point.accounts if checked and id in checked.ticked],
                "note": checked.note if checked else ""})
        return {"year": number, "us_person": us_person, "stays": [stay.written() for stay in saved.stays], "points": shown,
                "accounts": [{"id": id, "name": a.name, "country": a.country} for id, a in book.accounts.items()]}

    return _run(request, read)


@router.put("/years/{year}/residence", status_code=204)
def save_residence(request: Request, year: str, record: dict[str, Any] = Body()) -> None:
    """{"stays": [{"country": "FR", "from": "2026-01-01"}, {"country": "US", "from": "2026-07-01"}]}"""
    def save(own: tax.Store, user_id: str) -> None:
        number = tax.read_year(year)
        own.save_stays(user_id, number, tax.read_stays(number, record))

    _run(request, save)


@router.patch("/years/{year}/points/{id}", status_code=204)
def save_point(request: Request, year: str, id: str, record: dict[str, Any] = Body()) -> None:
    """Ce qui change, parmi {"done": true, "ticked": {"compte": true}, "note": "…"}."""
    def save(own: tax.Store, user_id: str) -> None:
        number, point_id, change = tax.read_year(year), tax.read_point_id(id), tax.read_change(record)
        book = _book(user_id)
        lived = {stay.country for stay in own.year(user_id, number).stays}
        shown = next((p for p in tax.points(book, lived, own.us_person(user_id)) if p.id == point_id), None)
        own.save_point(user_id, number, point_id, change, shown, set(book.accounts))

    _run(request, save)


@router.get("/files")
def files(request: Request) -> dict:
    """Nombre de lignes de chaque fichier, et opérations dont un montant n'a pas pu être converti."""
    def count(_: tax.Store, user_id: str) -> dict:
        book = _book(user_id)
        return {"files": {file: len(tax.lines(book, file, rates.rate)) for file in tax.FILES},
                "to_check": tax.to_check(book, rates.rate)}

    return _run(request, count)


@router.get("/files/{file}")
def read_file(request: Request, file: str) -> dict:
    """Une ligne est une liste, dans l'ordre de `columns` : les noms répétés sur 20 000 lignes pèseraient trop lourd."""
    def read(_: tax.Store, user_id: str) -> dict:
        if file not in tax.FILES:
            raise tax.TaxError("incomplete")
        columns = tax.COLUMNS[file]
        return {"columns": columns, "rows": [[row[c] for c in columns] for row in tax.lines(_book(user_id), file, rates.rate)]}

    return _run(request, read)


@router.get("/export")
def export(request: Request) -> JSONResponse:
    """Tout ce que la personne a saisi pour ses impôts, dans un fichier. Ses opérations sont dans l'export du journal."""
    content = {**tax.FORMAT, "exported": datetime.now(UTC).isoformat(timespec="seconds"),
               **_run(request, lambda own, user_id: own.export(user_id))}
    name = f"tradingdata-tax-{date.today().isoformat()}.json"
    return JSONResponse(content, headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@router.delete("", status_code=204)
def erase(request: Request) -> None:
    """Efface tout ce qui a été saisi pour les impôts, sans toucher au journal ni au compte."""
    _run(request, lambda own, user_id: own.erase(user_id))
