"""Cours quotidiens d'un titre, d'un crypto-actif ou d'un indice, avec leur historique : ouverture et clôture.

Un cours absent vaut None : le total qui en dépend est incomplet, et doit le dire. Il n'y a jamais de cours simulé, car
ces cours servent à évaluer de vrais portefeuilles. Avec TERMINAL_DATA=mock, tous manquent, sans appel au réseau.

Divisions : la source donne des cours déjà ajustés des divisions qui ont suivi, mais le registre garde les quantités de
l'époque. Par défaut, un cours est donc celui échangé ce jour-là : 400 avant une division par 4, puis 100. Avec
`adjusted=True`, la série est continue (100, puis 100) : pour un graphique, un rendement ou une stratégie. Aucune des
deux ne tient compte des dividendes.

Yahoo annonce parfois une division qui n'a pas eu lieu, oublie d'ajuster les cours qui la précèdent,
ou les ajuste deux fois. Les cours d'avant une division douteuse manquent alors, au lieu d'être devinés : voir
`_reliable_from`.

Dernier cours : tant que la journée n'est pas finie à la Bourse du titre, son cours bouge encore. `close` le donne, avec
`latest` à vrai, car c'est le plus récent ; `history` l'écarte, car ce n'est pas une clôture. Il peut avoir 6 heures, ou
plus si la source est en panne.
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
# Cotations en pence, cents sud-africains, agorots, cents américains et fils koweïtiens (des millièmes).
MINOR_UNITS = {"GBp": ("GBP", 100), "GBX": ("GBP", 100), "ZAc": ("ZAR", 100), "ZAC": ("ZAR", 100), "ILA": ("ILS", 100),
               "USX": ("USD", 100), "KWF": ("KWD", 1000)}
# Nouvelles actions pour une ancienne. Au-delà, c'est une erreur : Yahoo annonce 5000 pour 1 pour NPN.JO en 2023. Les
# regroupements vont plus loin : 1 pour 700 pour DCTH, 1 pour 25 000 parfois.
PLAUSIBLE_RATIOS = Fraction(1, 100_000), Fraction(500)
CHECKED_RATIO = 1.5  # en dessous, un cours non ajusté ressemble à une séance ordinaire
# Part du rapport (en logarithme) à partir de laquelle un saut du cours trahit un ajustement oublié, ou fait deux fois.
JUMP_SHARE = 0.6
JUMP_SESSIONS = 3  # le saut peut venir un peu avant ou après : un jour sans échange répète le cours précédent
MAX_AGE = timedelta(days=7)  # comme les taux de change : un week-end ou un jour férié prend le cours qui précède
RECENT_YEARS = 5  # assez pour presque tout ; l'historique entier n'est téléchargé que pour une date plus ancienne
FIRST_DAY = date(1980, 1, 1)
MEMORY_SECONDS = 600
MEMORY_POINTS = 150_000  # jours gardés en mémoire, environ 40 Mo : 115 symboles sur 5 ans
DISK_BYTES = 50_000_000  # sur Cloud Run, le disque est aussi de la mémoire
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
    splits: list[tuple[date, Fraction | None]]  # jour, nouvelles actions pour une ancienne ; None si c'est illisible
    today: date  # à la Bourse du titre : à partir de ce jour, un cours n'est pas encore une clôture


class Source(Protocol):
    code: str  # nom de la source, à montrer avec les cours

    def daily(self, symbol: str, start: date) -> Daily:
        """Cours depuis `start`. SourceDown si la source est en panne, une autre erreur si ce symbole n'a rien."""


