"""Ce que contient le journal.

Une opération est une liste de mouvements : une quantité, positive ou négative, d'un actif sur un compte. L'argent est
un actif comme un autre. Acheter 10 AAPL à 150 $ avec 1 $ de frais donne +10 AAPL, −1 500 $ et −1 $ (frais) : les
positions sont donc une simple somme, quel que soit le type d'opération.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from enum import StrEnum

# Au-delà, c'est une erreur de saisie. Ces limites garantissent aussi que les sommes restent exactes (positions.py).
MAX_DECIMALS = 30
MAX_AMOUNT = Decimal(10) ** 20

# Monnaies d'une valeur ou d'un taux saisis à la main (ISO 4217), et celles que l'euro a remplacées. Une faute de frappe
# y passerait inaperçue, alors que celle d'un mouvement se voit dans les positions.
CURRENCIES = frozenset(
    "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP "
    "CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR "
    "IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU "
    "MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG "
    "SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST "
    "XAF XCD XCG XOF XPF YER ZAR ZMW ZWG "
    "CNH "  # yuan échangé hors de Chine : pas un code ISO, mais les courtiers l'utilisent
    "ATS BEF BGN CYP DEM EEK ESP FIM FRF GRD HRK IEP ITL LTL LUF LVL MTL NLG PTE SIT SKK".split())

# Petites unités que des sources donnent comme des monnaies, les mêmes que dans prices.py : 100 GBX font 1 GBP. Lus comme une livre, ils fausseraient tout.
MINOR_UNITS = frozenset({"GBX", "ILA", "KWF", "USX", "ZAC"})

_CASH = "cash:"


class LedgerError(ValueError):
    """Opération refusée. Comme dans errors.py : un code, que l'interface traduit."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class Kind(StrEnum):
    BUY = "buy"
    SELL = "sell"
    DIVIDEND = "dividend"
    INTEREST = "interest"
    FEE = "fee"  # frais seuls, comme des droits de garde ; ceux d'un achat sont dans l'achat
    TAX = "tax"
    DEPOSIT = "deposit"
    WITHDRAWAL = "withdrawal"
    TRANSFER = "transfer"  # d'un compte à l'autre de la même personne : ni achat ni vente
    EXCHANGE = "exchange"  # une monnaie contre une autre
    SWAP = "swap"  # un crypto-actif contre un autre, ou une action contre une autre lors d'une fusion
    REWARD = "reward"  # reçu sans payer : « staking », actions gratuites


class Role(StrEnum):
    MAIN = "main"
    FEE = "fee"
    TAX = "tax"


def amount(text: str) -> Decimal:
    """Lit une quantité ou un montant écrit avec un point. Un float est refusé : il aurait déjà perdu des décimales."""
    if not isinstance(text, str):
        raise TypeError("montant attendu sous forme de texte")
    try:
        return _checked(Decimal(text))
    except InvalidOperation:
        raise LedgerError("invalid_amount") from None


def _checked(value: Decimal) -> Decimal:
    if not isinstance(value, Decimal):
        raise TypeError("Decimal attendu")
    if not value.is_finite() or value.copy_abs() >= MAX_AMOUNT or abs(value.as_tuple().exponent) > MAX_DECIMALS:
        raise LedgerError("invalid_amount")
    return value


def _positive(value: Decimal) -> None:
    if _checked(value) <= 0:
        raise LedgerError("invalid_amount")


def _known(currency: str) -> None:
    if currency not in CURRENCIES:
        raise LedgerError("invalid_currency")


def cash(currency: str) -> str:
    """Actif qui représente une monnaie : cash("EUR")."""
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise LedgerError("invalid_currency")
    return _CASH + currency


def currency_of(asset: str) -> str | None:
    """« EUR » pour cash("EUR"), None pour un titre ou un crypto-actif."""
    return asset.removeprefix(_CASH) if asset.startswith(_CASH) else None


def _aware(when: datetime) -> None:
    if when.utcoffset() is None:  # sans fuseau, l'ordre et l'année fiscale seraient ambigus
        raise LedgerError("no_time_zone")


@dataclass(frozen=True, slots=True)
class Movement:
    account: str
    asset: str  # cash("EUR"), ou l'identifiant d'un instrument : il reste le même quand son symbole change
    quantity: Decimal  # positive : reçue ; négative : donnée
    role: Role = Role.MAIN

    def __post_init__(self) -> None:
        _checked(self.quantity)
        if not self.account or not self.asset:
            raise LedgerError("incomplete")


@dataclass(frozen=True, slots=True)
class Money:
    """Une somme, toujours positive."""

    amount: Decimal
    currency: str

    def __post_init__(self) -> None:
        _positive(self.amount)
        _known(self.currency)


@dataclass(frozen=True, slots=True)
class ExchangeRate:
    """Taux saisi à la main : 1 `source` = `rate` `target`. De USD à EUR, 0.92 veut dire qu'un dollar vaut 0,92 euro."""

    source: str
    target: str
    rate: Decimal

    def __post_init__(self) -> None:
        _positive(self.rate)
        _known(self.source)
        _known(self.target)
        if self.source == self.target:
            raise LedgerError("invalid_currency")


