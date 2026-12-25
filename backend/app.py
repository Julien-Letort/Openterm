"""Serveur de données du terminal.

Deux fournisseurs :
- LiveProvider : données réelles via yfinance (Yahoo Finance, non officiel, usage personnel).
- MockProvider : données simulées déterministes, utilisées si le réseau ou Yahoo est indisponible.

Choix via la variable d'environnement TERMINAL_DATA = auto (défaut) | live | mock.
En mode auto, chaque requête tente le live puis retombe sur le simulé en cas d'échec.
"""

from __future__ import annotations

import hashlib
import math
import os
import random
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from fastapi import FastAPI, HTTPException, Query

import macro
import options as opt
import screens

MODE = os.environ.get("TERMINAL_DATA", "auto").lower()

MARKET_GROUPS: dict[str, list[str]] = {
    "INDICES": ["^GSPC", "^IXIC", "^DJI", "^STOXX50E", "^FCHI", "^GDAXI", "^FTSE", "^N225"],
    "DEVISES": ["EURUSD=X", "GBPUSD=X", "USDJPY=X", "USDCHF=X"],
    "MATIÈRES": ["GC=F", "CL=F", "BZ=F", "HG=F"],
    "TAUX": ["^TNX", "^FVX", "^TYX"],
    "CRYPTO": ["BTC-USD", "ETH-USD"],
}

NAMES: dict[str, str] = {
    "^GSPC": "S&P 500", "^IXIC": "Nasdaq Comp", "^DJI": "Dow Jones", "^STOXX50E": "Euro Stoxx 50",
    "^FCHI": "CAC 40", "^GDAXI": "DAX", "^FTSE": "FTSE 100", "^N225": "Nikkei 225",
    "EURUSD=X": "EUR/USD", "GBPUSD=X": "GBP/USD", "USDJPY=X": "USD/JPY", "USDCHF=X": "USD/CHF",
    "GC=F": "Or", "CL=F": "WTI", "BZ=F": "Brent", "HG=F": "Cuivre",
    "^TNX": "US 10A", "^FVX": "US 5A", "^TYX": "US 30A",
    "BTC-USD": "Bitcoin", "ETH-USD": "Ethereum",
    "AAPL": "Apple Inc", "MSFT": "Microsoft Corp", "NVDA": "NVIDIA Corp", "AMZN": "Amazon.com",
    "GOOGL": "Alphabet Inc", "META": "Meta Platforms", "TSLA": "Tesla Inc", "JPM": "JPMorgan Chase",
    "MC.PA": "LVMH", "TTE.PA": "TotalEnergies", "AIR.PA": "Airbus", "SAN.PA": "Sanofi",
    "BNP.PA": "BNP Paribas", "OR.PA": "L'Oréal", "ASML.AS": "ASML Holding", "SAP.DE": "SAP SE",
}

BASE_PRICES: dict[str, float] = {
    "^GSPC": 6050, "^IXIC": 19800, "^DJI": 44100, "^STOXX50E": 5350, "^FCHI": 7900, "^GDAXI": 21500,
    "^FTSE": 8700, "^N225": 39500, "EURUSD=X": 1.09, "GBPUSD=X": 1.29, "USDJPY=X": 148.0,
    "USDCHF=X": 0.86, "GC=F": 2750, "CL=F": 71.0, "BZ=F": 74.5, "HG=F": 4.6, "^TNX": 4.25,
    "^FVX": 4.05, "^TYX": 4.5, "BTC-USD": 98000, "ETH-USD": 3600, "AAPL": 235, "MSFT": 440,
    "NVDA": 140, "AMZN": 215, "GOOGL": 185, "META": 610, "TSLA": 380, "JPM": 245, "MC.PA": 640,
    "TTE.PA": 56, "AIR.PA": 165, "SAN.PA": 95, "BNP.PA": 62, "OR.PA": 350, "ASML.AS": 690, "SAP.DE": 250,
}

# Les écrans par classe d'actifs apportent leurs propres noms et prix simulés.
for _spec in screens.SCREENS.values():
    for _items in [items for _, items in _spec["groups"]] + ([_spec["heatmap"][1]] if "heatmap" in _spec else []):
        for _sym, _label in _items:
            NAMES.setdefault(_sym, _label)
