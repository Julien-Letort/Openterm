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
import math
import random
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Callable

FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={id}&cosd={start}"
ECB_URL = "https://data-api.ecb.europa.eu/service/data/{key}?startPeriod={start}&format=csvdata"
YEARS = 10
CACHE_DIR = Path(__file__).resolve().parent / ".cache"
FRESH_SECONDS = 6 * 3600


@dataclass(frozen=True)
class Indicator:
    id: str
    name: str
    source: str          # "FRED" ou "BCE"
    series: str          # identifiant de la série à la source
    unit: str            # "%" ou "k" (milliers)
    transform: str = ""  # "" brut, "yoy" variation sur 12 mois, "yoy_q" sur 4 trimestres, "diff" variation
    resample: str = ""   # "M" : série quotidienne ramenée au dernier point du mois
    note: str = ""
    mock: tuple[float, float] = (2.0, 0.5)  # niveau et amplitude pour les données simulées


REGIONS: dict[str, dict] = {
    "US": {"label": "États-Unis", "indicators": [
        Indicator("cpi", "Inflation (IPC)", "FRED", "CPIAUCSL", "%", "yoy",
                  note="Prix à la consommation, sur 12 mois", mock=(3.0, 1.0)),
        Indicator("core", "Inflation sous-jacente", "FRED", "CPILFESL", "%", "yoy",
                  note="Hors alimentation et énergie, sur 12 mois", mock=(3.2, 0.8)),
        Indicator("pce", "PCE sous-jacent", "FRED", "PCEPILFE", "%", "yoy",
                  note="Indicateur d'inflation visé par la Fed (cible 2 %)", mock=(2.8, 0.6)),
        Indicator("unemp", "Chômage", "FRED", "UNRATE", "%",
                  note="Taux de chômage, données mensuelles", mock=(4.0, 0.4)),
        Indicator("nfp", "Créations d'emplois", "FRED", "PAYEMS", "k", "diff",
                  note="Emplois non agricoles, variation mensuelle en milliers", mock=(150, 80)),
        Indicator("gdp", "Croissance du PIB", "FRED", "A191RL1Q225SBEA", "%",
                  note="Trimestrielle, en rythme annualisé", mock=(2.2, 1.2)),
        Indicator("policy", "Taux de la Fed", "FRED", "DFEDTARU", "%", resample="M",
                  note="Borne haute de l'objectif des Fed funds", mock=(4.25, 0.3)),
        Indicator("10y", "Taux à 10 ans", "FRED", "DGS10", "%", resample="M",
                  note="Bons du Trésor à 10 ans, fin de mois", mock=(4.3, 0.3)),
    ]},
    "EU": {"label": "Zone euro", "indicators": [
        Indicator("cpi", "Inflation (IPCH)", "FRED", "CP0000EZ19M086NEST", "%", "yoy",
                  note="Prix à la consommation harmonisés, sur 12 mois", mock=(2.2, 0.6)),
        Indicator("core", "Inflation sous-jacente", "FRED", "00XEFDEZ19M086NEST", "%", "yoy",
                  note="Hors énergie, alimentation, alcool et tabac", mock=(2.5, 0.5)),
        Indicator("unemp", "Chômage", "BCE", "LFSI/M.I9.S.UNEHRT.TOTAL0.15_74.T", "%",
                  note="Taux de chômage des 15-74 ans, corrigé des variations saisonnières", mock=(6.4, 0.3)),
        Indicator("gdp", "Croissance du PIB", "FRED", "CLVMEURSCAB1GQEA19", "%", "yoy_q",
                  note="PIB en volume, sur 4 trimestres", mock=(1.0, 0.6)),
        Indicator("policy", "Taux de dépôt BCE", "FRED", "ECBDFR", "%", resample="M",
                  note="Taux de la facilité de dépôt, fin de mois", mock=(2.25, 0.3)),
        Indicator("10y", "Bund 10 ans", "FRED", "IRLTLT01DEM156N", "%",
                  note="Rendement de l'emprunt d'État allemand à 10 ans, moyenne mensuelle", mock=(2.6, 0.3)),
    ]},
    "FR": {"label": "France", "indicators": [
        Indicator("cpi", "Inflation (IPCH)", "FRED", "CP0000FRM086NEST", "%", "yoy",
                  note="Prix à la consommation harmonisés, sur 12 mois", mock=(1.5, 0.6)),
        Indicator("core", "Inflation sous-jacente", "FRED", "00XEFDFRM086NEST", "%", "yoy",
                  note="Hors énergie, alimentation, alcool et tabac", mock=(1.8, 0.5)),
        Indicator("unemp", "Chômage", "BCE", "LFSI/M.FR.S.UNEHRT.TOTAL0.15_74.T", "%",
                  note="Taux de chômage des 15-74 ans, corrigé des variations saisonnières", mock=(7.6, 0.4)),
        Indicator("gdp", "Croissance du PIB", "FRED", "CLVMNACSCAB1GQFR", "%", "yoy_q",
                  note="PIB en volume, sur 4 trimestres", mock=(0.9, 0.5)),
        Indicator("10y", "OAT 10 ans", "FRED", "IRLTLT01FRM156N", "%",
                  note="Rendement de l'emprunt d'État français à 10 ans, moyenne mensuelle", mock=(3.3, 0.3)),
        Indicator("spread", "Écart OAT - Bund", "CALC", "", "pb",
                  note="Prime de risque de la France face à l'Allemagne, en points de base", mock=(75, 15)),
    ]},
}