class Yahoo:
    """Yahoo Finance, par yfinance : pour un usage personnel seulement (#21)."""
    code = "YAHOO"  # comme LiveProvider.source dans app.py : l'interface le traduit

    def daily(self, symbol: str, start: date) -> Daily:
        import yfinance as yf  # import différé, comme dans app.py
        from yfinance.exceptions import YFRateLimitError

        began = time.monotonic()
        ticker = yf.Ticker(symbol)
        try:
            # Close est ajusté des divisions, et Adj Close aussi des dividendes (vérifié sur NVDA, divisée en 2024).
            frame = ticker.history(start=start.isoformat(), interval="1d", auto_adjust=False, timeout=TIMEOUT_SECONDS)
        except YFRateLimitError as exc:
            raise SourceDown("trop de demandes") from exc
        if frame.empty:
            # yfinance ne distingue pas une panne d'un symbole inconnu ; seule la panne fait attendre.
            if time.monotonic() - began >= TIMEOUT_SECONDS / 2:
                raise SourceDown("pas de réponse")
            raise DataError("no_data", symbol=symbol)
        rows = [(stamp.date(), float(opened) if opened and math.isfinite(opened) else None, float(closed))
                for stamp, opened, closed in zip(frame.index, frame["Open"], frame["Close"])
                if closed and math.isfinite(closed)]
        # La colonne « Stock Splits » avance à la séance précédente une division d'un jour sans cotation. Les dates
        # exactes sont dans la même réponse ; Ticker.splits, public, téléchargerait tout l'historique une deuxième fois.
        splits = [(stamp.date(), Fraction(ratio).limit_denominator(1_000_000) if math.isfinite(ratio) else None)
                  for stamp, ratio in ticker._price_history._splits.items()]  # 0,3333… → 1/3
        return Daily(ticker.get_history_metadata().get("currency"), rows, splits,
                     datetime.now(frame.index.tz).date())


source: Source | None = None if os.environ.get("TERMINAL_DATA", "auto").lower() == "mock" else Yahoo()


@dataclass(frozen=True)
class Price:
    day: date  # séance du cours
    open: Decimal | None
    close: Decimal
    currency: str | None  # GBP, jamais des pence ; None si la source ne la dit pas, comme pour beaucoup d'indices
    latest: bool = False  # le dernier cours connu : peut encore changer


@dataclass(frozen=True)
class _Series:
    currency: str | None
    points: list[list[str | None]]  # jour, ouverture, clôture : en texte, plus léger que des Decimal
    days: list[str]
    split_days: list[str]  # celles d'après `traded_from` seulement
    factors: list[Fraction]  # factors[i] : produit des divisions à partir de la i-ème
    traded_from: str  # avant ce jour, le cours échangé est inconnu
    adjusted_from: str  # avant ce jour, la série ajustée n'est pas continue avec la suite
    unfinished: str  # premier jour dont le cours n'était pas une clôture au moment du téléchargement

    def first(self, adjusted: bool) -> int:
        return bisect_left(self.days, self.adjusted_from if adjusted else self.traded_from)

    def price(self, i: int, adjusted: bool, asked: str) -> Price:
        """Cours de la i-ème séance, dans les actions du jour `asked`."""
        day, opened, closed = self.points[i]
        factor = Fraction(1) if adjusted else self.factors[bisect_right(self.split_days, asked)]
        return Price(date.fromisoformat(day), None if opened is None else _times(opened, factor),
                     _times(closed, factor), self.currency, asked >= self.unfinished)


_memory: dict[str, tuple[float, _Series | None]] = {}  # nom du cache → (à relire après, cours)
_guard = threading.Lock()
# Un symbole n'est téléchargé qu'une fois à la fois, et il n'y a jamais plus de PARALLEL téléchargements.
_locks = [threading.Lock() for _ in range(PARALLEL)]
_down_until = 0.0


def close(symbol: str, day: date, *, adjusted: bool = False, max_age: timedelta = MAX_AGE) -> Price | None:
    """Cours de ce jour-là, ou du dernier jour coté avant ; None s'il manque ou s'il a plus de `max_age`.

    Il correspond à une action de `day`, comme les quantités du registre. Si une division a eu lieu depuis la dernière
    séance, c'est donc le cours de cette séance ramené aux nouvelles actions, et non celui affiché ce jour-là.

    Exception : une division que Yahoo n'annonçait pas encore au téléchargement, vieux de 6 heures, ou de 7 jours
    si la source est en panne. Rien ne la signale ici. Si `latest` est vrai et que le registre a une division après
    `Price.day` et jusqu'à `day`, l'appelant doit donc traiter le cours comme manquant. Un cours ramené aux nouvelles
    actions n'est jamais `latest`.
    """
    oldest = day - max_age
    series = _series(symbol, oldest)
    if series is None:
        return None
    i = bisect_right(series.days, day.isoformat()) - 1
    if i < series.first(adjusted) or series.days[i] < oldest.isoformat():
        return None
    return series.price(i, adjusted, day.isoformat())


def history(symbol: str, start: date, *, adjusted: bool = False) -> list[Price] | None:
    """Journées finies depuis `start`, de la plus ancienne à la plus récente ; None si les cours manquent.

    Les jours d'avant une division douteuse n'y sont pas : la liste peut donc commencer après `start`.
    """
    series = _series(symbol, start)
    if series is None:
        return None
    first = max(bisect_left(series.days, start.isoformat()), series.first(adjusted))
    end = bisect_left(series.days, series.unfinished)
    return [series.price(i, adjusted, series.days[i]) for i in range(first, end)]


