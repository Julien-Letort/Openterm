"""Cours quotidiens d'un titre, d'un crypto-actif ou d'un indice, avec leur historique : ouverture et clôture.

Un cours absent vaut None : le total qui en dépend est incomplet, et doit le dire. Il n'y a jamais de cours simulé, car
ces cours servent à évaluer de vrais portefeuilles. Avec TERMINAL_DATA=mock, tous manquent, sans appel au réseau.

Divisions : la source donne des cours déjà ajustés des divisions qui ont suivi, mais le registre garde les quantités de
l'époque. Par défaut, un cours est donc celui échangé ce jour-là : 400 avant une division par 4, puis 100. Avec
`adjusted=True`, la série est continue (100, puis 100) : pour un graphique, un rendement ou une stratégie. Aucune des
deux ne tient compte des dividendes.

Dernier cours : tant que la journée n'est pas finie à la Bourse du titre, son cours bouge encore. `close` le donne, avec
`latest` à vrai, car c'est le plus récent ; `history` l'écarte, car ce n'est pas une clôture. Il peut avoir
6 heures, ou plus si la source est en panne.
"""

from __future__ import annotations

import logging
import math
import os
import re
import threading
import time
from bisect import bisect_left, bisect_right
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from fractions import Fraction
from typing import Iterable, Protocol

import macro
from errors import DataError

# Le symbole entre dans un nom de fichier et dans une adresse : ni « / », ni « _ », qui sépare les noms de fichiers.
SYMBOL = re.compile(r"[A-Z0-9^][A-Z0-9.^=&-]{0,39}")
ISIN = re.compile(r"[A-Z]{2}[A-Z0-9]{9}[0-9]")  # yfinance choisirait lui-même la place, donc la monnaie
# Cotations en centièmes : pence, cents sud-africains, agorots.
MINOR_UNITS = {"GBp": "GBP", "GBX": "GBP", "ZAc": "ZAR", "ZAC": "ZAR", "ILA": "ILS"}
MAX_AGE = timedelta(days=7)  # comme les taux de change : un week-end ou un jour férié prend le cours qui précède
RECENT_YEARS = 5  # assez pour presque tout ; l'historique entier n'est téléchargé que pour une date plus ancienne
FIRST_DAY = date(1980, 1, 1)
MEMORY_SECONDS = 600
MEMORY_SERIES = 100  # environ 250 Ko chacune pour 5 ans
FAILURE_SECONDS = 60  # la source est en panne : chaque demande ne doit pas l'attendre à son tour
TIMEOUT_SECONDS = 10
PARALLEL = 4

log = logging.getLogger("uvicorn.error")


class SourceDown(Exception):
    """La source ne répond plus, ou refuse : inutile de lui demander les autres symboles tout de suite."""


@dataclass(frozen=True)
class Daily:
    """Réponse d'une source. Les cours sont ajustés des divisions qui ont suivi, mais pas des dividendes."""
    currency: str | None  # telle que la source l'écrit : « GBp » pour des pence
    rows: list[tuple[date, float | None, float]]  # jour, ouverture, clôture ; du plus ancien au plus récent
    splits: list[tuple[date, Fraction]]  # premier jour coté après la division, nouvelles actions pour une ancienne
    today: date  # à la Bourse du titre : à partir de ce jour, un cours n'est pas encore une clôture


class Source(Protocol):
    def daily(self, symbol: str, start: date) -> Daily:
        """Cours depuis `start`. SourceDown si la source est en panne, une autre erreur si ce symbole n'a rien."""


class Yahoo:
    """Yahoo Finance, par yfinance : pour un usage personnel seulement (#21)."""

    def daily(self, symbol: str, start: date) -> Daily:
        import yfinance as yf  # import différé, comme dans app.py
        from yfinance.exceptions import YFRateLimitError

        began = time.monotonic()
        ticker = yf.Ticker(symbol)
        try:
            # Colonnes rendues : Open, High, Low, Close, Adj Close, Volume, Dividends, Stock Splits. Close est ajusté
            # des divisions, et Adj Close aussi des dividendes : c'est ce que l'on sait de Yahoo, yfinance n'y touche pas.
            frame = ticker.history(start=start.isoformat(), interval="1d", auto_adjust=False, timeout=TIMEOUT_SECONDS)
        except YFRateLimitError as exc:
            raise SourceDown("trop de demandes") from exc
        if frame.empty:
            # yfinance ne distingue pas une panne d'un symbole inconnu ; seule la panne fait attendre.
            if time.monotonic() - began >= TIMEOUT_SECONDS / 2:
                raise SourceDown("pas de réponse")
            raise DataError("no_data", symbol=symbol)
        rows, splits = [], []
        for stamp, opened, closed, ratio in zip(frame.index, frame["Open"], frame["Close"], frame["Stock Splits"]):
            day = stamp.date()
            if ratio and math.isfinite(ratio):  # 0 : pas de division
                splits.append((day, Fraction(ratio).limit_denominator(10_000)))  # 0,3333… → 1/3
            if closed and math.isfinite(closed):
                rows.append((day, float(opened) if opened and math.isfinite(opened) else None, float(closed)))
        return Daily(ticker.get_history_metadata().get("currency"), rows, splits,
                     datetime.now(frame.index.tz).date())


source: Source | None = None if os.environ.get("TERMINAL_DATA", "auto").lower() == "mock" else Yahoo()


@dataclass(frozen=True)
class Price:
    day: date
    open: Decimal | None
    close: Decimal
    currency: str | None  # GBP, jamais des pence ; None si la source ne la dit pas
    latest: bool = False  # journée peut-être inachevée : le dernier cours connu, pas une clôture


