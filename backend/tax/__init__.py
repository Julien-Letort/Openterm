"""Impôts : ce qui aide à préparer une déclaration en France, aux États-Unis ou au Royaume-Uni. Aucun impôt n'est calculé.

    profile.py   ce que la personne a saisi : où elle a vécu, les points vérifiés, ses notes
    points.py    ce qu'il y a à vérifier, d'après ses comptes et ses titres
    files.py     les lignes des fichiers pour un comptable

Ces points viennent de connaissances générales, qu'aucun conseiller n'a relues (#57) : ils disent « à vérifier », jamais ce
qui est dû. Le module ne lit que le journal, et seulement par les noms publics de celui-ci.
"""

from tax.files import COLUMNS, FILES, lines, to_check
from tax.points import Point, points
from tax.profile import (
    FORMAT, Country, PointChange, Stay, Store, TaxError, UsPerson, Year, read_change, read_point_id, read_stays,
    read_us_person, read_year,
)

__all__ = [
    "COLUMNS", "FILES", "FORMAT", "Country", "Point", "PointChange", "Stay", "Store", "TaxError", "UsPerson", "Year", "lines",
    "points", "read_change", "read_point_id", "read_stays", "read_us_person", "read_year", "to_check",
]
