"""Photo de profil choisie sur le site, pour tous les comptes. Elle remplace ici celle de Google, sans rien changer chez Google.

L'interface envoie un carré déjà recadré, mais rien n'oblige à passer par elle : le serveur vérifie le contenu et redessine l'image
en petit. Le fichier reçu n'est jamais gardé, ni ce qu'il cache (lieu de la prise de vue, appareil…).

Dans Firestore : users/{identifiant}/pictures/current = {"image": octets, "version": empreinte, "updated": date}. La
suppression du compte efface donc aussi la photo (account.py)."""

from __future__ import annotations

import hashlib
import io
import logging
from collections.abc import Mapping
from typing import Any

from PIL import Image, ImageOps

import preferences

PATH = "/api/me/picture"
BYTES = 2_000_000  # l'interface envoie environ 100 ko
PIXELS = 2048 * 2048  # vérifié avant de décompresser : un petit fichier peut en cacher des milliards
SIDE = 256  # le plus grand affichage fait 56 points, soit 168 pixels sur un écran très fin
FORMATS = ("JPEG", "PNG", "WEBP")
TYPE = "image/webp"

log = logging.getLogger("uvicorn.error")


class Unreadable(Exception):
    """Pas une image, ou d'un format refusé, ou abîmée."""


class TooLarge(Exception):
    pass


def redraw(content: bytes) -> bytes:
    """Petite copie carrée, sans aucune donnée du fichier d'origine."""
    try:
        with Image.open(io.BytesIO(content), formats=FORMATS) as image:
            if image.width * image.height > PIXELS:
                raise TooLarge
            square = ImageOps.fit(ImageOps.exif_transpose(image).convert("RGBA"), (SIDE, SIDE), Image.Resampling.LANCZOS)
    except TooLarge:
        raise
    except Image.DecompressionBombError:
        raise TooLarge from None
    except Exception:  # fichier abîmé : Pillow lève des erreurs de toutes sortes
        raise Unreadable from None
    copy = Image.new("RGB", square.size, "white")
    copy.paste(square, mask=square.getchannel("A"))
    result = io.BytesIO()
    copy.save(result, "WEBP", quality=85)
    return result.getvalue()


def _document(user_id: str) -> Any:
    return preferences.store.document(user_id).collection("pictures").document("current")


def save(user_id: str, image: bytes) -> str:
    """Enregistre et rend la version. Lève une exception si la base ne répond pas, comme les fonctions suivantes."""
    from google.cloud.firestore import SERVER_TIMESTAMP

    version = hashlib.sha256(image).hexdigest()[:16]
    _document(user_id).set({"image": image, "version": version, "updated": SERVER_TIMESTAMP}, **preferences.store.limits)
    return version


def read(user_id: str) -> bytes | None:
    return (_document(user_id).get(["image"], **preferences.store.limits).to_dict() or {}).get("image")


def version(user_id: str) -> str | None:
    return (_document(user_id).get(["version"], **preferences.store.limits).to_dict() or {}).get("version")


def remove(user_id: str) -> None:
    _document(user_id).delete(**preferences.store.limits)


def shown(user: Mapping[str, Any], own: str | None) -> dict[str, Any]:
    """Photo à montrer : celle choisie ici (de version `own`), sinon celle de Google. La version dans l'adresse permet au
    navigateur de garder la photo, et d'en changer aussitôt qu'elle change."""
    return {"picture": f"{PATH}?v={own}" if own else user.get("picture"), "own_picture": bool(own)}


def current(user: Mapping[str, Any]) -> dict[str, Any]:
    """Comme shown() ; « own_picture » est null quand la photo ne peut pas être changée : pas de base, ou en panne."""
    if preferences.store:
        try:
            return shown(user, version(user["id"]))
        except Exception as exc:
            log.warning("Photo illisible : %s", type(exc).__name__)
    return {"picture": user.get("picture"), "own_picture": None}