@dataclass(frozen=True)
class _Series:
    currency: str | None
    points: list[list[str | None]]  # jour, ouverture, clôture : en texte, plus léger que des Decimal
    days: list[str]
    split_days: list[str]
    factors: list[Fraction]  # factors[i] : produit des divisions à partir de la i-ème
    unfinished: str  # premier jour dont le cours n'était pas une clôture au moment du téléchargement

    def price(self, i: int, adjusted: bool) -> Price:
        day, opened, closed = self.points[i]
        factor = Fraction(1) if adjusted else self.factors[bisect_right(self.split_days, day)]
        return Price(date.fromisoformat(day), None if opened is None else _times(opened, factor),
                     _times(closed, factor), self.currency, day >= self.unfinished)


_memory: dict[str, tuple[float, _Series | None]] = {}  # nom du cache → (à relire après, cours)
_guard = threading.Lock()
# Un symbole n'est téléchargé qu'une fois à la fois, et il n'y a jamais plus de PARALLEL téléchargements.
_locks = [threading.Lock() for _ in range(PARALLEL)]
_down_until = 0.0


def close(symbol: str, day: date, *, adjusted: bool = False, max_age: timedelta = MAX_AGE) -> Price | None:
    """Cours de ce jour-là, ou du dernier jour coté avant ; None s'il manque ou s'il a plus de `max_age`."""
    oldest = day - max_age
    series = _series(symbol, oldest)
    if series is None:
        return None
    i = bisect_right(series.days, day.isoformat()) - 1
    return series.price(i, adjusted) if i >= 0 and series.days[i] >= oldest.isoformat() else None


def history(symbol: str, start: date, *, adjusted: bool = False) -> list[Price] | None:
    """Journées finies depuis `start`, de la plus ancienne à la plus récente ; None si les cours manquent."""
    series = _series(symbol, start)
    if series is None:
        return None
    first, end = bisect_left(series.days, start.isoformat()), bisect_left(series.days, series.unfinished)
    return [series.price(i, adjusted) for i in range(first, end)]


def currency(symbol: str) -> str | None:
    """Monnaie des cours récents ; None si elle est inconnue. Pour un cours précis : `Price.currency`."""
    series = _series(symbol, date.today())
    return series.currency if series else None


def load(symbols: Iterable[str], start: date) -> None:
    """Prépare plusieurs symboles à la fois, pour que les demandes suivantes n'attendent pas l'une après l'autre."""
    with ThreadPoolExecutor(PARALLEL) as pool:
        list(pool.map(lambda symbol: _series(symbol, start), set(symbols)))


def _series(symbol: str, start: date) -> _Series | None:
    symbol = symbol.upper()
    if source is None or not SYMBOL.fullmatch(symbol) or ISIN.fullmatch(symbol):
        return None
    recent = date(date.today().year - RECENT_YEARS, 1, 1)
    name, first = (f"prices_{symbol}", recent) if start >= recent else (f"prices_full_{symbol}", FIRST_DAY)
    for known in (name, f"prices_full_{symbol}"):  # l'historique entier contient aussi les 5 dernières années
        until, series = _memory.get(known, (0.0, None))
        if time.time() < until and (series or known == name):
            return series
    with _locks[hash(name) % PARALLEL]:
        until, series = _memory.get(name, (0.0, None))  # une autre demande a pu finir entre-temps
        if time.time() < until:
            return series
        try:
            # Si la source ne répond pas, la dernière version connue sert encore ; `max_age` écarte ce qui est trop vieux.
            series = _parse(macro.disk_cached(name, lambda: download(symbol, first)))
            seconds = MEMORY_SECONDS
        except Exception as exc:
            log.warning("Cours indisponibles : %s (%s)", symbol, type(exc).__name__)
            seconds = FAILURE_SECONDS  # et on garde les cours déjà en mémoire
        with _guard:
            _memory.pop(name, None)
            while len(_memory) >= MEMORY_SERIES:
                del _memory[next(iter(_memory))]  # la plus ancienne ; le disque l'a encore
            _memory[name] = (time.time() + seconds, series)
    return series


def download(symbol: str, start: date) -> dict:
    """Cours gardés sur disque : en texte, dans la monnaie entière, encore ajustés des divisions."""
    global _down_until
    if time.time() < _down_until:
        raise SourceDown("en pause")
    try:
        found = source.daily(symbol, start)
    except SourceDown:
        _down_until = time.time() + FAILURE_SECONDS
        raise
    if not found.rows:
        raise DataError("no_data", symbol=symbol)
    unit = 100 if found.currency in MINOR_UNITS else 1

    def text(value: float | None) -> str | None:
        return None if value is None else format(_round(value) / unit, "f")

    return {"currency": MINOR_UNITS.get(found.currency, found.currency), "unfinished": found.today.isoformat(),
            "points": [[day.isoformat(), text(opened), text(closed)] for day, opened, closed in found.rows],
            "splits": [[day.isoformat(), str(ratio)] for day, ratio in sorted(found.splits)]}


def _parse(data: dict) -> _Series:
    factors = [Fraction(1)]
    for _, ratio in reversed(data["splits"]):
        factors.insert(0, factors[0] * Fraction(ratio))
    return _Series(data["currency"], data["points"], [day for day, _, _ in data["points"]],
                   [day for day, _ in data["splits"]], factors, data["unfinished"])


def _round(value: float | Decimal) -> Decimal:
    """7 chiffres significatifs, la précision des cours de Yahoo : 186,39999389648438 est 186,4."""
    return Decimal(f"{value:.7g}")


def _times(value: str, factor: Fraction) -> Decimal:
    if factor == 1:
        return Decimal(value)
    return _round(Decimal(value) * factor.numerator / factor.denominator)
