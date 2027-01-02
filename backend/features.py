"""Ce qui enregistre de nouvelles données personnelles reste fermé en production tant qu'elles ne sont pas chiffrées (#72).

OPENTERM_UNENCRYPTED=on l'ouvre : sur les aperçus, qui ont leur propre base, et dans les tests. Ne pas le régler en
production. Le chiffrement (#116) supprimera ce fichier.
"""

from __future__ import annotations

import os

from errors import http_error

OPEN = os.environ.get("OPENTERM_UNENCRYPTED", "").strip() == "on"


def new_personal_data() -> None:
    """À mettre sur chaque adresse concernée : dependencies=[Depends(features.new_personal_data)]."""
    if not OPEN:
        raise http_error(404, "not_available")
