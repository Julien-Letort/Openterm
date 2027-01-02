"""Adresses du journal (backend/ledger), sous /api/ledger. Chacun n'atteint que le sien : l'identifiant vient de la session.

PUT crée ou remplace, à l'identifiant choisi par l'interface : on peut renvoyer une demande sans risquer un doublon.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Any, TypeVar

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from fastapi.responses import JSONResponse

import account
import features
import ledger
import preferences
from errors import http_error

# Refus du journal que l'interface traduit. Ceux d'un type d'opération (« invalid_buy »…) donnent invalid_transaction.
CODES = {
    "currency_in_use", "in_use", "incomplete", "invalid_account", "invalid_amount", "invalid_currency", "invalid_date",
    "invalid_instrument", "invalid_isin", "invalid_price", "invalid_split", "invalid_transaction", "ledger_full",
    "no_time_zone", "other_currency", "unknown_account", "unknown_instrument",
}
# La demande est juste, mais pas avec ce qui est enregistré.
CONFLICTS = {"currency_in_use", "in_use", "ledger_full", "other_currency"}

log = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/ledger")
store = ledger.Store(preferences.store.document) if preferences.store else None

T = TypeVar("T")


def _run(request: Request, action: Callable[[ledger.Store, str], T]) -> T:
    user = account.signed_in(request)
    if not store:
        raise http_error(503, "ledger_unavailable")
    try:
        return action(store.checked(account.still_exists(request)), user["id"])
    except ledger.LedgerError as exc:
        code = exc.code if exc.code in CODES else "invalid_transaction"
        raise http_error(409 if code in CONFLICTS else 422, code) from None
    except HTTPException:
        raise
    except Exception as exc:  # le message de la bibliothèque contient l'identifiant de la personne
        log.error("Journal inaccessible : %s", type(exc).__name__)
        raise http_error(503, "ledger_unavailable") from None


def _load(own: ledger.Store, user_id: str) -> ledger.Book:
    try:
        return own.load(user_id)
    except ledger.LedgerError as exc:  # ce n'est pas la demande qui est fausse, mais ce qui est enregistré
        raise RuntimeError("journal illisible") from exc


@router.get("")
def read(request: Request) -> dict:
    """Comptes, titres, opérations, de la plus ancienne à la plus récente, et prix saisis."""
    return _run(request, _load).written()


@router.get("/export")
def export(request: Request) -> JSONResponse:
    """Le journal entier, dans un fichier."""
    content = {**ledger.FORMAT, "exported": datetime.now(UTC).isoformat(timespec="seconds"), **_run(request, _load).written()}
    name = f"tradingdata-{date.today().isoformat()}.json"
    return JSONResponse(content, headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@router.get("/positions")
def positions(request: Request, at: str | None = None) -> dict:
    """Quantités détenues à l'instant `at` compris (date ISO avec fuseau), ou après toutes les opérations."""
    def held(own: ledger.Store, user_id: str) -> dict[ledger.Holding, Any]:
        try:
            moment = datetime.fromisoformat(at) if at else None
        except ValueError:
            raise ledger.LedgerError("invalid_date") from None
        return ledger.holdings(_load(own, user_id).events, moment)

    return {"positions": [{"account": key.account, "asset": key.asset, "quantity": format(quantity, "f")}
                          for key, quantity in sorted(_run(request, held).items())]}


@router.put("/accounts/{id}", status_code=204)
def save_account(request: Request, id: str, record: dict[str, Any] = Body()) -> None:
    _run(request, lambda own, user_id: own.save_account(user_id, id, ledger.read_account(record)))


@router.put("/instruments/{id}", status_code=204)
def save_instrument(request: Request, id: str, record: dict[str, Any] = Body()) -> None:
    _run(request, lambda own, user_id: own.save_instrument(user_id, id, ledger.read_instrument(record)))


@router.put("/events/{id}", status_code=204)
def save_event(request: Request, id: str, record: dict[str, Any] = Body()) -> None:
    """La valeur et le taux saisis sont de nouvelles données personnelles : refusés tant qu'elles sont fermées."""
    def save(own: ledger.Store, user_id: str) -> None:
        event = ledger.read_event(id, record)
        if isinstance(event, ledger.Transaction) and (event.value or event.rate):
            features.new_personal_data()
        own.save_event(user_id, event)

    _run(request, save)


@router.put("/instruments/{id}/prices/{day}", status_code=204, dependencies=[Depends(features.new_personal_data)])
def save_price(request: Request, id: str, day: str, record: dict[str, Any] = Body()) -> None:
    """Prix saisi pour un titre que rien ne cote, dans la monnaie du titre, à répéter. Un seul par jour : le dernier envoyé reste."""
    _run(request, lambda own, user_id: own.save_price(user_id, id, ledger.read_price(day, record)))


@router.delete("/instruments/{id}/prices/{day}", status_code=204, dependencies=[Depends(features.new_personal_data)])
def delete_price(request: Request, id: str, day: str) -> None:
    _run(request, lambda own, user_id: own.delete_price(user_id, id, ledger.read_day(day)))


@router.delete("/accounts/{id}", status_code=204)
def delete_account(request: Request, id: str) -> None:
    """Refusé tant que des opérations l'utilisent."""
    _run(request, lambda own, user_id: own.delete_account(user_id, id))


@router.delete("/instruments/{id}", status_code=204)
def delete_instrument(request: Request, id: str) -> None:
    """Refusé tant que des opérations l'utilisent. Ses prix saisis s'effacent avec lui."""
    _run(request, lambda own, user_id: own.delete_instrument(user_id, id))


@router.delete("/events/{id}", status_code=204)
def delete_event(request: Request, id: str) -> None:
    _run(request, lambda own, user_id: own.delete_event(user_id, id))


@router.delete("", status_code=204)
def erase(request: Request) -> None:
    """Efface tout le journal, sans toucher au compte sur le site."""
    _run(request, lambda own, user_id: own.erase(user_id))
