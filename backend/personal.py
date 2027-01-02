"""Les données personnelles des modules (impôts, puis suivi des ordres) dans Firestore, sauf le journal, qui a son propre stockage.

    users/{personne}/{nom}/{id} = {"json": "…"}

Seul ce fichier parle à la base : un module donne et reçoit des dictionnaires, comme en JSON. Le contenu est écrit en un
seul texte, que `_close` et `_open` sont seuls à connaître : c'est là qu'ira le chiffrement avec la clé de chaque personne
(#72). On ne peut donc pas chercher dans le contenu, seulement lire par identifiant ou tout lire.

Tout est sous users/{personne} : la suppression du compte (account.py) l'efface aussi.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any

SECONDS = 10  # par lecture ou écriture
BATCH = 400  # Firestore accepte 500 écritures à la fois
SIZE = 500_000  # octets par élément ; Firestore en accepte un million, et un texte chiffré est plus long
ATTEMPTS = 10  # si d'autres appareils changent le même élément au même moment

Record = dict[str, Any]


class Refused(ValueError):
    """Enregistrement refusé. Comme dans errors.py : un code, que l'interface traduit."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


def _close(record: Record) -> dict[str, Any]:
    text = json.dumps(record, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if len(text.encode()) > SIZE:
        raise Refused("limit_reached")
    return {"json": text}


def _open(saved: dict[str, Any]) -> Record:
    return json.loads(saved["json"])


class Records:
    """Les éléments d'un même nom, au plus `most` par personne. `document` donne le document d'une personne
    (preferences.Store.document). Une panne de la base lève l'exception de la bibliothèque ; un refus, Refused."""

    def __init__(self, document: Callable[[str], Any], name: str, most: int) -> None:
        self._document, self._name, self._most = document, name, most

    def _collection(self, person: str) -> Any:
        return self._document(person).collection(self._name)

    def _one(self, person: str, id: str) -> Any:
        if not re.fullmatch(r"[A-Za-z0-9-]{1,64}", id):
            raise Refused("incomplete")
        return self._collection(person).document(id)

    def all(self, person: str) -> dict[str, Record]:
        return {found.id: _open(found.to_dict()) for found in self._collection(person).stream(timeout=SECONDS)}

    def read(self, person: str, id: str) -> Record | None:
        found = self._one(person, id).get(timeout=SECONDS)
        return _open(found.to_dict()) if found.exists else None

    def write(self, person: str, id: str, record: Record) -> None:
        """Crée ou remplace. Pour ne changer qu'une partie : `change`."""
        self.change(person, id, lambda _: record)

    def change(self, person: str, id: str, action: Callable[[Record | None], Record | None]) -> None:
        """Remplace l'élément par ce que `action` en fait ; None : absent. Deux appareils qui changent le même élément au
        même moment passent l'un après l'autre : `action` peut donc être rappelée, avec un contenu plus récent."""
        from google.cloud import firestore  # long à charger, et inutile sans comptes

        document = self._one(person, id)

        def run(transaction: Any) -> None:
            found = document.get(transaction=transaction, timeout=SECONDS)
            record = action(_open(found.to_dict()) if found.exists else None)
            if record is None:
                transaction.delete(document)
                return
            if not found.exists:
                [[count]] = self._collection(person).count().get(transaction=transaction, timeout=SECONDS)
                if count.value >= self._most:
                    raise Refused("limit_reached")
            transaction.set(document, _close(record))

        firestore.transactional(run)(document._client.transaction(max_attempts=ATTEMPTS))

    def delete(self, person: str, id: str) -> None:
        self._one(person, id).delete(timeout=SECONDS)

    def erase(self, person: str) -> None:
        """Efface tous les éléments de ce nom. En cas de panne au milieu, on peut recommencer."""
        every = self._collection(person)
        while found := list(every.select([]).limit(BATCH).stream(timeout=SECONDS)):
            batch = every._client.batch()
            for document in found:
                batch.delete(document.reference)
            batch.commit(timeout=SECONDS)
