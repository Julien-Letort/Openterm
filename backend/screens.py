"""Écrans par classe d'actifs, courbe des taux et comparaison de titres.

Ce module ne dépend d'aucun fournisseur : app.py lui passe des séries de clôtures
(Yahoo ou simulées) et il calcule les performances, la matrice des devises, etc.
Seule la courbe des taux va chercher elle-même ses données officielles
(Trésor américain, Banque centrale européenne).
"""

from __future__ import annotations

import csv
import io
import math
import random
from datetime import date, datetime, timedelta
from typing import Iterable

from errors import DataError

# --------------------------------------------------------------------------- écrans

# Chaque écran : liste de groupes (code, [(symbole, nom affiché)]). Un nom à None est traduit par l'interface :
# clé « name.SYMBOLE » de frontend/src/locales/. Titres : « screen.ÉCRAN » et « group.CODE ».
SCREENS: dict[str, dict] = {
    "EQ": {
        "groups": [
            ("americas", [("^GSPC", "S&P 500"), ("^IXIC", "Nasdaq Comp"), ("^DJI", "Dow Jones"),
                           ("^RUT", "Russell 2000"), ("^GSPTSE", "S&P/TSX"), ("^BVSP", "Bovespa")]),
            ("europe", [("^STOXX50E", "Euro Stoxx 50"), ("^FCHI", "CAC 40"), ("^GDAXI", "DAX"),
                        ("^FTSE", "FTSE 100"), ("FTSEMIB.MI", "FTSE MIB"), ("^IBEX", "IBEX 35"),
                        ("^SSMI", "SMI"), ("^AEX", "AEX")]),
            ("asia", [("^N225", "Nikkei 225"), ("^HSI", "Hang Seng"), ("000001.SS", "Shanghai Comp"),
                      ("^KS11", "KOSPI"), ("^BSESN", "Sensex"), ("^AXJO", "ASX 200")]),
        ],
        # Carte de chaleur : secteurs du S&P 500 (fonds indiciels sectoriels SPDR).
        "heatmap": ("sp500_sectors", [
            ("XLK", None), ("XLF", None), ("XLV", None), ("XLY", None),
            ("XLC", None), ("XLI", None), ("XLP", None), ("XLE", None),
            ("XLU", None), ("XLRE", None), ("XLB", None),
        ]),
    },
    "FX": {
        "groups": [
            ("majors", [("EURUSD=X", "EUR/USD"), ("GBPUSD=X", "GBP/USD"), ("USDJPY=X", "USD/JPY"),
                             ("USDCHF=X", "USD/CHF"), ("AUDUSD=X", "AUD/USD"), ("USDCAD=X", "USD/CAD"),
                             ("NZDUSD=X", "NZD/USD"), ("USDCNY=X", "USD/CNY")]),
            ("eur_crosses", [("EURGBP=X", "EUR/GBP"), ("EURJPY=X", "EUR/JPY"), ("EURCHF=X", "EUR/CHF"),
                              ("EURCAD=X", "EUR/CAD")]),
            ("dollar_index", [("DX-Y.NYB", "Dollar Index")]),
        ],
    },
    "CMDTY": {
        "groups": [
            ("energy", [("CL=F", None), ("BZ=F", None), ("NG=F", None),
                         ("RB=F", None), ("HO=F", None)]),
            ("precious_metals", [("GC=F", None), ("SI=F", None), ("PL=F", None), ("PA=F", "Palladium")]),
            ("industrial_metals", [("HG=F", None), ("ALI=F", None)]),
            ("agriculture", [("ZW=F", None), ("ZC=F", None), ("ZS=F", None), ("KC=F", None),
                           ("SB=F", None), ("CC=F", None), ("CT=F", None)]),
        ],
    },
    "CRYPTO": {
        "groups": [
            ("main", [("BTC-USD", "Bitcoin"), ("ETH-USD", "Ethereum"), ("SOL-USD", "Solana"),
                            ("XRP-USD", "XRP"), ("BNB-USD", "BNB"), ("ADA-USD", "Cardano"),
                            ("DOGE-USD", "Dogecoin"), ("AVAX-USD", "Avalanche"), ("LINK-USD", "Chainlink"),
                            ("DOT-USD", "Polkadot")]),
        ],
    },
    "VOL": {
        "groups": [
            ("us_equities", [("^VIX9D", None), ("^VIX", None), ("^VIX3M", None),
                                     ("^VIX6M", None)]),
            ("other_markets", [("^VXN", "Nasdaq 100 (VXN)"), ("^VXEEM", None),
                                ("^OVX", None), ("^GVZ", None), ("^MOVE", None)]),
            ("vol_of_vol", [("^VVIX", "VVIX")]),
        ],
    },
}