# Graphique comparatif des taux directeurs (même unité : une seule échelle).
POLICY = [("Fed (borne haute)", "DFEDTARU"), ("BCE (taux de dépôt)", "ECBDFR")]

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
        raise RuntimeError(f"série FRED vide : {series}")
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
        raise RuntimeError(f"série BCE vide : {key}")
    return sorted(out)


def _monthly_last(pts: Points) -> Points:
    by_month: dict[tuple[int, int], tuple[date, float]] = {}
    for d, v in pts:
        by_month[(d.year, d.month)] = (date(d.year, d.month, 1), v)
    return [by_month[k] for k in sorted(by_month)]


def _transform(ind: Indicator, pts: Points) -> Points:
    if ind.resample == "M":
        pts = _monthly_last(pts)
    if ind.transform == "diff":
        return [(d, v - pts[i - 1][1]) for i, (d, v) in enumerate(pts) if i > 0]
    if ind.transform in ("yoy", "yoy_q"):
        lag = 12 if ind.transform == "yoy" else 4
        return [(d, (v / pts[i - lag][1] - 1) * 100) for i, (d, v) in enumerate(pts) if i >= lag]
    return pts


def _summary(ind: Indicator, pts: Points) -> dict:
    cutoff = date.today() - timedelta(days=365 * YEARS)
    pts = [(d, v) for d, v in pts if d >= cutoff]
    last_d, last = pts[-1]
    prev = pts[-2] if len(pts) > 1 else None
    year_ago = next((p for p in reversed(pts) if p[0] <= last_d - timedelta(days=360)), None)
    return {
        "id": ind.id, "name": ind.name, "unit": ind.unit, "note": ind.note, "source": ind.source,
        "series": ind.series,
        "last": {"date": last_d.isoformat(), "value": last},
        "prev": prev and {"date": prev[0].isoformat(), "value": prev[1]},
        "yearAgo": year_ago and {"date": year_ago[0].isoformat(), "value": year_ago[1]},
        "points": [{"date": d.isoformat(), "value": round(v, 4)} for d, v in pts],
    }


def fetch_raw(ind: Indicator) -> Points:
    return fetch_fred(ind.series) if ind.source == "FRED" else fetch_ecb(ind.series)


def build_region(region: str, fetch=fetch_raw) -> dict:
    """Télécharge les séries d'une région en parallèle et les met en forme."""
    inds = REGIONS[region]["indicators"]
    real = [i for i in inds if i.source != "CALC"]
    with ThreadPoolExecutor(max_workers=6) as pool:
        raw = dict(zip([i.id for i in real], pool.map(fetch, real)))
    out = []
    for ind in inds:
        if ind.id == "spread":  # OAT - Bund, calculé à partir de deux séries
            bund = dict(_transform(ind, fetch(Indicator("", "", "FRED", "IRLTLT01DEM156N", "%"))))
            pts = [(d, (v - bund[d]) * 100) for d, v in raw["10y"] if d in bund]
        else:
            pts = _transform(ind, raw[ind.id])
        if pts:
            out.append(_summary(ind, pts))
    return {"region": region, "label": REGIONS[region]["label"], "indicators": out}


def build_policy(fetch_series=fetch_fred) -> dict:
    series = []
    cutoff = date.today() - timedelta(days=365 * YEARS)
    for label, sid in POLICY:
        pts = [(d, v) for d, v in fetch_series(sid) if d >= cutoff]
        # Taux directeurs : on ne garde que les changements (graphique en escalier léger).
        kept = [p for i, p in enumerate(pts) if i == 0 or p[1] != pts[i - 1][1]]
        if pts and kept[-1] != pts[-1]:
            kept.append(pts[-1])
        series.append({"name": label, "series": sid,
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
    return {"region": region, "label": REGIONS[region]["label"],
            "indicators": [_summary(i, mock_points(i)) for i in inds]}


def mock_policy() -> dict:
    out = []
    for (label, sid), (lvl, amp) in zip(POLICY, [(4.25, 1.5), (2.25, 1.5)]):
        ind = Indicator("policy", label, "FRED", sid, "%", mock=(lvl, amp))
        out.append({"name": label, "series": sid,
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
        except (ValueError, KeyError):
            stale = None
    try:
        data = build()
    except Exception:
        if stale:
            return stale["data"]
        raise
    CACHE_DIR.mkdir(exist_ok=True)
    path.write_text(json.dumps({"saved": time.time(), "data": data}), encoding="utf-8")
    return data
