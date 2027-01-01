"""Taux de change quotidiens, avec leur historique depuis 1999 : taux de référence de la BCE.

La BCE publie, chaque jour ouvré vers 16 h, le prix d'un euro dans une trentaine de monnaies. Ce sont des taux
indicatifs, pas ceux d'une opération réelle, et ils ne couvrent pas les crypto-actifs.

Un taux absent vaut None : le total qui en dépend est incomplet, et doit le dire. Il n'y a jamais de taux simulé, car
ces taux servent à évaluer de vrais portefeuilles.
"""

from __future__ import annotations

import csv
import io
import logging
import time
from bisect import bisect_right
from datetime import date, timedelta
from decimal import Decimal

import macro

URL = ("https://data-api.ecb.europa.eu/service/data/EXR/D.{currency}.EUR.SP00.A"
       "?startPeriod=1999-01-04&detail=dataonly&format=csvdata")
# Monnaies publiées. BGN et HRK : jusqu'à l'adoption de l'euro, pour les opérations plus anciennes.
CURRENCIES = frozenset(
    "AUD BGN BRL CAD CHF CNY CZK DKK GBP HKD HRK HUF IDR ILS INR ISK JPY KRW MXN MYR NOK NZD PHP PLN RON SEK SGD THB TRY "
    "USD ZAR".split())
# Un week-end ou un jour férié prend le taux qui précède. Le plus long arrêt, à Pâques ou à Noël, est de 5 jours.
MAX_AGE = timedelta(days=7)
MEMORY_SECONDS = 600
FAILURE_SECONDS = 60  # la source est en panne : chaque demande ne doit pas l'attendre à son tour

log = logging.getLogger("uvicorn.error")

Series = tuple[list[date], list[Decimal]]
_memory: dict[str, tuple[float, Series | None]] = {}  # monnaie → (à relire après, taux)


def rate(source: str, target: str, day: date) -> Decimal | None:
    """Unités de `target` pour une unité de `source`, ce jour-là ou le dernier jour publié avant ; None s'il manque."""
    return convert(Decimal(1), source, target, day)


def convert(amount: Decimal, source: str, target: str, day: date) -> Decimal | None:
    """`amount` en `target`, au taux de ce jour ; None si un taux manque."""
    if source == target:
        return amount
    targets, sources = _per_euro(target, day), _per_euro(source, day)  # pour un euro
    if targets is None or sources is None:
        return None
    return amount * targets / sources


def _per_euro(currency: str, day: date) -> Decimal | None:
    if currency == "EUR":
        return Decimal(1)
    series = _series(currency)
    if series is None:
        return None
    days, values = series
    i = bisect_right(days, day) - 1
    return values[i] if i >= 0 and day - days[i] <= MAX_AGE else None


def _series(currency: str) -> Series | None:
    if currency not in CURRENCIES:
        return None
    until, series = _memory.get(currency, (0.0, None))
    if time.time() < until:
        return series
    try:
        # Si la BCE ne répond pas, la dernière version connue sert encore ; MAX_AGE écarte ce qui est trop vieux.
        points = macro.disk_cached(f"rates_{currency}", lambda: {"points": download(currency)})["points"]
        series = [date.fromisoformat(d) for d, _ in points], [Decimal(v) for _, v in points]
        seconds = MEMORY_SECONDS
    except Exception as exc:
        log.warning("Taux de change indisponibles : %s (%s)", currency, type(exc).__name__)
        seconds = FAILURE_SECONDS  # et on garde les taux déjà en mémoire
    _memory[currency] = (time.time() + seconds, series)
    return series


def download(currency: str) -> list[list[str]]:
    """[jour, unités pour un euro], du plus ancien au plus récent. En texte : un nombre flottant perdrait l'exactitude."""
    points = []
    for row in csv.DictReader(io.StringIO(macro._get(URL.format(currency=currency)))):
        value = row["OBS_VALUE"]
        if value and value != "NaN":  # jour férié
            points.append([date.fromisoformat(row["TIME_PERIOD"]).isoformat(), str(Decimal(value))])
    if not points:
        raise macro.DataError("empty_series", series=currency)
    return sorted(points)
