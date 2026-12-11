"""Options, volatilité et volumes.

- Chaînes d'options par échéance (Yahoo : titres et indices américains uniquement).
- Volatilité d'un titre : historique (calculée sur les cours) et implicite (tirée des options) :
  smile pour une échéance proche d'un mois, structure par échéance.
- Valeurs les plus actives, plus fortes hausses et baisses (écrans de Yahoo, marché américain).

Les fonctions « build_* » ne dépendent pas de la source : app.py leur passe des données
Yahoo ou simulées, présentées sous la même forme.
"""

from __future__ import annotations

import math
import random
from datetime import date, datetime, timedelta
from typing import Callable

# Une volatilité implicite hors de cette plage vient d'une cotation vide ou aberrante.
IV_MIN, IV_MAX = 0.01, 4.0

# --------------------------------------------------------------------------- utilitaires

def _num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def days_to(expiry: str) -> int:
    return max((date.fromisoformat(expiry) - date.today()).days, 0)


def _mid(side: dict | None) -> float | None:
    if not side:
        return None
    b, a = side.get("bid"), side.get("ask")
    if b and a and a >= b > 0:
        return (a + b) / 2
    return side.get("last")


def _valid_iv(side: dict | None) -> float | None:
    """Volatilité implicite exploitable : cotation présente et valeur plausible."""
    if not side:
        return None
    iv = side.get("iv")
    if iv is None or not IV_MIN <= iv <= IV_MAX:
        return None
    if not (side.get("bid") or 0) > 0:  # sans acheteur, Yahoo calcule souvent une valeur absurde
        return None
    return iv


# --------------------------------------------------------------------------- chaîne d'options

def rows_from_frames(calls, puts) -> list[dict]:
    """Fusionne les tableaux calls/puts de yfinance en lignes par prix d'exercice."""
    def side(r) -> dict:
        return {
            "bid": _num(r.get("bid")), "ask": _num(r.get("ask")), "last": _num(r.get("lastPrice")),
            "change": _num(r.get("percentChange")), "volume": _num(r.get("volume")) or 0,
            "oi": _num(r.get("openInterest")) or 0, "iv": _num(r.get("impliedVolatility")),
            "itm": bool(r.get("inTheMoney")), "contract": r.get("contractSymbol"),
        }

    by_strike: dict[float, dict] = {}
    for kind, df in (("call", calls), ("put", puts)):
        for r in df.to_dict("records"):
            k = _num(r.get("strike"))
            if k is not None:
                by_strike.setdefault(k, {"strike": k, "call": None, "put": None})[kind] = side(r)
    return [by_strike[k] for k in sorted(by_strike)]


def atm_iv(rows: list[dict], spot: float) -> float | None:
    """Volatilité implicite à la monnaie : moyenne call/put, interpolée entre les deux prix encadrant le cours."""
    def iv_at(row: dict) -> float | None:
        vals = [v for v in (_valid_iv(row["call"]), _valid_iv(row["put"])) if v is not None]
        return sum(vals) / len(vals) if vals else None

    below = [r for r in rows if r["strike"] <= spot and iv_at(r) is not None]
    above = [r for r in rows if r["strike"] >= spot and iv_at(r) is not None]
    if below and above:
        lo, hi = below[-1], above[0]
        if hi["strike"] == lo["strike"]:
            return iv_at(lo)
        t = (spot - lo["strike"]) / (hi["strike"] - lo["strike"])
        return iv_at(lo) + t * (iv_at(hi) - iv_at(lo))
    near = below[-1:] + above[:1]
    return iv_at(near[0]) if near else None


def summary(rows: list[dict], spot: float, expiry: str) -> dict:
    cv = sum((r["call"] or {}).get("volume", 0) for r in rows)
    pv = sum((r["put"] or {}).get("volume", 0) for r in rows)
    coi = sum((r["call"] or {}).get("oi", 0) for r in rows)
    poi = sum((r["put"] or {}).get("oi", 0) for r in rows)

    # Mouvement attendu d'ici l'échéance : prix du straddle à la monnaie (call + put).
    atm = min(rows, key=lambda r: abs(r["strike"] - spot)) if rows else None
    straddle = None
    if atm and _mid(atm["call"]) and _mid(atm["put"]):
        straddle = _mid(atm["call"]) + _mid(atm["put"])

    # Max pain : cours à l'échéance qui minimise ce que les vendeurs d'options doivent payer.
    pain = None
    if coi + poi > 0:
        def payout(k: float) -> float:
            return sum((r["call"] or {}).get("oi", 0) * max(0.0, k - r["strike"])
                       + (r["put"] or {}).get("oi", 0) * max(0.0, r["strike"] - k) for r in rows)
        pain = min((r["strike"] for r in rows), key=payout)

    iv = atm_iv(rows, spot)
    return {
        "callVolume": cv, "putVolume": pv, "pcVolume": pv / cv if cv else None,
        "callOI": coi, "putOI": poi, "pcOI": poi / coi if coi else None,
        "atmIV": iv, "atmStrike": atm and atm["strike"],
        "expectedMove": straddle, "expectedMovePct": straddle / spot * 100 if straddle else None,
        "maxPain": pain, "days": days_to(expiry),
    }


