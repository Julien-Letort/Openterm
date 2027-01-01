"""Changer l'adresse e-mail d'un compte : la nouvelle est confirmée avant de remplacer l'ancienne.

Auth0 remplace une adresse avant qu'elle soit confirmée : après une faute de frappe, une autre personne pourrait demander un
nouveau mot de passe et prendre le compte. On envoie donc d'abord un code à la nouvelle adresse, à recopier dans le profil.
Un code plutôt qu'un lien : il sert sur l'appareil où la personne est connectée, même si elle lit ses e-mails sur un autre,
et celui qui reçoit un message par erreur n'a rien à ouvrir.

La demande en cours est dans la session, signée : l'adresse, l'échéance et une empreinte du code. Son propriétaire peut lire ce
cookie, et il n'y a qu'un million de codes : l'empreinte dépend donc d'une clé qui reste sur le serveur. Les essais sont
comptés ici, en mémoire (il n'y a qu'un processus), et non dans le cookie, que l'on pourrait remettre à son état d'avant.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from collections.abc import Mapping, MutableMapping
from typing import Any

import account
import emails
import sign_in_pages

CODE_SECONDS = 15 * 60
TRIES = 5  # par code
KEY = "email_change"  # dans la session
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
ADDRESS = re.compile(rf"(?=.{{6,254}}\Z)(?=[^@]{{1,64}}@)[a-z0-9_+'-]+(?:\.[a-z0-9_+'-]+)*@(?:{LABEL}\.)+(?!\d+\Z){LABEL}")

TEXTS = {
    "fr": {
        "code": "Votre code de confirmation",
        "code_text": """Bonjour,

Pour utiliser cette adresse avec votre compte tradingdata.fr, saisissez ce code dans votre profil :

{code}

Il est valable 15 minutes. Ne le donnez à personne : nous ne vous le demanderons jamais.

Vous n'avez rien demandé ? Ignorez ce message : rien ne changera.

tradingdata.fr
""",
        "changed": "L'adresse e-mail de votre compte a changé",
        "changed_text": """Bonjour,

L'adresse e-mail de votre compte tradingdata.fr a été remplacée. Celle-ci ne permet plus de vous connecter.

Ce n'est pas vous ? Répondez tout de suite à ce message.

tradingdata.fr
""",
    },
    "en": {
        "code": "Your confirmation code",
        "code_text": """Hello,

To use this address with your tradingdata.fr account, enter this code in your profile:

{code}

It is valid for 15 minutes. Do not give it to anyone: we will never ask you for it.

Didn't ask for this? Ignore this message: nothing will change.

tradingdata.fr
""",
        "changed": "The email address of your account has changed",
        "changed_text": """Hello,

The email address of your tradingdata.fr account has been replaced. You can no longer sign in with this one.

Wasn't it you? Reply to this message right away.

tradingdata.fr
""",
    },
    "es": {
        "code": "Su código de confirmación",
        "code_text": """Hola:

Para usar esta dirección con su cuenta de tradingdata.fr, introduzca este código en su perfil:

{code}

Es válido durante 15 minutos. No se lo dé a nadie: nunca se lo pediremos.

¿No ha solicitado nada? Ignore este mensaje: no cambiará nada.

tradingdata.fr
""",
        "changed": "El correo electrónico de su cuenta ha cambiado",
        "changed_text": """Hola:

Se ha sustituido el correo electrónico de su cuenta de tradingdata.fr. Ya no puede iniciar sesión con esta dirección.

¿No ha sido usted? Responda de inmediato a este mensaje.

tradingdata.fr
""",
    },
}

_lock = threading.Lock()
_wrong: dict[str, tuple[int, float]] = {}  # empreinte du code → essais faux, échéance


class Refused(Exception):
    """La demande est refusée. `code` : voir errors.py."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


def offered(user: Mapping[str, Any]) -> bool:
    return bool(emails.sender) and account.can_edit(user)


def pending(session: Mapping[str, Any]) -> str | None:
    """Adresse qui attend son code."""
    asked = session.get(KEY)
    return asked["email"] if asked and asked["until"] > time.time() else None


def _proof(user_id: str, email: str, until: float, code: str) -> str:
    key = hmac.new(emails.sender.key.encode(), b"openterm email change", hashlib.sha256).digest()
    return hmac.new(key, f"{user_id}\n{email}\n{until}\n{code}".encode(), hashlib.sha256).hexdigest()


def ask(session: MutableMapping[str, Any], typed: str, lang: str) -> None:
    """Envoie un code à la nouvelle adresse. Ne dit pas si elle a déjà un compte : on ne sait pas encore à qui elle est."""
    user, email = session["user"], typed.strip().lower()  # Auth0 garde les adresses en minuscules
    if not ADDRESS.fullmatch(email):
        raise Refused("email_invalid")
    if email == user["email"].lower():
        raise Refused("email_same")
    # Par personne, et par adresse : plusieurs comptes ne doivent pas servir à inonder quelqu'un.
    if not (sign_in_pages.may_send(f"change {user['id']}") and sign_in_pages.may_send(f"to {email}")):
        raise Refused("email_wait")
    code, until = f"{secrets.randbelow(10 ** 6):06}", time.time() + CODE_SECONDS
    text = TEXTS[lang]
    try:
        emails.sender.send(email, text["code"], text["code_text"].format(code=code))
    except emails.NotSent as exc:
        account.log.error("Code de confirmation non envoyé : %s", exc)
        raise Refused("email_not_sent") from None
    session[KEY] = {"email": email, "until": until, "proof": _proof(user["id"], email, until, code)}


def _check(asked: Mapping[str, Any], user_id: str, code: str) -> None:
    now = time.time()
    with _lock:
        for proof in [proof for proof, (_, until) in _wrong.items() if until <= now]:
            del _wrong[proof]
        wrong, _ = _wrong.get(asked["proof"], (0, 0))
        if wrong >= TRIES:
            raise Refused("email_code_expired")
        if not hmac.compare_digest(_proof(user_id, asked["email"], asked["until"], code), asked["proof"]):
            _wrong[asked["proof"]] = wrong + 1, asked["until"]
            raise Refused("email_code_wrong")


def confirm(session: MutableMapping[str, Any], code: str, lang: str) -> None:
    """Remplace l'adresse chez Auth0 si le code est le bon, puis prévient l'ancienne. Lève Refused ou account.Failed."""
    user = session["user"]
    if not pending(session):
        raise Refused("email_code_expired")
    asked = session[KEY]
    _check(asked, user["id"], re.sub(r"\s", "", code))
    try:
        account.management.change_email(user["id"], asked["email"])
    except account.Taken:
        del session[KEY]
        raise Refused("email_taken") from None
    del session[KEY]
    session["user"] = {**user, "email": asked["email"]}
    try:
        emails.sender.send(user["email"], TEXTS[lang]["changed"], TEXTS[lang]["changed_text"])
    except emails.NotSent as exc:  # l'adresse est changée : on ne peut pas annoncer un échec
        account.log.error("Ancienne adresse non prévenue : %s", exc)