# Courbe du VIX : volatilité implicite du S&P 500 attendue à différents horizons.
VIX_TERM = [(9, "^VIX9D"), (30, "^VIX"), (91, "^VIX3M"), (182, "^VIX6M")]

# Devises de la matrice : valeur d'une unité en USD = cotation (ou son inverse).
FX_MATRIX = [("USD", None, False), ("EUR", "EURUSD=X", False), ("GBP", "GBPUSD=X", False),
             ("JPY", "USDJPY=X", True), ("CHF", "USDCHF=X", True), ("CAD", "USDCAD=X", True),
             ("AUD", "AUDUSD=X", False), ("CNY", "USDCNY=X", True)]

# Prix de départ des données simulées (ordre de grandeur réaliste).
MOCK_BASES: dict[str, float] = {
    "^RUT": 2300, "^GSPTSE": 25000, "^BVSP": 128000, "FTSEMIB.MI": 34000, "^IBEX": 11800,
    "^SSMI": 11700, "^AEX": 900, "^HSI": 20000, "000001.SS": 3300, "^KS11": 2500, "^BSESN": 80000,
    "^AXJO": 8300, "XLK": 235, "XLF": 50, "XLV": 145, "XLY": 220, "XLC": 100, "XLI": 135, "XLP": 80,
    "XLE": 90, "XLU": 78, "XLRE": 42, "XLB": 88, "AUDUSD=X": 0.65, "USDCAD=X": 1.38, "NZDUSD=X": 0.59,
    "USDCNY=X": 7.2, "EURGBP=X": 0.84, "EURJPY=X": 160, "EURCHF=X": 0.94, "EURCAD=X": 1.5,
    "DX-Y.NYB": 104, "NG=F": 3.2, "RB=F": 2.0, "HO=F": 2.3, "SI=F": 31, "PL=F": 950, "PA=F": 1000,
    "ALI=F": 2600, "ZW=F": 540, "ZC=F": 430, "ZS=F": 990, "KC=F": 320, "SB=F": 20, "CC=F": 9000,
    "CT=F": 70, "^VIX": 18, "^VIX9D": 17, "^VIX3M": 19.5, "^VIX6M": 20.5, "^VXN": 22, "^VXEEM": 21,
    "^OVX": 33, "^GVZ": 17, "^MOVE": 95, "^VVIX": 95, "SOL-USD": 220, "XRP-USD": 2.3, "BNB-USD": 700, "ADA-USD": 1.0, "DOGE-USD": 0.38,
    "AVAX-USD": 45, "LINK-USD": 24, "DOT-USD": 8.5,
}

Series = list[tuple[date, float]]


def screen_symbols(name: str) -> list[str]:
    spec = SCREENS[name]
    syms = [s for _, items in spec["groups"] for s, _ in items]
    if "heatmap" in spec:
        syms += [s for s, _ in spec["heatmap"][1]]
    if name == "FX":
        syms += [s for _, s, _ in FX_MATRIX if s and s not in syms]
    return syms


def _close_at(series: Series, target: date) -> float | None:
    """Dernière clôture à la date cible ou avant."""
    best = None
    for d, c in series:
        if d <= target:
            best = c
        else:
            break
    return best


def _pct(now: float, then: float | None) -> float | None:
    if then is None or then == 0:
        return None
    return (now / then - 1) * 100


def metrics(series: Series) -> dict | None:
    """Dernier cours et performances 1J, 1S, 1M, YTD, 1A, plus une mini-courbe sur 3 mois."""
    series = [(d, c) for d, c in series if c is not None and not math.isnan(c)]
    if len(series) < 2:
        return None
    last_d, last = series[-1]
    return {
        "price": last,
        "d1": _pct(last, series[-2][1]),
        "w1": _pct(last, _close_at(series, last_d - timedelta(days=7))),
        "m1": _pct(last, _close_at(series, last_d - timedelta(days=30))),
        "ytd": _pct(last, _close_at(series, date(last_d.year - 1, 12, 31))),
        "y1": _pct(last, _close_at(series, last_d - timedelta(days=365))),
        "spark": [round(c, 6) for _, c in series[-66:]],
        "date": last_d.isoformat(),
    }