def build_chain(symbol: str, expiry: str, spot: float, rows: list[dict], expirations: list[str],
                name: str = "") -> dict:
    return {"symbol": symbol, "name": name or symbol, "spot": spot, "expiry": expiry,
            "expirations": [{"date": e, "days": days_to(e)} for e in expirations],
            "rows": rows, "summary": summary(rows, spot, expiry)}


# --------------------------------------------------------------------------- volatilité

def realized_vol(closes: list[float], window: int) -> float | None:
    """Volatilité historique annualisée (en %) sur les `window` dernières séances."""
    if len(closes) < window + 1:
        return None
    rets = [math.log(closes[i] / closes[i - 1]) for i in range(len(closes) - window, len(closes))
            if closes[i - 1] > 0 and closes[i] > 0]
    if len(rets) < 2:
        return None
    m = sum(rets) / len(rets)
    var = sum((r - m) ** 2 for r in rets) / (len(rets) - 1)
    return math.sqrt(var * 252) * 100


def rolling_vol(dates: list[str], closes: list[float], window: int, keep_days: int = 365) -> list[dict]:
    cutoff = (date.today() - timedelta(days=keep_days)).isoformat()
    out = []
    for i in range(window + 1, len(closes) + 1):
        if dates[i - 1] >= cutoff:
            v = realized_vol(closes[:i], window)
            if v is not None:
                out.append({"date": dates[i - 1], "value": round(v, 3)})
    return out


def pick_expiries(expirations: list[str], targets=(7, 30, 60, 91, 182, 273, 365, 547, 730)) -> list[str]:
    """Une échéance proche de chaque horizon (1 semaine … 2 ans), sans doublon."""
    avail = [(e, days_to(e)) for e in expirations if days_to(e) >= 2]
    chosen: list[str] = []
    for t in targets:
        if not avail:
            break
        e, d = min(avail, key=lambda x: abs(x[1] - t))
        if abs(d - t) <= max(7, t * 0.35) and e not in chosen:
            chosen.append(e)
    return chosen


def smile(rows: list[dict], spot: float) -> list[dict]:
    """Volatilité implicite par prix d'exercice : puts sous le cours, calls au-dessus (options hors de la monnaie)."""
    out = []
    for r in rows:
        k = r["strike"]
        if not 0.7 * spot <= k <= 1.3 * spot:
            continue
        side, kind = (r["put"], "put") if k < spot else (r["call"], "call")
        iv = _valid_iv(side)
        if iv is not None:
            out.append({"strike": k, "iv": iv * 100, "type": kind, "moneyness": k / spot * 100})
    return out


def build_vol(symbol: str, dates: list[str], closes: list[float], spot: float | None,
              chains: dict[str, list[dict]], name: str = "") -> dict:
    """Assemble l'écran de volatilité d'un titre. `chains` : échéance -> lignes (vide sans options)."""
    hv = {f"hv{w}": realized_vol(closes, w) for w in (10, 20, 30, 60, 90, 252)}
    term = []
    for e in sorted(chains):
        iv = atm_iv(chains[e], spot) if spot else None
        if iv is not None:
            term.append({"expiry": e, "days": days_to(e), "iv": iv * 100})
    smile_exp = min(chains, key=lambda e: abs(days_to(e) - 30)) if chains else None
    iv30 = None
    if term:  # volatilité implicite à 30 jours, interpolée sur la structure par échéance
        before = [t for t in term if t["days"] <= 30]
        after = [t for t in term if t["days"] >= 30]
        if before and after and after[0]["days"] != before[-1]["days"]:
            a, b = before[-1], after[0]
            iv30 = a["iv"] + (30 - a["days"]) / (b["days"] - a["days"]) * (b["iv"] - a["iv"])
        else:
            iv30 = min(term, key=lambda t: abs(t["days"] - 30))["iv"]
    return {
        "symbol": symbol, "name": name or symbol, "spot": spot, "hv": hv, "iv30": iv30,
        "ivHvRatio": iv30 / hv["hv20"] if iv30 and hv["hv20"] else None,
        "hvSeries": {"hv20": rolling_vol(dates, closes, 20), "hv60": rolling_vol(dates, closes, 60)},
        "term": term,
        "smile": {"expiry": smile_exp, "days": days_to(smile_exp),
                  "points": smile(chains[smile_exp], spot)} if smile_exp and spot else None,
        "hasOptions": bool(chains),
    }