BASE_PRICES.update({k: v for k, v in screens.MOCK_BASES.items() if k not in BASE_PRICES})

PERIOD_DAYS = {"1d": 1, "5d": 5, "1mo": 31, "3mo": 92, "6mo": 183, "ytd": 0, "1y": 365, "2y": 730, "5y": 1826, "max": 3650}
INTERVALS = {"1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h", "1d", "5d", "1wk", "1mo", "3mo"}  # ceux de Yahoo
# Indices américains dont Yahoo publie les options.
INDEX_OPTIONS = {"^SPX", "^XSP", "^NDX", "^RUT", "^VIX"}


# --------------------------------------------------------------------------- cache

_cache: dict[str, tuple[float, Any]] = {}


def cached(key: str, ttl: float, fn: Callable[[], Any]) -> Any:
    hit = _cache.get(key)
    now = time.time()
    if hit and now - hit[0] < ttl:
        return hit[1]
    value = fn()
    stamp = now
    # Repli simulé : on ne le garde que 15 s, pour revenir vite aux vraies données.
    if isinstance(value, tuple) and len(value) == 2 and value[1] == "SIMULÉ" and MODE != "mock":
        stamp = now - ttl + 15
    _cache[key] = (stamp, value)
    return value


# --------------------------------------------------------------------------- mock

def _seed(*parts: str) -> int:
    return int(hashlib.sha256("|".join(parts).encode()).hexdigest()[:12], 16)


def _base(symbol: str) -> float:
    if symbol in BASE_PRICES:
        return BASE_PRICES[symbol]
    return 20 + _seed(symbol) % 480


def _vol(symbol: str) -> float:
    if symbol.endswith("=X"):
        return 0.005
    if symbol.startswith("^"):
        return 0.011
    if symbol.endswith("-USD"):
        return 0.035
    return 0.019


