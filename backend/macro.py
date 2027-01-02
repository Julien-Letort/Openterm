"""Indicateurs macroéconomiques : États-Unis, zone euro, France.

Sources officielles, gratuites et sans clé :
- FRED (Réserve fédérale de Saint-Louis) : séries américaines, et indices Eurostat repris par FRED ;
- BCE : chômage zone euro et France (plus à jour que FRED pour ces séries).

Chaque indicateur est ramené à une série mensuelle ou trimestrielle de 10 ans,
avec la dernière valeur, la précédente et celle d'il y a un an.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import math
import random
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Callable

from errors import DataError

FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={id}&cosd={start}"
ECB_URL = "https://data-api.ecb.europa.eu/service/data/{key}?startPeriod={start}&format=csvdata"
YEARS = 10
log = logging.getLogger(__name__)

CACHE_DIR = Path(__file__).resolve().parent / ".cache"
FRESH_SECONDS = 6 * 3600
RETRY_SECONDS = 600  # nouvel essai quand une série manque


@dataclass(frozen=True)
class Indicator:
    id: str
    source: str          # "FRED", "ECB" ou "CALC" (calculé ici)
    series: str          # identifiant de la série à la source
    unit: str            # "%" ou "k" (milliers)
    transform: str = ""  # "" brut, "yoy" variation sur 12 mois, "yoy_q" sur 4 trimestres, "diff" variation
    resample: str = ""   # "M" : série quotidienne ramenée au dernier point du mois
    mock: tuple[float, float] = (2.0, 0.5)  # niveau et amplitude pour les données simulées


# Noms et notes : clés « macro.RÉGION.id » de frontend/src/locales/.
REGIONS: dict[str, dict] = {
    "US": {"indicators": [
        Indicator("cpi", "FRED", "CPIAUCSL", "%", "yoy", mock=(3.0, 1.0)),
        Indicator("core", "FRED", "CPILFESL", "%", "yoy", mock=(3.2, 0.8)),
        Indicator("pce", "FRED", "PCEPILFE", "%", "yoy", mock=(2.8, 0.6)),
        Indicator("unemp", "FRED", "UNRATE", "%", mock=(4.0, 0.4)),
        Indicator("nfp", "FRED", "PAYEMS", "k", "diff", mock=(150, 80)),
        Indicator("gdp", "FRED", "A191RL1Q225SBEA", "%", mock=(2.2, 1.2)),
        Indicator("policy", "FRED", "DFEDTARU", "%", resample="M", mock=(4.25, 0.3)),
        Indicator("10y", "FRED", "DGS10", "%", resample="M", mock=(4.3, 0.3)),
    ]},
    "EU": {"indicators": [
        Indicator("cpi", "FRED", "CP0000EZ19M086NEST", "%", "yoy", mock=(2.2, 0.6)),
        Indicator("core", "FRED", "00XEFDEZ19M086NEST", "%", "yoy", mock=(2.5, 0.5)),
        Indicator("unemp", "ECB", "LFSI/M.I9.S.UNEHRT.TOTAL0.15_74.T", "%", mock=(6.4, 0.3)),
        Indicator("gdp", "FRED", "CLVMEURSCAB1GQEA19", "%", "yoy_q", mock=(1.0, 0.6)),
        Indicator("policy", "FRED", "ECBDFR", "%", resample="M", mock=(2.25, 0.3)),
        Indicator("10y", "FRED", "IRLTLT01DEM156N", "%", mock=(2.6, 0.3)),
    ]},
    "FR": {"indicators": [
        Indicator("cpi", "FRED", "CP0000FRM086NEST", "%", "yoy", mock=(1.5, 0.6)),
        Indicator("core", "FRED", "00XEFDFRM086NEST", "%", "yoy", mock=(1.8, 0.5)),
        Indicator("unemp", "ECB", "LFSI/M.FR.S.UNEHRT.TOTAL0.15_74.T", "%", mock=(7.6, 0.4)),
        Indicator("gdp", "FRED", "CLVMNACSCAB1GQFR", "%", "yoy_q", mock=(0.9, 0.5)),
        Indicator("10y", "FRED", "IRLTLT01FRM156N", "%", mock=(3.3, 0.3)),
        Indicator("spread", "CALC", "", "pb", mock=(75, 15)),
    ]},
}

# Graphique comparatif des taux directeurs (même unité : une seule échelle).
# Fed (borne haute) et BCE (taux de dépôt).
POLICY = ["DFEDTARU", "ECBDFR"]

Points = list[tuple[date, float]]


def _get(url: str) -> str:
    import requests  # installé avec yfinance

    # Pas d'en-tête User-Agent personnalisé : FRED laisse sans réponse les clients qu'il ne connaît pas.
    r = requests.get(url, timeout=40)
    r.raise_for_status()
    return r.text


def _start(extra_years: int = 1) -> date:
    # Un an de plus que l'affichage, pour calculer les variations sur 12 mois.
    return date.today() - timedelta(days=365 * (YEARS + extra_years))


def fetch_fred(series: str) -> Points:
    text = _get(FRED_URL.format(id=series, start=_start().isoformat()))
    rows = csv.reader(io.StringIO(text))
    next(rows, None)
    out = []
    for row in rows:
        if len(row) >= 2 and row[1] not in ("", "."):
            out.append((date.fromisoformat(row[0]), float(row[1])))
    if not out:
        raise DataError("empty_series", series=series)
    return out


def fetch_ecb(key: str) -> Points:
    text = _get(ECB_URL.format(key=key, start=_start().strftime("%Y-%m")))
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        if not row.get("OBS_VALUE"):
            continue
        p = row["TIME_PERIOD"]  # 2026-10 ou 2026-Q3
        if "Q" in p:
            y, q = p.split("-Q")
            d = date(int(y), 3 * int(q) - 2, 1)
        else:
            d = date.fromisoformat(p + "-01") if len(p) == 7 else date.fromisoformat(p)
        out.append((d, float(row["OBS_VALUE"])))
    if not out:
        raise DataError("empty_series", series=key)
    return sorted(out)


def _monthly_last(pts: Points) -> Points:
    by_month: dict[tuple[int, int], tuple[date, float]] = {}
    for d, v in pts:
        by_month[(d.year, d.month)] = (date(d.year, d.month, 1), v)
    return [by_month[k] for k in sorted(by_month)]


def _transform(ind: Indicator, pts: Points) -> Points:
    if ind.resample == "M":
        pts = _monthly_last(pts)
    # On compare des mois du calendrier, pas des rangs : il manque parfois un mois dans une série.
    # Sans point de comparaison, on n'affiche pas de valeur.
    by_month = {(d.year, d.month): v for d, v in pts}
    if ind.transform == "diff":
        before = [(d, v, by_month.get((d.year, d.month - 1) if d.month > 1 else (d.year - 1, 12))) for d, v in pts]
        return [(d, v - ref) for d, v, ref in before if ref is not None]
    if ind.transform in ("yoy", "yoy_q"):
        before = [(d, v, by_month.get((d.year - 1, d.month))) for d, v in pts]
        return [(d, (v / ref - 1) * 100) for d, v, ref in before if ref]
    return pts


def _summary(ind: Indicator, pts: Points) -> dict:
    cutoff = date.today() - timedelta(days=365 * YEARS)
    pts = [(d, v) for d, v in pts if d >= cutoff]
    if not pts:
        raise DataError("no_recent_data", series=ind.series or ind.id)
    last_d, last = pts[-1]
    prev = pts[-2] if len(pts) > 1 else None
    year_ago = next((p for p in reversed(pts) if 360 <= (last_d - p[0]).days <= 380), None)
    return {
        "id": ind.id, "unit": ind.unit, "source": ind.source,
        "series": ind.series,
        "last": {"date": last_d.isoformat(), "value": last},
        "prev": prev and {"date": prev[0].isoformat(), "value": prev[1]},
        "yearAgo": year_ago and {"date": year_ago[0].isoformat(), "value": year_ago[1]},
        "points": [{"date": d.isoformat(), "value": round(v, 4)} for d, v in pts],
    }


def fetch_raw(ind: Indicator) -> Points:
    return fetch_fred(ind.series) if ind.source == "FRED" else fetch_ecb(ind.series)


BUND = Indicator("bund", "FRED", "IRLTLT01DEM156N", "%")


def build_region(region: str, fetch=fetch_raw) -> dict:
    """Télécharge les séries d'une région en parallèle et les met en forme.

    Une série en panne n'empêche pas d'afficher les autres : elle est signalée dans « missing ».
    """
    inds = REGIONS[region]["indicators"]
    real = [i for i in inds if i.source != "CALC"]
    if len(real) < len(inds):  # l'écart OAT - Bund a aussi besoin du taux allemand
        real.append(BUND)

    def attempt(ind: Indicator) -> Points | Exception:
        try:
            return fetch(ind)
        except Exception as exc:
            return exc

    with ThreadPoolExecutor(max_workers=6) as pool:
        raw = dict(zip([i.id for i in real], pool.map(attempt, real)))

    def points(key: str) -> Points:
        if isinstance(raw[key], Exception):
            raise raw[key]
        return raw[key]

    out, missing = [], []
    for ind in inds:
        try:
            if ind.id == "spread":  # OAT - Bund, calculé à partir de deux séries
                bund = dict(points("bund"))
                pts = [(d, (v - bund[d]) * 100) for d, v in points("10y") if d in bund]
            else:
                pts = _transform(ind, points(ind.id))
            out.append(_summary(ind, pts))
        except Exception as exc:
            log.warning("indicateur indisponible : %s %s (%s)", region, ind.id, exc)
            missing.append({"id": ind.id})
    if not out:
        raise DataError("no_indicators", region=region)
    return {"region": region, "indicators": out, "missing": missing}


def fill_missing(data: dict, previous: dict) -> dict:
    """Remplace les indicateurs manquants par leur dernière version connue."""
    found = {i["id"]: i for i in previous.get("indicators", [])}
    found.update({i["id"]: i for i in data["indicators"]})
    order = [i.id for i in REGIONS[data["region"]]["indicators"]]
    return {**data, "indicators": [found[i] for i in order if i in found],
            "missing": [m for m in data["missing"] if m["id"] not in found]}


def build_policy(fetch_series=fetch_fred) -> dict:
    series = []
    cutoff = date.today() - timedelta(days=365 * YEARS)
    for sid in POLICY:
        pts = [(d, v) for d, v in fetch_series(sid) if d >= cutoff]
        # Taux directeurs : on ne garde que les changements (graphique en escalier léger).
        kept = [p for i, p in enumerate(pts) if i == 0 or p[1] != pts[i - 1][1]]
        if pts and kept[-1] != pts[-1]:
            kept.append(pts[-1])
        series.append({"series": sid,
                       "points": [{"date": d.isoformat(), "value": v} for d, v in kept]})
    return {"series": series}


# --------------------------------------------------------------------------- simulé

def mock_points(ind: Indicator) -> Points:
    """Série plausible : cycle lent plus bruit, de fréquence mensuelle ou trimestrielle."""
    rng = random.Random(ind.series or ind.id)
    level, amp = ind.mock
    quarterly = ind.transform == "yoy_q" or ind.series == "A191RL1Q225SBEA"
    step = 3 if quarterly else 1
    out = []
    d = date.today().replace(day=1)
    months = 12 * YEARS
    for i in range(months, -1, -step):
        m = (d.month - 1 - i) % 12 + 1
        y = d.year + (d.month - 1 - i) // 12
        v = level + amp * math.sin(i / 18) + rng.gauss(0, amp / 5)
        if ind.id == "policy":
            v = round(v * 4) / 4  # paliers de 25 pb
        out.append((date(y, m, 1), v))
    return out


def mock_region(region: str) -> dict:
    inds = REGIONS[region]["indicators"]
    return {"region": region,
            "indicators": [_summary(i, mock_points(i)) for i in inds]}


def mock_policy() -> dict:
    out = []
    for sid, (lvl, amp) in zip(POLICY, [(4.25, 1.5), (2.25, 1.5)]):
        ind = Indicator("policy", "FRED", sid, "%", mock=(lvl, amp))
        out.append({"series": sid,
                    "points": [{"date": d.isoformat(), "value": v} for d, v in mock_points(ind)]})
    return {"series": out}


# --------------------------------------------------------------------------- cache disque

def disk_cached(name: str, build: Callable[[], dict]) -> dict:
    """Données macro gardées sur disque : téléchargées au plus toutes les 6 heures.

    Elles bougent une fois par mois et leur téléchargement prend 10 à 20 s ;
    si la source ne répond pas, on ressert la dernière version réelle connue.
    """
    path = CACHE_DIR / f"{name}.json"
    stale = None
    if path.exists():
        try:
            stale = json.loads(path.read_text(encoding="utf-8"))
            if time.time() - stale["saved"] < FRESH_SECONDS:
                return stale["data"]
        except (OSError, ValueError, KeyError):  # OSError : fichier supprimé entre-temps
            stale = None
    try:
        data = build()
    except Exception:
        if stale:
            return stale["data"]
        raise
    saved = time.time()
    if data.get("missing"):
        saved -= FRESH_SECONDS - RETRY_SECONDS
        if stale:
            data = fill_missing(data, stale["data"])
    CACHE_DIR.mkdir(exist_ok=True)
    path.write_text(json.dumps({"saved": saved, "data": data}), encoding="utf-8")
    return data