def currency(symbol: str) -> str | None:
    """Monnaie des cours récents ; None si elle est inconnue, comme pour beaucoup d'indices.

    Pour un cours précis : `Price.currency`.
    """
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
            # Si la source ne répond pas, la dernière version sert encore ; `max_age` écarte ce qui est trop vieux.
            series = _parse(macro.disk_cached(name, lambda: download(symbol, first)))
            seconds = MEMORY_SECONDS
        except Exception as exc:
            log.warning("Cours indisponibles : %s (%s)", symbol, type(exc).__name__)
            seconds = FAILURE_SECONDS  # et on garde les cours déjà en mémoire
        with _guard:
            _memory.pop(name, None)
            _memory[name] = (time.time() + seconds, series)
            size = sum(_points(known) for _, known in _memory.values())
            while size > MEMORY_POINTS and len(_memory) > 1:
                oldest = next(iter(_memory))  # le disque l'a encore
                size -= _points(_memory.pop(oldest)[1])
    return series


def _points(series: _Series | None) -> int:
    return 1 + (len(series.points) if series else 0)


def _delete_old_files() -> None:
    """Garde les fichiers de cours les plus récents, dans la limite de DISK_BYTES."""
    with _guard:
        size = 0
        files = [(path, path.stat()) for path in macro.CACHE_DIR.glob("prices_*.json")]
        for path, stat in sorted(files, key=lambda file: file[1].st_mtime, reverse=True):
            size += stat.st_size
            if size > DISK_BYTES:
                path.unlink()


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
    _delete_old_files()
    currency, unit = MINOR_UNITS.get(found.currency, (found.currency, 1))

    def text(value: float | None) -> str | None:
        return None if value is None else format(_round(value) / unit, "f")

    return {"currency": currency, "unfinished": found.today.isoformat(),
            "points": [[day.isoformat(), text(opened), text(closed)] for day, opened, closed in found.rows],
            "splits": [[day.isoformat(), str(ratio or 0)] for day, ratio in found.splits]}


def _parse(data: dict) -> _Series:
    points, days = data["points"], [day for day, _, _ in data["points"]]
    splits = sorted((day, Fraction(ratio)) for day, ratio in data["splits"])
    traded_from, adjusted_from = _reliable_from(points, days, splits)
    splits = [split for split in splits if split[0] > traded_from]
    factors = [Fraction(1)]
    for _, ratio in reversed(splits):
        factors.insert(0, factors[0] * ratio)
    return _Series(data["currency"], points, days, [day for day, _ in splits], factors, traded_from, adjusted_from,
                   data["unfinished"])


def _reliable_from(points: list, days: list[str], splits: list[tuple[str, Fraction]]) -> tuple[str, str]:
    """Premiers jours fiables des cours échangés et de la série ajustée ; "" si tout l'est.

    Une division est douteuse si son rapport est invraisemblable, si aucun cours ne la suit encore, ou si la série, qui
    devrait être continue, saute d'à peu près ce rapport, dans un sens ou dans l'autre : ses cours d'avant n'ont pas été
    ajustés, ou l'ont été deux fois.
    """
    traded = adjusted = ""
    low, high = PLAUSIBLE_RATIOS
    for day, ratio in splits:
        after = bisect_left(days, day)
        if after == 0:
            continue  # aucun cours avant
        if after == len(days) or not low <= ratio <= high:
            traded = max(traded, day)
        if ratio <= 0 or abs(math.log(ratio)) < math.log(CHECKED_RATIO):
            continue
        for i in range(max(1, after - JUMP_SESSIONS), min(len(days), after + JUMP_SESSIONS + 1)):
            before, now = float(points[i - 1][2]), float(points[i][2])
            if before > 0 and now > 0 and abs(math.log(now / before) / math.log(ratio)) >= JUMP_SHARE:
                traded, adjusted = max(traded, day, days[i]), max(adjusted, day, days[i])
    return traded, adjusted


def _round(value: float | Decimal) -> Decimal:
    """7 chiffres significatifs, la précision des cours de Yahoo : 186,39999389648438 est 186,4."""
    return Decimal(f"{value:.7g}")


def _times(value: str, factor: Fraction) -> Decimal:
    if factor == 1:
        return Decimal(value)
    return _round(Decimal(value) * factor.numerator / factor.denominator)