class MockProvider:
    source = "SIMULÉ"

    def history(self, symbol: str, period: str, interval: str) -> list[dict]:
        intraday = interval.endswith("m") or interval.endswith("h")
        step = timedelta(minutes=int(interval[:-1]) if interval.endswith("m") else 60) if intraday else timedelta(days=1)
        days = PERIOD_DAYS.get(period, 365) or (datetime.now().timetuple().tm_yday)
        n = int(days * (390 / (step.total_seconds() / 60)) / 1) if intraday else int(days * 252 / 365)
        n = max(20, min(n, 2000))
        rng = random.Random(_seed(symbol, period, interval))
        vol = _vol(symbol) * (math.sqrt(step.total_seconds() / 86400) if intraday else 1)
        # Marche aléatoire construite à rebours depuis le prix courant.
        closes = [self._last(symbol)]
        for _ in range(n - 1):
            closes.append(closes[-1] / math.exp(rng.gauss(0.0003, vol)))
        closes.reverse()
        out = []
        t = datetime.now(timezone.utc).replace(second=0, microsecond=0)
        times: list[datetime] = []
        while len(times) < n:
            if intraday or t.weekday() < 5 or symbol.endswith("-USD"):
                times.append(t)
            t -= step
        times.reverse()
        prev = closes[0]
        base_volume = 5e6 if not symbol.startswith("^") else 2e9
        for ts, c in zip(times, closes):
            o = prev * math.exp(rng.gauss(0, vol / 3))
            h = max(o, c) * (1 + abs(rng.gauss(0, vol / 2)))
            low = min(o, c) * (1 - abs(rng.gauss(0, vol / 2)))
            out.append({
                "time": int(ts.timestamp()) if intraday else ts.strftime("%Y-%m-%d"),
                "open": round(o, 4), "high": round(h, 4), "low": round(low, 4), "close": round(c, 4),
                "volume": int(base_volume * rng.uniform(0.5, 1.8)) if not symbol.endswith("=X") else 0,
            })
            prev = c
        return out

    def _last(self, symbol: str) -> float:
        # Petit bruit qui évolue toutes les 15 s pour donner l'impression d'un flux en direct.
        tick = int(time.time() // 15)
        rng = random.Random(_seed(symbol, "day", str(tick // 5760)))
        day_move = rng.gauss(0, _vol(symbol))
        noise = random.Random(_seed(symbol, str(tick))).gauss(0, _vol(symbol) / 10)
        return _base(symbol) * math.exp(day_move + noise)

    def quotes(self, symbols: list[str]) -> list[dict]:
        out = []
        for s in symbols:
            prev = _base(s)
            last = self._last(s)
            out.append(_quote(s, last, prev, int(random.Random(_seed(s, "v")).uniform(1e6, 6e7))))
        return out

    def profile(self, symbol: str) -> dict:
        rng = random.Random(_seed(symbol, "profile"))
        price = self._last(symbol)
        return {
            "symbol": symbol,
            "name": NAMES.get(symbol, symbol),
            "sector": rng.choice(["Technologie", "Santé", "Finance", "Énergie", "Consommation", "Industrie"]),
            "industry": "—",
            "country": "France" if symbol.endswith(".PA") else "États-Unis",
            "currency": "EUR" if symbol.endswith((".PA", ".AS", ".DE")) else "USD",
            "exchange": "—",
            "marketCap": rng.uniform(2e10, 3e12),
            "pe": round(rng.uniform(8, 45), 2),
            "forwardPe": round(rng.uniform(8, 40), 2),
            "dividendYield": round(rng.uniform(0, 4), 2),
            "beta": round(rng.uniform(0.5, 1.8), 2),
            "high52": round(price * rng.uniform(1.05, 1.4), 2),
            "low52": round(price * rng.uniform(0.6, 0.95), 2),
            "employees": rng.randint(2_000, 300_000),
            "website": "",
            "description": "Données simulées : le serveur n'a pas pu joindre la source de données réelle. "
                           "Lancez le serveur avec un accès à Internet (ou TERMINAL_DATA=live) pour obtenir "
                           "la fiche réelle de la société.",
        }

    def closes(self, symbols: list[str]) -> dict[str, screens.Series]:
        cutoff = date.today() - timedelta(days=400)
        out = {}
        for s in symbols:
            pts = [(date.fromisoformat(c["time"]), c["close"]) for c in self.history(s, "2y", "1d")]
            out[s] = [p for p in pts if p[0] >= cutoff]
        return out

    def curve(self, region: str) -> dict:
        return screens.build_curve(region, screens.mock_history(region), self.source)

    def macro(self, region: str) -> dict:
        return macro.mock_region(region)

    @staticmethod
    def _has_options(symbol: str) -> bool:
        # Comme chez Yahoo : options cotées seulement pour les titres et indices américains.
        if symbol.startswith("^"):
            return symbol in INDEX_OPTIONS
        return not any(c in symbol for c in (".", "=", "-"))

    def option_expirations(self, symbol: str) -> dict:
        exps = opt.mock_expirations() if self._has_options(symbol) else []
        return {"spot": self._last(symbol), "name": NAMES.get(symbol, symbol), "expirations": exps}

    def option_chain(self, symbol: str, expiry: str) -> dict:
        spot = self._last(symbol)
        return {"spot": spot, "name": NAMES.get(symbol, symbol), "rows": opt.mock_rows(symbol, spot, expiry)}

    def vol(self, symbol: str) -> dict:
        candles = self.history(symbol, "2y", "1d")
        spot = self._last(symbol)
        chains = {}
        if self._has_options(symbol):
            chains = {e: opt.mock_rows(symbol, spot, e) for e in opt.pick_expiries(opt.mock_expirations())}
        return opt.build_vol(symbol, [c["time"] for c in candles], [c["close"] for c in candles], spot,
                             chains, NAMES.get(symbol, symbol))

    def movers(self, kind: str) -> list[dict]:
        return opt.mock_movers(kind, self._last)

    def policy(self) -> dict:
        return macro.mock_policy()

    def news(self, symbol: str | None) -> list[dict]:
        topic = NAMES.get(symbol or "", symbol or "Marchés")
        rng = random.Random(_seed(topic, str(int(time.time() // 600))))
        templates = [
            "{t} : les investisseurs attendent les prochains résultats trimestriels",
            "{t} recule après des commentaires prudents sur les perspectives",
            "Les analystes relèvent leur objectif de cours sur {t}",
            "{t} : volumes en hausse dans un marché attentiste avant la Fed",
            "BCE : la décision de taux pèse sur les valeurs européennes",
            "{t} annonce un programme de rachat d'actions",
            "Pétrole : l'OPEP+ maintient sa production, le Brent stable",
            "{t} : nouvelle note d'un courtier, recommandation « neutre »",
        ]
        rng.shuffle(templates)
        now = datetime.now(timezone.utc)
        return [{
            "title": tpl.format(t=topic),
            "publisher": rng.choice(["Fil simulé", "Démo", "Agence fictive"]),
            "link": "",
            "time": int((now - timedelta(minutes=17 * i + rng.randint(0, 15))).timestamp()),
        } for i, tpl in enumerate(templates)]


# --------------------------------------------------------------------------- live

class LiveProvider:
    source = "YAHOO"

    def __init__(self) -> None:
        import yfinance as yf  # import différé : le mode mock n'en a pas besoin
        self.yf = yf

    def history(self, symbol: str, period: str, interval: str) -> list[dict]:
        df = self.yf.Ticker(symbol).history(period=period, interval=interval, auto_adjust=False)
        if df.empty:
            raise RuntimeError(f"aucune donnée pour {symbol}")
        intraday = interval.endswith("m") or interval.endswith("h")
        out = []
        for ts, row in df.iterrows():
            if any(math.isnan(row[k]) for k in ("Open", "High", "Low", "Close")):
                continue
            out.append({
                "time": int(ts.timestamp()) if intraday else ts.strftime("%Y-%m-%d"),
                "open": float(row["Open"]), "high": float(row["High"]),
                "low": float(row["Low"]), "close": float(row["Close"]),
                "volume": int(row["Volume"]) if not math.isnan(row["Volume"]) else 0,
            })
        return out

    def quotes(self, symbols: list[str]) -> list[dict]:
        df = self.yf.download(symbols, period="5d", interval="1d", group_by="ticker",
                              progress=False, auto_adjust=False, threads=True)
        if df.empty:
            raise RuntimeError("aucune cotation")
        out = []
        for s in symbols:
            try:
                multi = getattr(df.columns, "nlevels", 1) > 1
                if multi and s not in df.columns.get_level_values(0):
                    continue
                sub = df[s] if multi else df
                closes = sub["Close"].dropna()
                if len(closes) == 0:
                    continue
                last = float(closes.iloc[-1])
                prev = float(closes.iloc[-2]) if len(closes) > 1 else last
                vol = sub["Volume"].dropna()
                out.append(_quote(s, last, prev, int(vol.iloc[-1]) if len(vol) else 0))
            except Exception:
                continue
        if not out:
            raise RuntimeError("aucune cotation exploitable")
        return out

    def profile(self, symbol: str) -> dict:
        info = self.yf.Ticker(symbol).info or {}
        if not info or (not info.get("longName") and not info.get("shortName")):
            raise RuntimeError(f"profil introuvable pour {symbol}")
        # Rendement en % : dividende annuel / cours. L'unité du champ « dividendYield »
        # de Yahoo a changé selon les versions (0.004 ou 0.4), on ne s'y fie qu'en dernier recours.
        rate = info.get("dividendRate")
        px = info.get("currentPrice") or info.get("regularMarketPrice") or info.get("previousClose")
        dy = rate / px * 100 if rate and px else info.get("dividendYield")
        return {
            "symbol": symbol,
            "name": info.get("longName") or info.get("shortName") or symbol,
            "sector": info.get("sector") or "—",
            "industry": info.get("industry") or "—",
            "country": info.get("country") or "—",
            "currency": info.get("currency") or "—",
            "exchange": info.get("fullExchangeName") or info.get("exchange") or "—",
            "marketCap": info.get("marketCap"),
            "pe": info.get("trailingPE"),
            "forwardPe": info.get("forwardPE"),
            "dividendYield": dy,
            "beta": info.get("beta"),
            "high52": info.get("fiftyTwoWeekHigh"),
            "low52": info.get("fiftyTwoWeekLow"),
            "employees": info.get("fullTimeEmployees"),
            "website": info.get("website") or "",
            "description": info.get("longBusinessSummary") or "",
        }

    def closes(self, symbols: list[str]) -> dict[str, screens.Series]:
        start = (date.today() - timedelta(days=400)).isoformat()
        df = self.yf.download(symbols, start=start, interval="1d", group_by="ticker",
                              progress=False, auto_adjust=False, threads=True)
        if df.empty:
            raise RuntimeError("aucune donnée")
        multi = getattr(df.columns, "nlevels", 1) > 1
        out: dict[str, screens.Series] = {}
        for s in symbols:
            if multi and s not in df.columns.get_level_values(0):
                continue
            col = (df[s] if multi else df)["Close"].dropna()
            out[s] = [(ts.date(), float(v)) for ts, v in col.items()]
        if not any(out.values()):
            raise RuntimeError("aucune clôture exploitable")
        return out

    def curve(self, region: str) -> dict:
        hist = screens.fetch_us_history() if region == "US" else screens.fetch_eu_history()
        return screens.build_curve(region, hist, screens.REGIONS[region]["source"])

    def option_expirations(self, symbol: str) -> dict:
        t = self.yf.Ticker(symbol)
        exps = list(t.options or [])
        # Quand Yahoo limite les requêtes, il renvoie une liste vide au lieu d'une erreur :
        # pour un titre américain, on traite ce vide comme une panne (pas de mise en cache).
        if not exps and MockProvider._has_options(symbol):
            raise RuntimeError(f"Yahoo n'a renvoyé aucune échéance pour {symbol}")
        spot, name = None, symbol
        if exps:
            u = t.option_chain(exps[0]).underlying or {}
            spot, name = _num(u.get("regularMarketPrice")), u.get("shortName") or symbol
        return {"spot": spot, "name": name, "expirations": exps}

    def option_chain(self, symbol: str, expiry: str) -> dict:
        c = self.yf.Ticker(symbol).option_chain(expiry)
        u = c.underlying or {}
        return {"spot": _num(u.get("regularMarketPrice")), "name": u.get("shortName") or symbol,
                "rows": opt.rows_from_frames(c.calls, c.puts)}

    def vol(self, symbol: str) -> dict:
        candles = self.history(symbol, "2y", "1d")
        dates, closes = [c["time"] for c in candles], [c["close"] for c in candles]
        t = self.yf.Ticker(symbol)
        exps = list(t.options or [])
        chains, spot, name = {}, closes[-1] if closes else None, NAMES.get(symbol, symbol)
        for e in opt.pick_expiries(exps):
            try:
                c = t.option_chain(e)
            except Exception:
                continue  # une échéance manquante ne doit pas faire échouer tout l'écran
            u = c.underlying or {}
            spot = _num(u.get("regularMarketPrice")) or spot
            name = u.get("shortName") or name
            chains[e] = opt.rows_from_frames(c.calls, c.puts)
        return opt.build_vol(symbol, dates, closes, spot, chains, name)

    def movers(self, kind: str) -> list[dict]:
        quotes = self.yf.screen(opt.MOVERS[kind], count=25).get("quotes") or []
        if not quotes:
            raise RuntimeError("écran Yahoo vide")
        return [opt.mover_row(q) for q in quotes]

    def macro(self, region: str) -> dict:
        return macro.disk_cached(f"macro_{region}", lambda: macro.build_region(region))

    def policy(self) -> dict:
        return macro.disk_cached("policy", macro.build_policy)

    def news(self, symbol: str | None) -> list[dict]:
        items = self.yf.Ticker(symbol or "^GSPC").news or []
        out = []
        for it in items:
            c = it.get("content", it)  # nouveau format (content) ou ancien format à plat
            title = c.get("title")
            if not title:
                continue
            link = (c.get("canonicalUrl") or {}).get("url") or c.get("link") or ""
            publisher = (c.get("provider") or {}).get("displayName") or c.get("publisher") or ""
            ts = c.get("providerPublishTime")
            if not ts and c.get("pubDate"):
                ts = int(datetime.fromisoformat(c["pubDate"].replace("Z", "+00:00")).timestamp())
            out.append({"title": title, "publisher": publisher, "link": link, "time": ts or 0})
        if not out:
            raise RuntimeError("aucune actualité")
        return out


# --------------------------------------------------------------------------- helpers

def _num(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) else f


def _quote(symbol: str, last: float, prev: float, volume: int) -> dict:
    chg = last - prev
    return {
        "symbol": symbol,
        "name": NAMES.get(symbol, symbol),
        "price": last,
        "change": chg,
        "changePct": (chg / prev * 100) if prev else 0.0,
        "volume": volume,
    }


mock = MockProvider()
live: LiveProvider | None = None
if MODE in ("auto", "live"):
    try:
        live = LiveProvider()
    except ImportError:
        if MODE == "live":
            raise


# Coupe-circuit : après plusieurs échecs consécutifs, on n'interroge plus la source live
# pendant BREAKER_SECONDS (évite d'attendre des délais réseau à chaque requête).
BREAKER_FAILURES = 2
BREAKER_SECONDS = 60
LIVE_TIMEOUT = float(os.environ.get("TERMINAL_LIVE_TIMEOUT", "8"))
# Les écrans téléchargent un an de données pour 20 à 30 symboles : on leur laisse plus de temps.
SLOW_METHODS = {"closes": 30.0, "curve": 30.0, "macro": 60.0, "policy": 60.0, "vol": 60.0,
                "option_expirations": 20.0, "option_chain": 20.0, "movers": 20.0}
_pool = ThreadPoolExecutor(max_workers=8)
# Un coupe-circuit par type de donnée : une panne des actualités ne doit pas couper les cours.
_failures: dict[str, int] = {}
_open_until: dict[str, float] = {}


def fetch(method: str, *args: Any) -> tuple[Any, str]:
    """Appelle le fournisseur live, puis retombe sur le simulé si nécessaire."""
    use_live = live is not None and MODE != "mock" and (MODE == "live" or time.time() >= _open_until.get(method, 0))
    if use_live:
        try:
            result = _pool.submit(getattr(live, method), *args).result(timeout=SLOW_METHODS.get(method, LIVE_TIMEOUT))
            _failures[method] = 0
            return result, live.source
        except Exception as exc:  # réseau coupé, symbole inconnu, quota…
            if MODE == "live":
                raise HTTPException(502, f"source live indisponible : {exc}") from exc
            _failures[method] = _failures.get(method, 0) + 1
            if _failures[method] >= BREAKER_FAILURES:
                _open_until[method] = time.time() + BREAKER_SECONDS
                _failures[method] = 0
    return getattr(mock, method)(*args), mock.source


# --------------------------------------------------------------------------- API

app = FastAPI(title="Terminal API")


def _symbols(raw: str) -> list[str]:
    syms = [s.strip().upper() for s in raw.split(",") if s.strip()]
    if not syms:
        raise HTTPException(400, "aucun symbole")
    return syms[:50]


def _check_range(period: str, interval: str) -> None:
    if period not in PERIOD_DAYS:
        raise HTTPException(400, f"période inconnue : {period}")
    if interval not in INTERVALS:
        raise HTTPException(400, f"intervalle inconnu : {interval}")


@app.get("/api/status")
def status() -> dict:
    return {"mode": MODE, "live_available": live is not None}


@app.get("/api/quotes")
def quotes(symbols: str = Query(...)) -> dict:
    syms = _symbols(symbols)
    data, src = cached("q:" + ",".join(syms), 15, lambda: fetch("quotes", syms))
    return {"source": src, "data": data}


@app.get("/api/markets")
def markets() -> dict:
    all_syms = [s for group in MARKET_GROUPS.values() for s in group]
    data, src = cached("markets", 20, lambda: fetch("quotes", all_syms))
    by_sym = {q["symbol"]: q for q in data}
    groups = [{"name": g, "quotes": [by_sym[s] for s in syms if s in by_sym]} for g, syms in MARKET_GROUPS.items()]
    return {"source": src, "groups": groups}


@app.get("/api/history")
def history(symbol: str, period: str = "1y", interval: str = "1d") -> dict:
    symbol = symbol.upper()
    _check_range(period, interval)
    data, src = cached(f"h:{symbol}:{period}:{interval}", 60, lambda: fetch("history", symbol, period, interval))
    return {"source": src, "symbol": symbol, "candles": data}


@app.get("/api/profile")
def profile(symbol: str) -> dict:
    symbol = symbol.upper()
    data, src = cached(f"p:{symbol}", 600, lambda: fetch("profile", symbol))
    return {"source": src, "data": data}


@app.get("/api/news")
def news(symbol: str | None = None) -> dict:
    sym = symbol.upper() if symbol else None
    data, src = cached(f"n:{sym}", 300, lambda: fetch("news", sym))
    data = sorted(data, key=lambda n: n["time"] or 0, reverse=True)[:30]
    return {"source": src, "data": data}


@app.get("/api/screen/{name}")
def screen(name: str) -> dict:
    name = name.upper()
    if name not in screens.SCREENS:
        raise HTTPException(404, f"écran inconnu : {name} (écrans : {', '.join(screens.SCREENS)})")
    data, src = cached(f"s:{name}", 300, lambda: fetch("closes", screens.screen_symbols(name)))
    return {"source": src, **screens.build_screen(name, data)}


@app.get("/api/curve")
def curve(region: str = "US") -> dict:
    region = region.upper()
    if region not in screens.REGIONS:
        raise HTTPException(400, f"région inconnue : {region} (US ou EU)")
    data, src = cached(f"c:{region}", 1800, lambda: fetch("curve", region))
    return data


@app.get("/api/compare")
def compare(symbols: str = Query(...), period: str = "1y", interval: str = "1d") -> dict:
    syms = _symbols(symbols)[:6]
    _check_range(period, interval)
    histories, sources = {}, set()
    for sym in syms:
        data, src = cached(f"h:{sym}:{period}:{interval}", 60, lambda s=sym: fetch("history", s, period, interval))
        histories[sym] = data
        sources.add(src)
    source = sources.pop() if len(sources) == 1 else "MIXTE"
    return {"source": source, "series": screens.compare(histories, NAMES)}


@app.get("/api/macro")
def macro_region(region: str = "US") -> dict:
    region = region.upper()
    if region not in macro.REGIONS:
        raise HTTPException(400, f"région inconnue : {region} (US, EU ou FR)")
    # macro.disk_cached limite les téléchargements à un toutes les 6 heures ; ce cache plus court
    # permet de réessayer vite quand une série manque.
    data, src = cached(f"m:{region}", macro.RETRY_SECONDS, lambda: fetch("macro", region))
    return {"source": "SIMULÉ" if src == "SIMULÉ" else "FRED · BCE", **data}


@app.get("/api/policy")
def policy_rates() -> dict:
    data, src = cached("policy", 6 * 3600, lambda: fetch("policy"))
    return {"source": "SIMULÉ" if src == "SIMULÉ" else "FRED", **data}


def _last_price(symbol: str, source: str) -> float:
    """Dernière cotation, de la même source que les options : jamais un prix simulé avec de vraies options."""
    try:
        data, src = cached(f"q:{symbol}", 15, lambda: fetch("quotes", [symbol]))
    except HTTPException:
        data, src = [], source
    if src != source or not data or not data[0]["price"]:
        raise HTTPException(502, f"cours indisponible pour {symbol}")
    return data[0]["price"]


@app.get("/api/options")
def options_chain(symbol: str, expiry: str | None = None) -> dict:
    symbol = symbol.upper()
    meta, src = cached(f"oe:{symbol}", 600, lambda: fetch("option_expirations", symbol))
    exps = meta["expirations"]
    if not exps:
        return {"source": src, "symbol": symbol, "name": meta["name"], "expirations": [], "rows": [],
                "summary": None, "noOptions": True}
    if expiry not in exps:
        # Par défaut : la première échéance à au moins une semaine (les plus proches sont très bruitées).
        expiry = next((e for e in exps if opt.days_to(e) >= 7), exps[0])
    data, src2 = cached(f"oc:{symbol}:{expiry}", 60, lambda: fetch("option_chain", symbol, expiry))
    spot = data["spot"] or meta["spot"] or _last_price(symbol, src2)
    return {"source": src2, **opt.build_chain(symbol, expiry, spot, data["rows"], exps, data["name"])}


@app.get("/api/ivol")
def implied_vol(symbol: str) -> dict:
    symbol = symbol.upper()
    data, src = cached(f"iv:{symbol}", 600, lambda: fetch("vol", symbol))
    return {"source": src, **data}


@app.get("/api/movers")
def movers(kind: str = "ACTIFS") -> dict:
    kind = kind.upper()
    if kind not in opt.MOVERS:
        raise HTTPException(400, f"liste inconnue : {kind} ({', '.join(opt.MOVERS)})")
    data, src = cached(f"mv:{kind}", 120, lambda: fetch("movers", kind))
    return {"source": src, "kind": kind, "rows": data}
