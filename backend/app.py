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
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Any, Callable

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, StringConstraints

import account
import auth
import ledger_api
import macro
import options as opt
import pictures
import preferences
import screens
import securities
import trades_api
from account import signed_in
from errors import DataError, http_error, live_error
from ledger import is_isin

MODE = os.environ.get("TERMINAL_DATA", "auto").lower()

# Les textes affichés sont dans frontend/src/locales/ : le serveur ne renvoie que des codes.
MARKET_GROUPS: dict[str, list[str]] = {
    "indices": ["^GSPC", "^IXIC", "^DJI", "^STOXX50E", "^FCHI", "^GDAXI", "^FTSE", "^N225"],
    "currencies": ["EURUSD=X", "GBPUSD=X", "USDJPY=X", "USDCHF=X"],
    "commodities": ["GC=F", "CL=F", "BZ=F", "HG=F"],
    "rates": ["^TNX", "^FVX", "^TYX"],
    "crypto": ["BTC-USD", "ETH-USD"],
}

# Noms identiques dans toutes les langues. Les autres (or, cuivre…) sont traduits par l'interface.
NAMES: dict[str, str] = {
    "^GSPC": "S&P 500", "^IXIC": "Nasdaq Comp", "^DJI": "Dow Jones", "^STOXX50E": "Euro Stoxx 50",
    "^FCHI": "CAC 40", "^GDAXI": "DAX", "^FTSE": "FTSE 100", "^N225": "Nikkei 225",
    "EURUSD=X": "EUR/USD", "GBPUSD=X": "GBP/USD", "USDJPY=X": "USD/JPY", "USDCHF=X": "USD/CHF",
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
            if _label:
                NAMES.setdefault(_sym, _label)
BASE_PRICES.update({k: v for k, v in screens.MOCK_BASES.items() if k not in BASE_PRICES})

MOCK = "MOCK"  # code de source des données simulées
MOCK_NEWS = 8  # nombre de titres d'actualité simulés
PERIOD_DAYS = {"1d": 1, "5d": 5, "1mo": 31, "3mo": 92, "6mo": 183, "ytd": 0, "1y": 365, "2y": 730,
               "5y": 1826, "10y": 3652, "max": 7300, "60d": 60}
INTERVALS = {"1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h", "1d", "5d", "1wk", "1mo", "3mo"}  # ceux de Yahoo
# Historique qui précède la période affichée, pour calculer les indicateurs dès la première bougie.
WARMUP_MAX = 1000  # bougies
CANDLE_DAYS = {"5m": 1 / 78, "30m": 1 / 13, "1d": 1, "1wk": 5, "1mo": 21}  # en jours de bourse
INTRADAY_PERIODS = ["1d", "5d", "1mo", "60d"]  # Yahoo ne garde que 60 jours de bougies de 5 et 30 minutes
DAILY_PERIODS = ["1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "max"]
# Indices américains dont Yahoo publie les options.
INDEX_OPTIONS = {"^SPX", "^XSP", "^NDX", "^RUT", "^VIX"}


# --------------------------------------------------------------------------- cache

_cache: dict[str, tuple[float, Any]] = {}
_cache_lock = threading.Lock()  # pour écrire ; jamais pendant un téléchargement
CACHE_MAX = 2000  # une recherche est un texte libre : sans limite, la mémoire se remplirait


def cached(key: str, ttl: float, fn: Callable[[], Any]) -> Any:
    hit = _cache.get(key)
    now = time.time()
    if hit and now - hit[0] < ttl:
        return hit[1]
    value = fn()
    stamp = now
    # Repli simulé : on ne le garde que 15 s, pour revenir vite aux vraies données.
    if isinstance(value, tuple) and len(value) == 2 and value[1] == MOCK and MODE != "mock":
        stamp = now - ttl + 15
    with _cache_lock:
        _cache[key] = (stamp, value)
        while len(_cache) > CACHE_MAX:
            del _cache[next(iter(_cache))]  # la plus ancienne clé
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


def _intraday(interval: str) -> bool:
    return interval.endswith("m") or interval.endswith("h")


def _span_days(period: str) -> int:
    return PERIOD_DAYS.get(period, 365) or datetime.now().timetuple().tm_yday


class MockProvider:
    source = MOCK

    def history(self, symbol: str, period: str, interval: str) -> list[dict]:
        intraday, always_open = _intraday(interval), symbol.endswith(("-USD", "=X"))
        days = _span_days(period)
        if intraday:
            minutes = int(interval[:-1]) if interval.endswith("m") else 60
            step, n = timedelta(minutes=minutes), int(days * (1440 if always_open else 390) / minutes)
        else:
            step = {"1wk": timedelta(days=7), "1mo": timedelta(days=30.44), "3mo": timedelta(days=91.3)}.get(interval, timedelta(days=1))
            n = int(days * 252 / 365) if step.days == 1 else int(days / step.days)
        n = max(20, min(n, 9000))
        vol = _vol(symbol) * math.sqrt(step.total_seconds() / 86400)
        # Marche aléatoire construite à rebours depuis le prix courant. Le tirage ne dépend pas de la période :
        # une période plus longue ajoute des bougies plus anciennes sans changer les autres.
        walk, shape = random.Random(_seed(symbol, interval)), random.Random(_seed(symbol, interval, "bougies"))
        closes = [self._last(symbol)]
        for _ in range(n):
            closes.append(closes[-1] / math.exp(walk.gauss(0.0003, vol)))
        t = datetime.now(timezone.utc)
        if intraday:
            t = datetime.fromtimestamp(t.timestamp() // step.total_seconds() * step.total_seconds(), timezone.utc)

        def closed(at: datetime) -> bool:
            """Week-end, ou hors séance de New York (en heure d'hiver)."""
            if symbol.endswith("-USD") or step.days > 1:
                return False
            return at.weekday() >= 5 or (intraday and not always_open and not 870 <= at.hour * 60 + at.minute < 1260)

        base_volume = 5e6 if not symbol.startswith("^") else 2e9
        out = []
        for c, prev in zip(closes, closes[1:]):
            while closed(t):
                t -= step
            o = prev * math.exp(shape.gauss(0, vol / 3))
            h = max(o, c) * (1 + abs(shape.gauss(0, vol / 2)))
            low = min(o, c) * (1 - abs(shape.gauss(0, vol / 2)))
            volume = int(base_volume * shape.uniform(0.5, 1.8))
            out.append({
                "time": int(t.timestamp()) if intraday else t.strftime("%Y-%m-%d"), "day": t.strftime("%Y-%m-%d"),
                "open": round(o, 4), "high": round(h, 4), "low": round(low, 4), "close": round(c, 4),
                "volume": volume if not symbol.endswith("=X") else 0,
            })
            t -= step
        return out[::-1]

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
            "sector": rng.choice(["Technology", "Healthcare", "Financial Services", "Energy", "Consumer Cyclical", "Industrials"]),
            "industry": "—",
            "country": "France" if symbol.endswith(".PA") else "United States",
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
            "description": "",  # l'interface explique que les données sont simulées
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

    def securities(self, query: str) -> list[dict]:
        return securities.mock_search(query)

    def news(self, symbol: str | None) -> list[dict]:
        # L'interface compose les titres : « news.mock.N » dans frontend/src/locales/.
        rng = random.Random(_seed(symbol or "", str(int(time.time() // 600))))
        templates = list(range(1, MOCK_NEWS + 1))
        rng.shuffle(templates)
        now = datetime.now(timezone.utc)
        return [{
            "title": "",
            "mock": template,
            "topic": NAMES.get(symbol or "", symbol),
            "publisher": "",
            "link": "",
            "time": int((now - timedelta(minutes=17 * i + rng.randint(0, 15))).timestamp()),
        } for i, template in enumerate(templates)]


# --------------------------------------------------------------------------- live

class LiveProvider:
    source = "YAHOO"

    def __init__(self) -> None:
        import yfinance as yf  # import différé : le mode mock n'en a pas besoin
        self.yf = yf

    def history(self, symbol: str, period: str, interval: str) -> list[dict]:
        df = self.yf.Ticker(symbol).history(period=period, interval=interval, auto_adjust=False)
        if df.empty:
            raise DataError("no_data", symbol=symbol)
        intraday = _intraday(interval)
        out = []
        for ts, row in df.iterrows():
            if any(math.isnan(row[k]) for k in ("Open", "High", "Low", "Close")):
                continue
            out.append({
                "time": int(ts.timestamp()) if intraday else ts.strftime("%Y-%m-%d"),
                "day": ts.strftime("%Y-%m-%d"),  # jour de bourse, dans le fuseau de la place
                "open": float(row["Open"]), "high": float(row["High"]),
                "low": float(row["Low"]), "close": float(row["Close"]),
                "volume": int(row["Volume"]) if not math.isnan(row["Volume"]) else 0,
            })
        return out

    def quotes(self, symbols: list[str]) -> list[dict]:
        df = self.yf.download(symbols, period="5d", interval="1d", group_by="ticker",
                              progress=False, auto_adjust=False, threads=True)
        if df.empty:
            raise DataError("no_quotes")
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
            raise DataError("no_quotes")
        return out

    def profile(self, symbol: str) -> dict:
        info = self.yf.Ticker(symbol).info or {}
        if not info or (not info.get("longName") and not info.get("shortName")):
            raise DataError("profile_not_found", symbol=symbol)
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
            raise DataError("no_closes")
        multi = getattr(df.columns, "nlevels", 1) > 1
        out: dict[str, screens.Series] = {}
        for s in symbols:
            if multi and s not in df.columns.get_level_values(0):
                continue
            col = (df[s] if multi else df)["Close"].dropna()
            out[s] = [(ts.date(), float(v)) for ts, v in col.items()]
        if not any(out.values()):
            raise DataError("no_closes")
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
            raise DataError("no_expirations", symbol=symbol)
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
            raise DataError("empty_screen")
        return [opt.mover_row(q) for q in quotes]

    def macro(self, region: str) -> dict:
        return macro.disk_cached(f"macro_{region}", lambda: macro.build_region(region))

    def policy(self) -> dict:
        return macro.disk_cached("policy", macro.build_policy)

    def securities(self, query: str) -> list[dict]:
        return securities.search(self.yf.data.YfData().get_raw_json, query)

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
            raise DataError("no_news")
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
                "option_expirations": 20.0, "option_chain": 20.0, "movers": 20.0, "securities": 15.0}
# Jamais simulé hors du mode mock : une panne est une erreur. Chacun a ses propres fils d'exécution, car ses demandes en
# attente feraient sinon échouer les cours, qui passeraient au simulé.
NEVER_SIMULATED = {"securities": ThreadPoolExecutor(max_workers=4)}
_pool = ThreadPoolExecutor(max_workers=8)
# Un coupe-circuit par type de donnée : une panne des actualités ne doit pas couper les cours.
_failures: dict[str, int] = {}
_open_until: dict[str, float] = {}
# Pour NEVER_SIMULATED : empreinte de la dernière demande en échec. La même, répétée, ne coupe pas la source pour tous.
_last_failed: dict[str, int] = {}


def fetch(method: str, *args: Any) -> tuple[Any, str]:
    """Appelle le fournisseur live, puis retombe sur le simulé si nécessaire, sauf pour NEVER_SIMULATED."""
    own_pool = NEVER_SIMULATED.get(method) if MODE != "mock" else None
    paused = time.time() < _open_until.get(method, 0)
    if own_pool and live is None:  # yfinance n'est pas installé
        raise live_error(ImportError("yfinance"))
    if own_pool and paused:
        raise live_error(DataError("paused"))  # jamais la cause : elle peut contenir la demande d'une autre personne
    if live is not None and MODE != "mock" and (MODE == "live" or not paused):
        call = (own_pool or _pool).submit(getattr(live, method), *args)
        try:
            result = call.result(timeout=SLOW_METHODS.get(method, LIVE_TIMEOUT))
            _failures[method] = 0
            _last_failed.pop(method, None)
            return result, live.source
        except Exception as exc:  # réseau coupé, symbole inconnu, quota…
            call.cancel()  # encore en attente : personne n'en veut plus
            if MODE == "live" and not own_pool:
                raise live_error(exc) from exc
            if own_pool:
                request = hash(str(args).casefold())
                if _last_failed.get(method) == request:
                    raise live_error(exc) from exc
                _last_failed[method] = request
            _failures[method] = _failures.get(method, 0) + 1
            if _failures[method] >= BREAKER_FAILURES:
                _open_until[method] = time.time() + BREAKER_SECONDS
                _failures[method] = 0
                _last_failed.pop(method, None)
            if own_pool:
                raise live_error(exc) from exc
    return getattr(mock, method)(*args), mock.source


# --------------------------------------------------------------------------- API

app = FastAPI(title="Terminal API")
app.include_router(ledger_api.router)
app.include_router(trades_api.router)


def _symbols(raw: str) -> list[str]:
    syms = [s.strip().upper() for s in raw.split(",") if s.strip()]
    if not syms:
        raise http_error(400, "no_symbol")
    return syms[:50]


def _check_range(period: str, interval: str) -> None:
    if period not in PERIOD_DAYS:
        raise http_error(400, "unknown_period", value=period)
    if interval not in INTERVALS:
        raise http_error(400, "unknown_interval", value=interval)


@app.get("/api/status")
def status() -> dict:
    return {"mode": MODE, "live_available": live is not None}


@app.get("/api/me")
def me(request: Request) -> dict:
    """Personne connectée ; null quand il n'y a pas de comptes (en local, ou avec le mot de passe commun)."""
    session = request.scope.get("session", {})
    user = session.get("user")
    if not user:
        return {"user": None}
    # Nom et photo manquent si Auth0 n'en donne pas, ou si la session date d'avant leur ajout.
    # Préférences : null si la base ne répond pas, à ne pas confondre avec « rien d'enregistré ».
    saved = preferences.store.read(user["id"]) if preferences.store else None
    if saved is not None and account.is_deleted(session):  # supprimé depuis un autre appareil
        session.clear()
        raise http_error(401, "signed_out")
    return {"user": {"email": user["email"], "name": user.get("name"), **pictures.current(user),
                     "preferences": saved and saved.model_dump(),
                     "deletable": account.can_delete(), "confirmed": account.recently_confirmed(session),
                     "password": account.has_password(user), "editable": account.can_edit(user)}}


@app.delete("/api/me", status_code=204)
def delete_account(request: Request) -> None:
    """Supprime le compte de la personne connectée. Pas de signed_in() : après une panne, la suppression est déjà notée,
    et la même session doit pouvoir recommencer."""
    session = request.scope.get("session", {})
    if not session.get("user"):
        raise http_error(401, "signed_out")
    if not account.can_delete():
        raise http_error(503, "deletion_unavailable")
    if not account.recently_confirmed(session):
        raise http_error(403, "confirm_identity")
    try:
        account.delete(session["user"]["id"])
    except account.Failed:
        raise http_error(503, "deletion_failed") from None
    session.clear()


class NewName(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Auth0 peut écrire ce nom dans ses messages : pas de quoi y glisser un lien ou une balise.
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=auth.NAME_CHARS,
                                           pattern=r"^[^<>@:/\\\x00-\x1f\x7f]+$")]


def editable(request: Request) -> dict:
    user = signed_in(request)
    if not account.can_edit(user):
        raise http_error(403, "account_not_editable")
    return user


@app.put("/api/me/name", status_code=204)
def change_name(request: Request, new: NewName) -> None:
    user = editable(request)
    try:
        account.management.rename(user["id"], new.name)
    except account.Failed as exc:
        account.log.error("Nom non modifié : %s", exc)
        raise http_error(503, "account_not_changed") from None
    request.session["user"] = {**user, "name": new.name}


@app.post("/api/me/password", status_code=204)
def password_link(request: Request) -> None:
    """Fait envoyer un lien pour changer de mot de passe, à l'adresse du compte et à aucune autre."""
    user = signed_in(request)
    if not account.passwords or not account.has_password(user):
        raise http_error(403, "account_not_editable")
    try:
        account.passwords.send_link(user["email"])
    except account.Failed as exc:
        account.log.error("Lien de mot de passe non envoyé : %s", exc)
        raise http_error(503, "password_link_failed") from None


@app.get(pictures.PATH)
def picture(request: Request) -> Response:
    """Photo de la personne connectée, et d'elle seule : son identifiant vient de sa session."""
    user = signed_in(request)
    try:
        image = pictures.read(user["id"]) if preferences.store else None
    except Exception as exc:
        pictures.log.warning("Photo illisible : %s", type(exc).__name__)
        raise http_error(503, "picture_not_changed") from None
    if not image:
        return Response(status_code=404, headers={"Cache-Control": "no-store"})
    return Response(image, media_type=pictures.TYPE,
                    headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})


def _change_picture(request: Request, content: bytes | None) -> dict:
    """`content` : image envoyée, ou None pour retirer la photo."""
    user = signed_in(request)
    try:
        image = None if content is None else pictures.redraw(content)
    except pictures.TooLarge:
        raise http_error(422, "picture_too_large") from None
    except pictures.Unreadable:
        raise http_error(422, "picture_unreadable") from None
    if not preferences.store:
        raise http_error(503, "picture_not_changed")
    try:
        if image is None:
            pictures.remove(user["id"])
        return pictures.shown(user, image and pictures.save(user["id"], image))
    except Exception as exc:
        pictures.log.error("Photo non modifiée : %s", type(exc).__name__)
        raise http_error(503, "picture_not_changed") from None


@app.put(pictures.PATH)
async def change_picture(request: Request) -> dict:
    """Le corps de la requête est l'image elle-même."""
    content = b""
    async for part in request.stream():
        content += part
        if len(content) > pictures.BYTES:
            raise http_error(413, "picture_too_large")
    return await run_in_threadpool(_change_picture, request, content)


@app.delete(pictures.PATH)
def remove_picture(request: Request) -> dict:
    return _change_picture(request, None)


@app.patch("/api/me/preferences", status_code=204)
def save_preferences(request: Request, changes: preferences.Preferences) -> None:
    """Enregistre les choix de la personne connectée, et d'elle seule : son identifiant vient de sa session."""
    user = signed_in(request)
    if not preferences.store or not preferences.store.write(user["id"], changes):
        raise http_error(503, "preferences_not_saved")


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


def _longer_period(period: str, interval: str, warmup: int) -> str:
    """Plus petite période de Yahoo qui contient `period` et, si possible, `warmup` bougies de plus."""
    if warmup <= 0 or period == "max" or interval not in CANDLE_DAYS:
        return period
    days = _span_days(period)
    # Jours de bourse → jours calendaires, avec une marge pour les jours fériés.
    needed = days + warmup * CANDLE_DAYS[interval] * 365 / 252 + 5
    choices = INTRADAY_PERIODS if _intraday(interval) else DAILY_PERIODS
    longer = [p for p in choices if PERIOD_DAYS[p] >= days]
    return next((p for p in longer if PERIOD_DAYS[p] >= needed), longer[-1] if longer else period)


def _first_day(period: str, days: list[str]) -> str:
    """Premier jour de `period`, parmi les jours de bourse téléchargés (du plus ancien au plus récent)."""
    if period in ("1d", "5d"):
        return days[-int(period[0]):][0]
    if period == "max":
        return days[0]
    return (date.today() - timedelta(days=_span_days(period))).isoformat()


@app.get("/api/history")
def history(symbol: str, period: str = "1y", interval: str = "1d",
            warmup: Annotated[int, Query(ge=0, le=WARMUP_MAX)] = 0) -> dict:
    """Bougies de la période, précédées si possible de `warmup` bougies. `start` : première bougie de la période.
    `sessions` : première bougie de chaque jour de bourse, pour les bougies de moins d'un jour."""
    symbol = symbol.upper()
    _check_range(period, interval)
    longer = _longer_period(period, interval, warmup)
    data, src = cached(f"h:{symbol}:{longer}:{interval}", 60, lambda: fetch("history", symbol, longer, interval))
    opening: dict[str, Any] = {}  # jour de bourse → heure de sa première bougie
    for c in data:
        opening.setdefault(c["day"], c["time"])
    first = _first_day(period, list(opening)) if longer != period and opening else ""
    start = next((i for i, c in enumerate(data) if c["day"] >= first), 0)
    kept = data[max(0, start - warmup):]
    return {"source": src, "symbol": symbol, "start": data[start]["time"] if data else None,
            "sessions": [t for t in opening.values() if t >= kept[0]["time"]] if _intraday(interval) else [],
            "candles": [{k: v for k, v in c.items() if k != "day"} for c in kept]}


@app.get("/api/profile")
def profile(symbol: str) -> dict:
    symbol = symbol.upper()
    data, src = cached(f"p:{symbol}", 600, lambda: fetch("profile", symbol))
    return {"source": src, "data": data}


class SecuritySearch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: str


@app.post("/api/securities/search")
def find_securities(search: SecuritySearch) -> dict:
    """Titres qui correspondent à un nom, un symbole ou un ISIN. En POST, pour que le texte ne soit pas dans l'adresse, que
    les journaux du serveur gardent avec l'adresse IP.

    Un cours de Yahoo se divise par `priceDivisor` pour être dans `currency` : 100 pour un cours en pence. Les deux sont
    null si la monnaie est inconnue."""
    query = securities.clean(search.q)
    if query is None:
        raise http_error(400, "invalid_search", max=str(securities.MAX_QUERY))
    key = f"sec:{query.casefold()}"
    data, src = cached(key, 120, lambda: fetch("securities", query))
    if any(hit["currency"] is None for hit in data):  # la demande a pu échouer : on ne garde pas ce manque
        with _cache_lock:
            _cache.pop(key, None)
    return {"source": src, "isin": query if is_isin(query) else None, "data": data}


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
        raise http_error(404, "unknown_screen", value=name, options=", ".join(screens.SCREENS))
    data, src = cached(f"s:{name}", 300, lambda: fetch("closes", screens.screen_symbols(name)))
    return {"source": src, **screens.build_screen(name, data)}


@app.get("/api/curve")
def curve(region: str = "US") -> dict:
    region = region.upper()
    if region not in screens.REGIONS:
        raise http_error(400, "unknown_region", value=region, options=", ".join(screens.REGIONS))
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
    source = sources.pop() if len(sources) == 1 else "MIXED"
    return {"source": source, "series": screens.compare(histories, NAMES)}


@app.get("/api/macro")
def macro_region(region: str = "US") -> dict:
    region = region.upper()
    if region not in macro.REGIONS:
        raise http_error(400, "unknown_region", value=region, options=", ".join(macro.REGIONS))
    # macro.disk_cached limite les téléchargements à un toutes les 6 heures ; ce cache plus court
    # permet de réessayer vite quand une série manque.
    data, src = cached(f"m:{region}", macro.RETRY_SECONDS, lambda: fetch("macro", region))
    return {"source": MOCK if src == MOCK else "FRED_ECB", **data}


@app.get("/api/policy")
def policy_rates() -> dict:
    data, src = cached("policy", 6 * 3600, lambda: fetch("policy"))
    return {"source": MOCK if src == MOCK else "FRED", **data}


def _last_price(symbol: str, source: str) -> float:
    """Dernière cotation, de la même source que les options : jamais un prix simulé avec de vraies options."""
    try:
        data, src = cached(f"q:{symbol}", 15, lambda: fetch("quotes", [symbol]))
    except HTTPException:
        data, src = [], source
    if src != source or not data or not data[0]["price"]:
        raise http_error(502, "price_unavailable", symbol=symbol)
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
def movers(kind: str = "ACTIVE") -> dict:
    kind = kind.upper()
    if kind not in opt.MOVERS:
        raise http_error(400, "unknown_list", value=kind, options=", ".join(opt.MOVERS))
    data, src = cached(f"mv:{kind}", 120, lambda: fetch("movers", kind))
    return {"source": src, "kind": kind, "rows": data}
