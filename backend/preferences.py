"""Préférences de chaque compte (langue, format des dates, liste de suivi, dispositions enregistrées), gardées dans Firestore.

Un document par personne : users/{identifiant Auth0} = {"preferences": {"lang": "fr", …}, "updated": date}. Ni adresse
e-mail ni nom : ils restent chez Auth0. FIRESTORE_PROJECT désigne le projet Google Cloud ; sans lui, ou si la base ne
répond pas, l'application marche quand même et les choix restent dans le navigateur.
L'accord aux conditions d'utilisation est à part, dans users/{identifiant}/terms : voir terms.py.
La date du dernier changement de mot de passe est à côté, dans « password_changed » : voir password_changes.py.
La photo de profil est à part aussi, dans users/{identifiant}/pictures : voir pictures.py.
La suppression d'un compte est dans account.py.

Pour ajouter une préférence : un champ facultatif dans Preferences, et son équivalent dans frontend/src/api.ts.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from functools import cached_property
from typing import Annotated, Any, Literal
from urllib.parse import quote

from pydantic import BaseModel, ConfigDict, Field, ValidationError

SECONDS = 3  # au-delà, on fait comme si la base était en panne : elle ne doit pas bloquer l'ouverture du site

log = logging.getLogger("uvicorn.error")


# Les limites évitent qu'un compte remplisse la base ; elles sont bien au-delà d'un usage normal.
Symbol = Annotated[str, Field(pattern=r"^[\^A-Z0-9.=\-]{1,15}$")]  # comme SYMBOL dans frontend/src/commands.ts
Cells = Annotated[int, Field(ge=0, le=1000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LayoutItem(Strict):
    i: Annotated[str, Field(pattern=r"^[A-Z]{1,12}$")]  # l'interface ignore les panneaux qu'elle ne connaît pas
    x: Cells
    y: Cells
    w: Cells
    h: Cells


class Layout(Strict):
    name: Annotated[str, Field(min_length=1, max_length=200)]
    items: Annotated[list[LayoutItem], Field(min_length=1, max_length=20)]


class Preferences(Strict):
    """None : rien d'enregistré. Une liste vide est un choix : la personne a tout retiré."""

    lang: Literal["fr", "en", "es"] | None = None
    dates: Literal["auto", "dmy", "mdy", "ymd"] | None = None
    watchlist: Annotated[list[Symbol], Field(max_length=200)] | None = None
    layouts: Annotated[list[Layout], Field(max_length=100)] | None = None


def readable(saved: dict[str, Any]) -> Preferences:
    """Ignore les choix d'une autre version de l'application, sans perdre les autres."""
    known = {}
    for key in Preferences.model_fields.keys() & saved.keys():
        try:
            Preferences(**{key: saved[key]})
        except ValidationError:
            log.warning("Préférence ignorée : %s", key)
        else:
            known[key] = saved[key]
    return Preferences(**known)


class Store:
    def __init__(self, project: str) -> None:
        self.project = project

    @cached_property
    def client(self) -> Any:
        from google.cloud import firestore  # long à charger, et inutile sans comptes

        return firestore.Client(project=self.project)

    @cached_property
    def limits(self) -> dict[str, Any]:
        from google.api_core import exceptions, retry

        # Un seul délai pour l'ensemble des essais : celui par défaut est d'une minute.
        again = retry.Retry(retry.if_exception_type(exceptions.ServiceUnavailable), initial=0.1, timeout=SECONDS)
        return {"retry": again, "timeout": SECONDS}

    def document(self, user_id: str) -> Any:
        return self.client.collection("users").document(quote(user_id, safe="|"))  # « / » est interdit dans un identifiant

    def read(self, user_id: str) -> Preferences | None:
        """Choix enregistrés, vides s'il n'y en a pas ; None si la base ne répond pas."""
        try:
            saved = (self.document(user_id).get(**self.limits).to_dict() or {}).get("preferences") or {}
        except Exception as exc:
            log.warning("Préférences illisibles : %s", type(exc).__name__)
            return None
        return readable(saved)

    def write(self, user_id: str, changes: Preferences) -> bool:
        """Remplace les seuls champs donnés ; faux si la base ne répond pas."""
        fields = changes.model_dump(exclude_unset=True)
        if not fields:
            return True
        try:
            from google.cloud.firestore import SERVER_TIMESTAMP

            self.document(user_id).set(
                {"preferences": fields, "updated": SERVER_TIMESTAMP},
                merge=[*(f"preferences.{name}" for name in fields), "updated"], **self.limits)
        except Exception as exc:
            log.warning("Préférences non enregistrées : %s", type(exc).__name__)
            return False
        return True

    def password_changed_at(self, user_id: str) -> float:
        """Date du dernier changement de mot de passe (password_changes.py), 0 si aucun. Lève une exception en cas de panne."""
        saved = (self.document(user_id).get(["password_changed"], **self.limits).to_dict() or {}).get("password_changed")
        return saved.timestamp() if saved else 0.0

    def save_password_change(self, user_id: str, at: float) -> None:
        self.document(user_id).set({"password_changed": datetime.fromtimestamp(at, timezone.utc)},
                                   merge=["password_changed"], **self.limits)


store = Store(os.environ["FIRESTORE_PROJECT"]) if os.environ.get("FIRESTORE_PROJECT") else None
