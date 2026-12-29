"""Préférences de chaque compte (la langue, pour l'instant), gardées dans Firestore.

Un document par personne : users/{identifiant Auth0} = {"preferences": {"lang": "fr"}, "updated": date}. Ni adresse
e-mail ni nom : ils restent chez Auth0. FIRESTORE_PROJECT désigne le projet Google Cloud ; sans lui, ou si la base ne
répond pas, l'application marche quand même et les choix restent dans le navigateur.
L'accord aux conditions d'utilisation est à part, dans users/{identifiant}/terms : voir terms.py.
La suppression d'un compte est dans account.py.

Pour ajouter une préférence : un champ facultatif dans Preferences, et son équivalent dans frontend/src/api.ts.
"""

from __future__ import annotations

import logging
import os
from functools import cached_property
from typing import Any, Literal
from urllib.parse import quote

from pydantic import BaseModel, ConfigDict, ValidationError

SECONDS = 3  # au-delà, on fait comme si la base était en panne : elle ne doit pas bloquer l'ouverture du site

log = logging.getLogger("uvicorn.error")


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lang: Literal["fr", "en", "es"] | None = None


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
        try:
            return Preferences(**{key: value for key, value in saved.items() if key in Preferences.model_fields})
        except ValidationError:  # valeur d'une autre version de l'application
            return Preferences()

    def write(self, user_id: str, changes: Preferences) -> bool:
        """Enregistre les seuls champs donnés ; faux si la base ne répond pas."""
        try:
            from google.cloud.firestore import SERVER_TIMESTAMP

            self.document(user_id).set(
                {"preferences": changes.model_dump(exclude_unset=True), "updated": SERVER_TIMESTAMP},
                merge=True, **self.limits)
        except Exception as exc:
            log.warning("Préférences non enregistrées : %s", type(exc).__name__)
            return False
        return True


store = Store(os.environ["FIRESTORE_PROJECT"]) if os.environ.get("FIRESTORE_PROJECT") else None