def build_screen(name: str, closes: dict[str, Series]) -> dict:
    spec = SCREENS[name]

    def rows(items: Iterable[tuple[str, str | None]]) -> list[dict]:
        out = []
        for sym, label in items:
            m = metrics(closes.get(sym, []))
            out.append({"symbol": sym, "name": label or sym, **(m or {"price": None})})
        return out

    result: dict = {"name": name,
                    "groups": [{"name": g, "rows": rows(items)} for g, items in spec["groups"]]}
    if "heatmap" in spec:
        title, items = spec["heatmap"]
        result["heatmap"] = {"name": title, "rows": rows(items)}
    if name == "FX":
        result["matrix"] = fx_matrix(closes)
    if name == "VOL":
        result["term"] = vix_term(closes)
    return result


def vix_term(closes: dict[str, Series]) -> list[dict]:
    """Courbe du VIX aujourd'hui et il y a un mois. Croissante (contango) = marché calme ;
    décroissante (backwardation) = tension à court terme."""
    out = []
    for days, sym in VIX_TERM:
        s = closes.get(sym, [])
        if not s:
            continue
        last_d, last = s[-1]
        out.append({"days": days, "symbol": sym, "now": last,
                    "m1": _close_at(s, last_d - timedelta(days=30))})
    return out


def fx_matrix(closes: dict[str, Series]) -> dict:
    """Matrice des taux croisés : ligne = devise de base, colonne = devise de cotation."""
    def usd_value(sym: str | None, inverse: bool, idx: int) -> float | None:
        if sym is None:
            return 1.0
        s = closes.get(sym, [])
        if len(s) < 2:
            return None
        v = s[idx][1]
        return 1 / v if inverse else v

    codes = [c for c, _, _ in FX_MATRIX]
    now = [usd_value(s, inv, -1) for _, s, inv in FX_MATRIX]
    prev = [usd_value(s, inv, -2) for _, s, inv in FX_MATRIX]
    rate, change = [], []
    for i in range(len(codes)):
        rate_row, chg_row = [], []
        for j in range(len(codes)):
            if i == j or None in (now[i], now[j], prev[i], prev[j]):
                rate_row.append(None)
                chg_row.append(None)
                continue
            r_now = now[i] / now[j]
            r_prev = prev[i] / prev[j]
            rate_row.append(r_now)
            chg_row.append((r_now / r_prev - 1) * 100)
        rate.append(rate_row)
        change.append(chg_row)
    return {"currencies": codes, "rate": rate, "change": change}


# --------------------------------------------------------------------------- comparaison

def compare(histories: dict[str, list[dict]], names: dict[str, str]) -> list[dict]:
    """Performance en % depuis le premier point de la période, pour chaque titre."""
    out = []
    for sym, candles in histories.items():
        pts = [c for c in candles if c.get("close")]
        if not pts:
            out.append({"symbol": sym, "name": names.get(sym, sym), "points": []})
            continue
        base = pts[0]["close"]
        out.append({
            "symbol": sym,
            "name": names.get(sym, sym),
            "points": [{"time": c["time"], "value": (c["close"] / base - 1) * 100} for c in pts],
        })
    return out


# --------------------------------------------------------------------------- courbe des taux

US_TENORS = [("1M", "1 Mo", 1 / 12), ("2M", "2 Mo", 2 / 12), ("3M", "3 Mo", 0.25), ("4M", "4 Mo", 4 / 12),
             ("6M", "6 Mo", 0.5), ("1Y", "1 Yr", 1), ("2Y", "2 Yr", 2), ("3Y", "3 Yr", 3), ("5Y", "5 Yr", 5),
             ("7Y", "7 Yr", 7), ("10Y", "10 Yr", 10), ("20Y", "20 Yr", 20), ("30Y", "30 Yr", 30)]
EU_TENORS = [("3M", "SR_3M", 0.25), ("6M", "SR_6M", 0.5), ("1Y", "SR_1Y", 1), ("2Y", "SR_2Y", 2),
             ("3Y", "SR_3Y", 3), ("5Y", "SR_5Y", 5), ("7Y", "SR_7Y", 7), ("10Y", "SR_10Y", 10),
             ("15Y", "SR_15Y", 15), ("20Y", "SR_20Y", 20), ("30Y", "SR_30Y", 30)]

REGIONS = {
    "US": {"source": "US_TREASURY", "tenors": US_TENORS},
    "EU": {"source": "ECB", "tenors": EU_TENORS},
}

