"""Le journal dans Firestore. Seul ce fichier parle à la base : on pourrait en changer sans toucher aux autres modules.

    users/{personne}/ledger/main/accounts/{id}      le compte (records.Account)
    users/{personne}/ledger/main/instruments/{id}   le titre (records.Instrument)
    users/{personne}/ledger/main/events/{id}        l'opération, et « uses » : comptes et titres dont elle a besoin
    users/{personne}/ledger/main/prices/{id}        les prix saisis du titre {id} : « days », jour → prix, en JSON

Tout est sous users/{personne} : la suppression du compte (account.py) l'efface donc aussi.

L'appelant choisit les identifiants. Un envoi répété après une coupure réécrit la même opération au lieu d'en ajouter une, et
un import pourra tirer l'identifiant du contenu pour ne rien ajouter la seconde fois.

Une opération a toujours ses comptes et ses titres : chaque écriture le vérifie dans une transaction de la base, pour que ce
soit vrai aussi avec deux appareils ouverts. Des prix saisis ont de même toujours leur titre, et s'effacent avec lui.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date
from typing import Any

from ledger.model import MINOR_UNITS, EnteredPrice, Event, LedgerError
from ledger.positions import in_order
from ledger.records import (
    Account, Book, Instrument, currencies, is_id, read_account, read_event, read_instrument, read_price, uses, write_event,
    write_price,
)

SECONDS = 10  # par lecture ou écriture
BATCH = 200  # Firestore accepte 500 écritures à la fois, et un titre en demande deux
MOST = {"accounts": 100, "instruments": 5_000, "events": 20_000, "prices": 200}  # tout est relu à chaque calcul
MOST_DAYS = 500  # prix saisis par titre ; MOST["prices"] compte les titres qui en ont


def _one_field(days: dict[str, Any]) -> dict[str, str]:
    """Firestore indexe chaque champ. Un champ par jour ferait des milliers d'entrées à effacer avec le titre, et la
    suppression du journal ou du compte pourrait dépasser la taille permise. D'un texte, il n'indexe que le début."""
    return {"days": json.dumps(days, ensure_ascii=False, separators=(",", ":"))}


def _days(record: dict[str, str]) -> dict[str, Any]:
    return json.loads(record["days"])


def _check_units(used: set[str]) -> None:
    """Vérifié à l'écriture seulement : ce qui est déjà enregistré doit rester lisible."""
    if used & MINOR_UNITS:
        raise LedgerError("invalid_currency")