@dataclass(frozen=True, slots=True)
class EnteredPrice:
    """Prix saisi à la main d'un titre que rien ne cote : celui d'une unité, dans la monnaie du titre.

    Il vaut pour les unités de ce jour-là : une division plus récente le divise aussi. Zéro est possible : un titre
    peut ne plus rien valoir.
    """

    day: date
    price: Decimal
    currency: str
    source: str | None = None  # d'où vient ce prix

    def __post_init__(self) -> None:
        if _checked(self.price) < 0:
            raise LedgerError("invalid_amount")
        cash(self.currency)


@dataclass(frozen=True, slots=True)
class Transaction:
    id: str
    kind: Kind
    when: datetime  # date de l'ordre, avec son fuseau ; le règlement vient souvent un ou deux jours après
    movements: tuple[Movement, ...]
    about: str | None = None  # titre qui verse le dividende
    settles: date | None = None
    sequence: int = 0  # ordre au même instant : un relevé ne donne souvent que le jour
    value: Money | None = None  # ce que valait en tout ce qui a été échangé ou reçu sans argent, hors frais ; ou les frais, s'ils sont seuls
    rate: ExchangeRate | None = None  # remplace le taux du jour pour cette opération

    def __post_init__(self) -> None:
        _aware(self.when)
        if not (_well_formed(self) and _value_makes_sense(self) and _rate_makes_sense(self)):
            raise LedgerError(f"invalid_{self.kind}")

    @property
    def main(self) -> tuple[Movement, ...]:
        """L'échange lui-même, sans les frais ni l'impôt."""
        return tuple(m for m in self.movements if m.role is Role.MAIN)


@dataclass(frozen=True, slots=True)
class Split:
    """Division ou regroupement : chaque lot de `old` titres en devient `new`, sur un compte.

    On garde le rapport, pas le nombre de titres reçus : ajouter après coup un achat plus ancien reste juste. S'il
    reste une fraction payée en argent, c'est une vente, avec un `sequence` plus grand.
    """

    id: str
    when: datetime
    account: str
    asset: str
    new: Decimal
    old: Decimal
    sequence: int = 0

    def __post_init__(self) -> None:
        _aware(self.when)
        if _checked(self.new) <= 0 or _checked(self.old) <= 0 or currency_of(self.asset) or not self.account:
            raise LedgerError("invalid_split")


Event = Transaction | Split


def _value_makes_sense(t: Transaction) -> bool:
    """S'il y a de l'argent dans l'échange, sa valeur est déjà connue."""
    return t.value is None or all(currency_of(m.asset) is None for m in t.main or t.movements)


def _rate_makes_sense(t: Transaction) -> bool:
    """Le taux part d'une monnaie de l'opération, et ne contredit pas celui qu'un change donne déjà."""
    if t.rate is None:
        return True
    used = {currency_of(m.asset) for m in t.movements} | ({t.value.currency} if t.value else set())
    exchanged = {currency_of(m.asset) for m in t.main} if t.kind is Kind.EXCHANGE else set()
    return t.rate.source in used and not {t.rate.source, t.rate.target} <= exchanged


def _well_formed(t: Transaction) -> bool:
    """Vérifie que les mouvements correspondent au type : un achat reçoit un titre et donne de l'argent, etc."""
    main = t.main
    if any(m.quantity == 0 for m in t.movements if m.role is not Role.MAIN):
        return False
    if t.kind in (Kind.FEE, Kind.TAX):  # un signe positif est un remboursement
        return bool(t.movements) and all(m.role == t.kind.value for m in t.movements)

    if len(main) == 1:
        [m] = main
        money = currency_of(m.asset) is not None
        match t.kind:
            case Kind.DIVIDEND:  # négatif : correction, ou dividende dû sur une vente à découvert
                return m.quantity != 0 and t.about is not None
            case Kind.INTEREST:
                return m.quantity != 0
            case Kind.DEPOSIT:
                return m.quantity > 0
            case Kind.WITHDRAWAL:
                return m.quantity < 0
            case Kind.REWARD:
                return m.quantity > 0 and not money
        return False

    if len(main) != 2:
        return False
    given, received = sorted(main, key=lambda m: m.quantity)
    if t.kind is Kind.TRANSFER:
        return (given.asset == received.asset and given.account != received.account
                and received.quantity > 0 and given.quantity == -received.quantity)
    if given.asset == received.asset or given.account != received.account:
        return False
    if t.kind in (Kind.BUY, Kind.SELL):
        security, money = sorted(main, key=lambda m: currency_of(m.asset) is not None)
        if currency_of(security.asset) is not None or currency_of(money.asset) is None:
            return False
        # Un montant nul est possible : une option qui expire est vendue pour rien.
        if t.kind is Kind.BUY:
            return security.quantity > 0 >= money.quantity
        return security.quantity < 0 <= money.quantity
    if not given.quantity < 0 < received.quantity:
        return False
    monies = [currency_of(m.asset) is not None for m in main]
    return (t.kind is Kind.EXCHANGE and all(monies)) or (t.kind is Kind.SWAP and not any(monies))