TREASURY_URL = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
                "daily-treasury-rates.csv/{y}/all?type=daily_treasury_yield_curve"
                "&field_tdr_date_value={y}&page&_format=csv")
ECB_URL = ("https://data-api.ecb.europa.eu/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.{keys}"
           "?startPeriod={start}&format=csvdata")

History = dict[date, dict[str, float]]  # date -> {maturité: taux}


def _get(url: str) -> str:
    import requests  # installé avec yfinance

    r = requests.get(url, timeout=15, headers={"User-Agent": "OpenTerm/1.0"})
    r.raise_for_status()
    return r.text


def fetch_us_history(today: date | None = None) -> History:
    today = today or date.today()
    hist: History = {}
    for y in (today.year - 1, today.year):
        text = _get(TREASURY_URL.format(y=y))
        for row in csv.DictReader(io.StringIO(text)):
            d = datetime.strptime(row["Date"], "%m/%d/%Y").date()
            hist[d] = {t: float(row[col]) for t, col, _ in US_TENORS if row.get(col)}
    if not hist:
        raise DataError("empty_curve", region="US")
    return hist


def fetch_eu_history(today: date | None = None) -> History:
    today = today or date.today()
    keys = "+".join(code for _, code, _ in EU_TENORS)
    text = _get(ECB_URL.format(keys=keys, start=(today - timedelta(days=400)).isoformat()))
    code_to_tenor = {code: t for t, code, _ in EU_TENORS}
    hist: History = {}
    for row in csv.DictReader(io.StringIO(text)):
        t = code_to_tenor.get(row.get("DATA_TYPE_FM", ""))
        if t and row.get("OBS_VALUE"):
            d = date.fromisoformat(row["TIME_PERIOD"])
            hist.setdefault(d, {})[t] = float(row["OBS_VALUE"])
    if not hist:
        raise DataError("empty_curve", region="EU")
    return hist


def mock_history(region: str) -> History:
    """Courbe simulée : forme de Nelson-Siegel qui dérive lentement."""
    rng = random.Random(region)
    level, slope, curv = (4.6, -0.4, 0.6) if region == "US" else (3.0, -0.8, 0.9)
    hist: History = {}
    d = date.today() - timedelta(days=400)
    while d <= date.today():
        level += rng.gauss(0, 0.02)
        slope += rng.gauss(0, 0.02)
        if d.weekday() < 5:
            pts = {}
            for t, _, years in REGIONS[region]["tenors"]:
                x = years / 2.0
                f = (1 - math.exp(-x)) / x
                pts[t] = level + slope * f + curv * (f - math.exp(-x))
            hist[d] = pts
        d += timedelta(days=1)
    return hist


def build_curve(region: str, hist: History, source: str) -> dict:
    """Courbe du jour, il y a 1 mois et il y a 1 an, avec écarts en points de base."""
    dates = sorted(hist)
    last = dates[-1]

    def on_or_before(target: date) -> date | None:
        cands = [d for d in dates if d <= target]
        return cands[-1] if cands else None

    snaps = [("now", last), ("m1", on_or_before(last - timedelta(days=30))),
             ("y1", on_or_before(last - timedelta(days=365)))]
    tenors = REGIONS[region]["tenors"]
    curves = []
    for snap, d in snaps:
        if d is None:
            continue
        curves.append({"id": snap, "date": d.isoformat(),
                       "points": [{"tenor": t, "years": y, "value": hist[d].get(t)} for t, _, y in tenors]})

    now = hist[last]

    def spread(a: str, b: str, d: date | None = last) -> float | None:
        if d is None or a not in hist[d] or b not in hist[d]:
            return None
        return (hist[d][b] - hist[d][a]) * 100

    short = "3M"
    spreads = [
        {"name": "2Y - 10Y", "now": spread("2Y", "10Y"), "m1": spread("2Y", "10Y", snaps[1][1]),
         "y1": spread("2Y", "10Y", snaps[2][1])},
        {"name": f"{short} - 10Y", "now": spread(short, "10Y"), "m1": spread(short, "10Y", snaps[1][1]),
         "y1": spread(short, "10Y", snaps[2][1])},
        {"name": "10Y - 30Y", "now": spread("10Y", "30Y"), "m1": spread("10Y", "30Y", snaps[1][1]),
         "y1": spread("10Y", "30Y", snaps[2][1])},
    ]
    return {"region": region, "source": source,
            "curves": curves, "spreads": spreads, "latest": {k: v for k, v in now.items()}}
