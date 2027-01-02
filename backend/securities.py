"""Recherche d'un titre par son nom, son symbole ou son code ISIN, chez Yahoo.

Un titre trouvé ici entre dans le journal d'une personne : il n'est donc jamais inventé. Si Yahoo ne répond pas, c'est une
erreur. Seul TERMINAL_DATA=mock répond avec la petite liste ci-dessous, sous la source MOCK.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from typing import Any

from errors import DataError
from ledger import InstrumentType, is_isin

MAX_QUERY = 100  # caractères
MAX_RESULTS = 10
NAME_CHARS = 120  # ce que le journal accepte
# Yahoo renvoie aussi des indices et des monnaies, écartés ensuite : on lui en demande donc plus.
ASKED = 2 * MAX_RESULTS
SEARCH_URL = "https://query2.finance.yahoo.com/v1/finance/search"
QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote"
SEARCH_TIMEOUT, QUOTE_TIMEOUT = 8, 4  # secondes

TYPES = {
    "EQUITY": InstrumentType.STOCK, "ETF": InstrumentType.ETF, "MUTUALFUND": InstrumentType.FUND,
    "MONEYMARKET": InstrumentType.FUND, "BOND": InstrumentType.BOND, "OPTION": InstrumentType.OPTION,
    "FUTURE": InstrumentType.FUTURE, "CRYPTOCURRENCY": InstrumentType.CRYPTO,
}
NOT_HELD = {"INDEX", "CURRENCY"}  # on ne détient pas un indice ; une monnaie n'est pas un titre
# Cours donnés en centièmes de la monnaie : pence, cents sud-africains, agorot.
HUNDREDTHS = {"GBp": "GBP", "GBX": "GBP", "ZAc": "ZAR", "ILA": "ILS"}

GetJson = Callable[..., dict]  # YfData.get_raw_json : lève une erreur si Yahoo refuse

log = logging.getLogger("uvicorn.error")


def clean(text: str) -> str | None:
    """La recherche telle qu'on l'envoie ; None si elle est vide ou trop longue. Un ISIN perd ses espaces."""
    if len(text) > MAX_QUERY:
        return None
    query = " ".join(text.split())
    code = query.replace(" ", "").upper()
    return code if is_isin(code) else query or None


def price_currency(code: str | None) -> tuple[str | None, int | None]:
    """Monnaie au sens du journal, et nombre par lequel diviser un cours de Yahoo : « GBp » donne ("GBP", 100)."""
    if code in HUNDREDTHS:
        return HUNDREDTHS[code], 100
    return (code, 1) if code and re.fullmatch(r"[A-Z]{3}", code) else (None, None)


def _hit(symbol: str, name: str, kind: InstrumentType, currency: str | None, exchange: str | None) -> dict:
    code, divisor = price_currency(currency)
    return {"symbol": symbol, "name": name[:NAME_CHARS], "type": kind, "currency": code, "priceDivisor": divisor,
            "exchange": exchange}


def search(get_json: GetJson, query: str) -> list[dict]:
    """Titres trouvés, dans l'ordre de Yahoo ; liste vide si rien ne correspond.

    On n'utilise pas yfinance.Search : il prend une panne pour une recherche sans résultat, et la garde en mémoire.
    """
    answer = get_json(SEARCH_URL, params={"q": query, "quotesCount": ASKED, "newsCount": 0, "listsCount": 0,
                                          "enableFuzzyQuery": False, "quotesQueryId": "tss_match_phrase_query"},
                      timeout=SEARCH_TIMEOUT)
    if not isinstance(answer.get("quotes"), list):
        raise DataError("no_data", symbol=query)
    found = [q for q in answer["quotes"] if q.get("symbol") and q.get("quoteType") not in NOT_HELD][:MAX_RESULTS]
    currencies = _currencies(get_json, [q["symbol"] for q in found])
    return [_hit(q["symbol"], q.get("longname") or q.get("shortname") or q["symbol"],
                 TYPES.get(q.get("quoteType"), InstrumentType.OTHER), currencies.get(q["symbol"]),
                 q.get("exchDisp") or q.get("exchange")) for q in found]


def _currencies(get_json: GetJson, symbols: list[str]) -> dict[str, Any]:
    """La recherche ne donne pas la monnaie : une seule demande de plus la donne pour tous. Sans réponse, elle manque."""
    if not symbols:
        return {}
    try:
        answer = get_json(QUOTE_URL, params={"symbols": ",".join(symbols), "formatted": "false"}, timeout=QUOTE_TIMEOUT)
        return {q["symbol"]: q.get("currency") for q in answer["quoteResponse"]["result"]}
    except Exception as exc:
        log.warning("Monnaie des titres indisponible (%s)", type(exc).__name__)
        return {}


# ISIN, puis ce que Yahoo donnerait.
MOCK_LIST = [
    ("US0378331005", "AAPL", "Apple Inc.", InstrumentType.STOCK, "USD", "NASDAQ"),
    ("FR0000121014", "MC.PA", "LVMH Moët Hennessy - Louis Vuitton", InstrumentType.STOCK, "EUR", "Paris"),
    ("FR0000120271", "TTE.PA", "TotalEnergies SE", InstrumentType.STOCK, "EUR", "Paris"),
    ("GB00BH4HKS39", "VOD.L", "Vodafone Group Public Limited Company", InstrumentType.STOCK, "GBp", "London"),
    ("US78462F1030", "SPY", "SPDR S&P 500 ETF Trust", InstrumentType.ETF, "USD", "NYSEArca"),
    (None, "BTC-USD", "Bitcoin USD", InstrumentType.CRYPTO, "USD", "CCC"),
]


def mock_search(query: str) -> list[dict]:
    text = query.casefold()
    return [_hit(*rest) for isin, *rest in MOCK_LIST
            if query == isin or rest[0].casefold().startswith(text) or text in rest[1].casefold()]