class Store:
    """`document` donne le document d'une personne (preferences.Store.document). Une panne de la base lève l'exception de
    la bibliothèque ; un refus, LedgerError.

    `check` reçoit chaque transaction avant toute écriture, et lève une exception pour la refuser."""

    def __init__(self, document: Callable[[str], Any], check: Callable[[Any], None] | None = None) -> None:
        self._document, self._check = document, check

    def checked(self, check: Callable[[Any], None]) -> Store:
        """Le même journal, qui vérifie en plus à chaque écriture que la personne a encore le droit d'écrire."""
        return Store(self._document, check)

    def _all(self, user_id: str, name: str) -> Any:
        return self._document(user_id).collection("ledger").document("main").collection(name)

    def _one(self, user_id: str, name: str, id: str) -> Any:
        if not is_id(id):
            raise LedgerError("incomplete")
        return self._all(user_id, name).document(id)

    def load(self, user_id: str) -> Book:
        def read(name: str) -> dict[str, dict[str, Any]]:
            return {found.id: found.to_dict() for found in self._all(user_id, name).stream(timeout=SECONDS)}

        # Les opérations d'abord : ce qu'elles utilisent existait déjà, et sera donc lu ensuite.
        events = [read_event(id, {k: v for k, v in record.items() if k != "uses"})
                  for id, record in read("events").items()]
        prices = {id: tuple(read_price(day, price) for day, price in sorted(_days(record).items()))
                  for id, record in read("prices").items()}
        return Book({id: read_account(record) for id, record in read("accounts").items()},
                    {id: read_instrument(record) for id, record in read("instruments").items()},
                    tuple(in_order(events)), prices)

    def save_account(self, user_id: str, id: str, account: Account) -> None:
        _check_units({account.currency})
        self._save(user_id, "accounts", id, account.model_dump(mode="json"))

    def save_instrument(self, user_id: str, id: str, instrument: Instrument) -> None:
        _check_units({instrument.currency} if instrument.currency else set())
        prices = self._one(user_id, "prices", id)

        def same_currency(transaction: Any) -> None:
            """Les prix saisis sont dans la monnaie du titre : la changer changerait ce qu'ils valent."""
            before = self._one(user_id, "instruments", id).get(transaction=transaction, timeout=SECONDS).to_dict()
            if (before and before["currency"] != instrument.currency
                    and prices.get(transaction=transaction, timeout=SECONDS).exists):
                raise LedgerError("currency_in_use")

        self._save(user_id, "instruments", id, instrument.model_dump(mode="json"), check=same_currency)

    def save_event(self, user_id: str, event: Event) -> None:
        _check_units(currencies(event))
        accounts, instruments = uses(event)
        self._save(user_id, "events", event.id, {**write_event(event), "uses": sorted(accounts | instruments)},
                   [(self._one(user_id, "accounts", id), "unknown_account") for id in sorted(accounts)]
                   + [(self._one(user_id, "instruments", id), "unknown_instrument") for id in sorted(instruments)])

    def _save(self, user_id: str, name: str, id: str, record: dict[str, Any],
              needed: list[tuple[Any, str]] | None = None, check: Callable[[Any], None] | None = None) -> None:
        document = self._one(user_id, name, id)

        def save(transaction: Any) -> None:
            for other, missing in needed or []:
                if not other.get(transaction=transaction, timeout=SECONDS).exists:
                    raise LedgerError(missing)
            if check:
                check(transaction)
            if not document.get(transaction=transaction, timeout=SECONDS).exists:
                self._check_room(user_id, name, transaction)
            transaction.set(document, record)

        self._in_transaction(document, save)

    def _check_room(self, user_id: str, name: str, transaction: Any) -> None:
        [[count]] = self._all(user_id, name).count().get(transaction=transaction, timeout=SECONDS)
        if count.value >= MOST[name]:
            raise LedgerError("ledger_full")

    def save_price(self, user_id: str, instrument: str, price: EnteredPrice) -> None:
        """Ajoute le prix de ce jour-là, ou le remplace."""
        document, owner = self._one(user_id, "prices", instrument), self._one(user_id, "instruments", instrument)

        def save(transaction: Any) -> None:
            found = owner.get(transaction=transaction, timeout=SECONDS).to_dict()
            if found is None:
                raise LedgerError("unknown_instrument")
            if found["currency"] is None:  # un prix sans monnaie ne veut rien dire
                raise LedgerError("invalid_instrument")
            if found["currency"] != price.currency:
                raise LedgerError("other_currency")
            saved = document.get(transaction=transaction, timeout=SECONDS).to_dict()
            if saved is None:
                self._check_room(user_id, "prices", transaction)
            days = {**(_days(saved) if saved else {}), price.day.isoformat(): write_price(price)}
            if len(days) > MOST_DAYS:
                raise LedgerError("ledger_full")
            transaction.set(document, _one_field(days))

        self._in_transaction(document, save)

    def delete_price(self, user_id: str, instrument: str, day: date) -> None:
        document = self._one(user_id, "prices", instrument)

        def delete(transaction: Any) -> None:
            saved = document.get(transaction=transaction, timeout=SECONDS).to_dict()
            if saved is None:
                return
            days = {key: price for key, price in _days(saved).items() if key != day.isoformat()}
            if days:
                transaction.set(document, _one_field(days))
            else:
                transaction.delete(document)

        self._in_transaction(document, delete)

    def delete_account(self, user_id: str, id: str) -> None:
        self._delete_unused(user_id, "accounts", id)

    def delete_instrument(self, user_id: str, id: str) -> None:
        """Ses prix saisis s'effacent avec lui."""
        self._delete_unused(user_id, "instruments", id, self._one(user_id, "prices", id))

    def delete_event(self, user_id: str, id: str) -> None:
        self._one(user_id, "events", id).delete(timeout=SECONDS)

    def _delete_unused(self, user_id: str, name: str, id: str, *others: Any) -> None:
        from google.cloud.firestore import FieldFilter

        document = self._one(user_id, name, id)
        users = self._all(user_id, "events").where(filter=FieldFilter("uses", "array_contains", id)).limit(1)

        def delete(transaction: Any) -> None:
            document.get(transaction=transaction, timeout=SECONDS)  # attend une opération en cours d'ajout
            if list(users.stream(transaction=transaction, timeout=SECONDS)):
                raise LedgerError("in_use")
            for each in (document, *others):
                transaction.delete(each)

        self._in_transaction(document, delete)

    def _in_transaction(self, document: Any, action: Callable[[Any], None]) -> None:
        """Par ici passe tout ce qui enregistre ou modifie ; seuls des effacements s'en passent."""
        from google.cloud import firestore  # long à charger, et inutile sans comptes

        def run(transaction: Any) -> None:
            if self._check:
                self._check(transaction)
            action(transaction)

        firestore.transactional(run)(document._client.transaction())

    def erase(self, user_id: str) -> None:
        """Efface tout le journal, les opérations d'abord. En cas de panne au milieu, on peut recommencer.

        Encore les opérations à la fin : une autre a pu être enregistrée entre-temps. Sans compte, aucune ne peut plus l'être.

        Un titre et ses prix partent ensemble : un prix enregistré au même moment est effacé avec lui, ou refusé."""
        for name in ("events", "instruments", "accounts", "events"):
            every = self._all(user_id, name)
            while found := list(every.limit(BATCH).stream(timeout=SECONDS)):
                batch = every._client.batch()
                for document in found:
                    batch.delete(document.reference)
                    if name == "instruments":
                        batch.delete(self._one(user_id, "prices", document.id))
                batch.commit(timeout=SECONDS)