# --------------------------------------------------------------------------- valeurs les plus actives

MOVERS = {"ACTIFS": "most_actives", "HAUSSES": "day_gainers", "BAISSES": "day_losers"}


def mover_row(q: dict) -> dict:
    vol = _num(q.get("regularMarketVolume"))
    avg = _num(q.get("averageDailyVolume3Month"))
    return {
        "symbol": q.get("symbol"), "name": q.get("shortName") or q.get("longName") or q.get("symbol"),
        "price": _num(q.get("regularMarketPrice")), "changePct": _num(q.get("regularMarketChangePercent")),
        "volume": vol, "avgVolume": avg, "relVolume": vol / avg if vol and avg else None,
        "marketCap": _num(q.get("marketCap")),
    }


# --------------------------------------------------------------------------- données simulées

def _norm_cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def _bs(spot: float, k: float, t: float, vol: float, call: bool, r: float = 0.04) -> float:
    if t <= 0 or vol <= 0:
        return max(0.0, (spot - k) if call else (k - spot))
    d1 = (math.log(spot / k) + (r + vol * vol / 2) * t) / (vol * math.sqrt(t))
    d2 = d1 - vol * math.sqrt(t)
    if call:
        return spot * _norm_cdf(d1) - k * math.exp(-r * t) * _norm_cdf(d2)
    return k * math.exp(-r * t) * _norm_cdf(-d2) - spot * _norm_cdf(-d1)


def mock_expirations() -> list[str]:
    d = date.today()
    out = []
    while len(out) < 14:
        d += timedelta(days=1)
        if d.weekday() == 4 and (len(out) < 6 or d.day <= 7 or 15 <= d.day <= 21):
            out.append(d.isoformat())
    return out


def mock_rows(symbol: str, spot: float, expiry: str) -> list[dict]:
    """Chaîne plausible : prix de Black-Scholes, smile en pente, volumes concentrés à la monnaie."""
    rng = random.Random(f"{symbol}{expiry}")
    t = max(days_to(expiry), 1) / 365
    base = 0.22 + rng.uniform(-0.04, 0.06)
    step = 10 ** math.floor(math.log10(spot * 0.025)) * (2.5 if spot > 150 else 1)
    k0 = round(spot / step) * step
    rows = []
    for i in range(-20, 21):
        k = k0 + i * step
        if k <= 0:
            continue
        m = math.log(k / spot)
        vol = base - 0.25 * m + 0.6 * m * m + 0.02 / math.sqrt(t * 12 + 1)
        def side(call: bool) -> dict:
            px = _bs(spot, k, t, vol, call)
            spread = max(0.01, px * 0.04)
            near = math.exp(-abs(i) / 6)
            return {"bid": round(max(px - spread, 0.0), 2), "ask": round(px + spread, 2), "last": round(px, 2),
                    "change": rng.uniform(-20, 20), "volume": int(rng.uniform(50, 5000) * near),
                    "oi": int(rng.uniform(500, 20000) * near), "iv": vol,
                    "itm": (k < spot) if call else (k > spot), "contract": None}
        rows.append({"strike": round(k, 2), "call": side(True), "put": side(False)})
    return rows


MOCK_MOVERS = ["NVDA", "TSLA", "AAPL", "AMD", "PLTR", "F", "INTC", "SOFI", "BAC", "AMZN", "NIO", "AAL",
               "MARA", "T", "PFE", "RIVN", "SNAP", "LCID", "CCL", "UBER"]


def mock_movers(kind: str, price_of: Callable[[str], float]) -> list[dict]:
    rng = random.Random(kind + date.today().isoformat())
    rows = []
    for s in MOCK_MOVERS:
        avg = rng.uniform(2e7, 2e8)
        vol = avg * rng.uniform(0.6, 3.0)
        chg = rng.uniform(-9, 9)
        rows.append({"symbol": s, "name": s, "price": price_of(s), "changePct": chg, "volume": vol,
                     "avgVolume": avg, "relVolume": vol / avg, "marketCap": rng.uniform(5e9, 3e12)})
    if kind == "HAUSSES":
        rows.sort(key=lambda r: -r["changePct"])
    elif kind == "BAISSES":
        rows.sort(key=lambda r: r["changePct"])
    else:
        rows.sort(key=lambda r: -r["volume"])
    return rows
