"""Recherche d'un titre par son nom, son symbole ou son code ISIN, chez Yahoo.

Un titre trouvé ici entre dans le journal d'une personne : il n'est donc jamais inventé. Si Yahoo ne répond pas, c'est une
erreur. Seul TERMINAL_DATA=mock répond avec la petite liste ci-dessous, sous la source MOCK.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from collections.abc import Callable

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
    "MONEYMARKET": InstrumentType.FUND, "MONEY_MARKET": InstrumentType.FUND, "BOND": InstrumentType.BOND,
    "OPTION": InstrumentType.OPTION, "FUTURE": InstrumentType.FUTURE, "CRYPTOCURRENCY": InstrumentType.CRYPTO,
}
NOT_HELD = {"INDEX", "CURRENCY"}  # on ne détient pas un indice ; une monnaie n'est pas un titre
# Codes de Yahoo pour un cours donné en fraction de la monnaie : pence, cents, agorot, fils (un millième de dinar).
FRACTIONS = {"GBp": ("GBP", 100), "GBX": ("GBP", 100), "USX": ("USD", 100), "ZAc": ("ZAR", 100), "ILA": ("ILS", 100),
             "KWF": ("KWD", 1000)}
# Monnaies de la norme ISO 4217. Un code absent d'ici peut désigner une autre fraction : la monnaie est alors inconnue.
CURRENCIES = frozenset(
    "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY "
    "COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS "
    "INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP "
    "MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR "
    "SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST "
    "XAF XCD XOF XPF YER ZAR ZMW ZWG".split())
# Yahoo ne trouve rien avec des accents. Ces caractères-ci ne se décomposent pas en une lettre et un accent.
PLAIN = str.maketrans({
    "ø": "o", "Ø": "O", "œ": "oe", "Œ": "OE", "æ": "ae", "Æ": "AE", "ß": "ss", "ẞ": "SS", "ł": "l", "Ł": "L", "đ": "d", "Đ": "D",
    "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ı": "i", "’": "'", "‘": "'", "ʼ": "'", "´": "'", "“": '"', "”": '"',
    "‐": "-", "‑": "-", "–": "-", "—": "-", "®": "", "™": "", "©": "",
})

# Yahoo refuse « < » et « > », et prend « ../ » ou un caractère codé (« %2F ») pour une attaque.
REFUSED = re.compile(r"[<>]|\.\.\s*[/\\]|[/\\]\s*\.\.|%[0-9a-f]{2}", re.IGNORECASE)

GetJson = Callable[..., dict]  # YfData.get_raw_json : lève une erreur si Yahoo refuse

log = logging.getLogger("uvicorn.error")


def plain(text: str) -> str:
    """Sans accents, typographie ni caractères invisibles : « L’Oréal » donne « L'Oreal »."""
    return "".join(c for c in unicodedata.normalize("NFKD", text.translate(PLAIN))
                   if not unicodedata.combining(c) and unicodedata.category(c) != "Cf")


def clean(text: str) -> str | None:
    """La recherche telle qu'on l'envoie. None si elle est vide, trop longue, ou écrite avec des caractères que Yahoo
    refuse : il répondrait par une erreur, qui passerait pour une panne. Un ISIN perd ses espaces."""
    if len(text) > MAX_QUERY:
        return None
    query = " ".join(plain(text).split())
    if not (query.isascii() and query.isprintable() and any(c.isalnum() for c in query)) or REFUSED.search(query):
        return None
    code = query.replace(" ", "").upper()
    return code if is_isin(code) else query


def price_currency(code: str | None) -> tuple[str | None, int | None]:
    """Monnaie au sens du journal, et nombre par lequel diviser un cours de Yahoo : « GBp » donne ("GBP", 100)."""
    return FRACTIONS.get(code) or ((code, 1) if code in CURRENCIES else (None, None))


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
        raise DataError("no_quotes")  # sans le texte cherché : il reste entre la personne et Yahoo
    found = [q for q in answer["quotes"] if q.get("symbol") and q.get("quoteType") not in NOT_HELD][:MAX_RESULTS]
    quotes = _quotes(get_json, [q["symbol"] for q in found])
    hits = []
    for q in found:
        quote = quotes.get(q["symbol"], {})
        # Le type donné avec le cours est plus sûr : la recherche prend certains ETF pour des actions.
        kind = TYPES.get(quote.get("quoteType")) or TYPES.get(q.get("quoteType"), InstrumentType.OTHER)
        hits.append(_hit(q["symbol"], q.get("longname") or q.get("shortname") or q["symbol"], kind, quote.get("currency"),
                         q.get("exchDisp") or q.get("exchange")))
    return hits


def _quotes(get_json: GetJson, symbols: list[str]) -> dict[str, dict]:
    """La recherche ne donne pas la monnaie : une seule demande de plus la donne pour tous. Sans réponse, elle manque."""
    if not symbols:
        return {}
    try:
        answer = get_json(QUOTE_URL, params={"symbols": ",".join(symbols), "formatted": "false"}, timeout=QUOTE_TIMEOUT)
        return {q["symbol"]: q for q in answer["quoteResponse"]["result"]}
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
    text = plain(query).casefold()
    return [_hit(*rest) for isin, *rest in MOCK_LIST
            if query == isin or rest[0].casefold().startswith(text) or text in plain(rest[1]).casefold()]
