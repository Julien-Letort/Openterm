"""Envoi des e-mails du site, par Resend. Tout message de l'application passe par ici ; ceux d'Auth0 partent d'Auth0.

Deux variables, ou aucune : RESEND_API_KEY (une clé qui peut seulement envoyer) et EMAIL_FROM (une adresse d'un domaine
vérifié chez Resend). Sans elles, `sender` vaut None et ce qui a besoin d'un e-mail n'est pas proposé. Jamais sur les
aperçus : le code d'une pull request pourrait écrire à n'importe qui au nom du site.

Ni adresse ni contenu dans les journaux.
"""

from __future__ import annotations

import os
from typing import Any

import httpx2

URL = "https://api.resend.com/emails"
REPLY_TO = "contact@tradingdata.fr"
SECONDS = 15


class NotSent(Exception):
    """Le message n'est pas parti, ou on ne sait pas s'il est parti."""


class Sender:
    def __init__(self, key: str, address: str, **client_kwargs: Any) -> None:
        self.key = key
        self.address = address
        self.client_kwargs = client_kwargs

    def send(self, to: str, subject: str, text: str) -> None:
        message = {"from": f"tradingdata.fr <{self.address}>", "to": [to], "reply_to": REPLY_TO,
                   "subject": subject, "text": text}
        try:
            with httpx2.Client(timeout=SECONDS, **self.client_kwargs) as client:
                response = client.post(URL, json=message, headers={"Authorization": f"Bearer {self.key}",
                                                                   "User-Agent": "tradingdata.fr"})
        except Exception as exc:
            raise NotSent(type(exc).__name__) from None
        if response.status_code != 200:
            raise NotSent(f"HTTP {response.status_code}")


def _sender() -> Sender | None:
    key, address = (os.environ.get(name, "").strip() for name in ("RESEND_API_KEY", "EMAIL_FROM"))
    if not key and not address:
        return None
    if not (key and address):
        raise RuntimeError("RESEND_API_KEY et EMAIL_FROM vont ensemble : il en manque une.")
    return Sender(key, address)


sender = _sender()
