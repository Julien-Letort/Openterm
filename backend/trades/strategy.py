"""Essai d'une règle simple sur des cours passés, à côté d'un achat unique que l'on garde toute la période.

Ce fichier ne fait que calculer : les cours lui sont donnés, sans réseau ni enregistrement. Ils doivent former une série
continue, ajustée des divisions.

Ne pas connaître l'avenir : une décision prise à la clôture d'une séance est exécutée à l'ouverture de la suivante. Le
premier jour suit donc le signal de la veille de la période. L'achat mensuel ne regarde aucun cours : il a lieu à
l'ouverture de la première séance de la période, puis de chaque mois, et le nombre de mois est connu d'avance.

Argent : montants, frais et quantités sont des Decimal, et leurs sommes et produits sont exacts. Deux arrondis seulement :
la quantité achetée, vers le bas, à 12 décimales (on ne dépense jamais plus que prévu, et le reste demeure en argent), et les
parts d'un achat mensuel, au centime, dont le total reste exactement le capital. Les comparaisons de moyennes sont exactes. Les statistiques (baisse, part investie, taux par an, courbes) sont en virgule flottante.

Sans un cours dont le résultat dépend, StrategyError donne un code, jamais un chiffre approché.
"""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_DOWN, Context, Decimal, Inexact, localcontext
from enum import StrEnum
from itertools import accumulate, pairwise
from typing import Any, NamedTuple

from ledger import LedgerError, amount

AVERAGES = (20, 50, 100, 200)  # en séances
YEARS = (1, 3, 5)
MAX_FEE = Decimal(100)
MIN_CAPITAL, MAX_CAPITAL = Decimal(100), Decimal(10) ** 9
MONEY_DECIMALS = 4
# La plus longue fermeture d'une Bourse, au Nouvel An chinois de 2020, a duré 11 jours. Au-delà, des cours manquent.
MAX_GAP = timedelta(days=14)

CODES = {"invalid_amount", "invalid_strategy", "missing_prices", "too_little_history"}
# Ce que le résultat ne compte pas, ou suppose : toujours donné avec lui.
LIMITS = ("past_results", "dividends_not_counted", "taxes_not_counted", "spreads_not_counted", "exchange_rates_not_counted",
          "cash_earns_nothing", "fractional_shares")
ORDERS_NOT_PLACED = "orders_not_placed"  # en plus, si l'argent ne couvrait pas les frais d'un ordre

_EXACT = Context(prec=200, traps=[Inexact])  # comme dans ledger/positions.py
_DOWN = Context(prec=200, rounding=ROUND_DOWN)
_SHARE_UNIT = Decimal(1).scaleb(-12)
_CENT = Decimal("0.01")
_NOTHING, _ALL = Decimal(0), Decimal("Infinity")  # à placer


class StrategyError(ValueError):
    """Essai refusé. Comme dans errors.py : un code, que l'interface traduit."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class Rule(StrEnum):
    ABOVE_AVERAGE = "above_average"
    AVERAGES_CROSS = "averages_cross"
    MONTHLY = "monthly"


@dataclass(frozen=True, slots=True)
class Rules:
    rule: Rule
    years: int
    capital: Decimal  # disponible au premier jour, dans la monnaie du titre
    fee: Decimal  # par ordre, dans la même monnaie
    average: int = 0  # en séances ; 0 pour un achat mensuel
    short: int = 0  # si deux moyennes se croisent


class Session(NamedTuple):
    day: date
    open: Decimal | None
    close: Decimal


class Order(NamedTuple):
    day: date
    quantity: Decimal  # négative pour une vente
    price: Decimal


@dataclass(frozen=True, slots=True)
class Outcome:
    values: list[Decimal]  # à chaque clôture, argent compris
    orders: list[Order]
    fees: Decimal
    refused: bool  # un ordre au moins n'a pas pu être passé
    pct: float  # sur tout le capital, dont la partie qui attend
    yearly_pct: float | None  # taux par an, chaque somme comptée à partir du jour où la règle prévoit de la placer
    worst_fall: float
    invested_pct: float  # part moyenne investie


@dataclass(frozen=True, slots=True)
class Result:
    days: list[date]  # la période utilisée, sans les séances qui la précèdent
    strategy: Outcome
    holding: Outcome
    limits: list[str]


def read_rules(record: dict[str, Any]) -> Rules:
    """Lit les réglages venus de l'interface. Tout réglage absent, inconnu ou inutile à la règle est refusé."""
    extra = {"above_average": {"average"}, "averages_cross": {"average", "short"}, "monthly": set()}
    rule = record.get("rule")
    if not isinstance(rule, str) or rule not in extra or record.keys() != {"rule", "years", "capital", "fee"} | extra[rule]:
        raise StrategyError("invalid_strategy")
    numbers = {name: record[name] for name in ("years", "average", "short") if name in record}
    if any(type(n) is not int or n not in (YEARS if name == "years" else AVERAGES) for name, n in numbers.items()):
        raise StrategyError("invalid_strategy")
    if rule == "averages_cross" and numbers["short"] >= numbers["average"]:
        raise StrategyError("invalid_strategy")
    capital, fee = _money(record["capital"]), _money(record["fee"])
    if not MIN_CAPITAL <= capital <= MAX_CAPITAL or not 0 <= fee <= MAX_FEE or fee >= capital:
        raise StrategyError("invalid_amount")
    return Rules(Rule(rule), capital=capital, fee=fee, **numbers)


def _money(text: Any) -> Decimal:
    try:
        value = amount(text)
    except (LedgerError, TypeError):
        raise StrategyError("invalid_amount") from None
    if -value.as_tuple().exponent > MONEY_DECIMALS:
        raise StrategyError("invalid_amount")
    return value + 0  # « -0 » devient 0


def needed_from(rules: Rules, today: date) -> date:
    """Premier jour à demander à la source des cours : la période, et largement de quoi calculer la moyenne avant elle."""
    return today - timedelta(days=366 * rules.years + 2 * rules.average + 30)


def run(rules: Rules, sessions: Sequence[Session], today: date) -> Result:
    """Essaie la règle sur les dernières années de `sessions`, rangées de la plus ancienne à la plus récente.

    La période va jusqu'à la dernière clôture. Elle n'est jamais raccourcie : s'il manque des séances au début, pour elle ou
    pour la moyenne, le code est too_little_history. Une seule séance absente ne se voit pas : on ne connaît pas
    le calendrier de chaque Bourse.
    """
    first = _first(rules, sessions)
    used = sessions[first - rules.average:]
    if any(after - before > MAX_GAP for before, after in pairwise([*(s.day for s in used), today])):
        raise StrategyError("missing_prices")
    if any(s.close <= 0 for s in used):  # le pétrole a coté sous zéro en 2020
        raise StrategyError("missing_prices")
    period = sessions[first:]
    with localcontext(_EXACT):
        once = {0: rules.capital}
        if rules.rule is Rule.MONTHLY:
            plan = _monthly(rules.capital, [s.day for s in period])
            strategy = _simulate(rules, period, plan, lambda i, holding: plan.get(i, _NOTHING))
        else:
            wanted = _signals(rules, [s.close for s in used])  # wanted[i] : décidé la veille de la séance i

            def follow(i: int, holding: bool) -> Decimal | None:
                return _NOTHING if wanted[i] == holding else None if holding else _ALL
            strategy = _simulate(rules, period, once, follow)
        holding = _simulate(rules, period, once, lambda i, holding: once.get(i, _NOTHING))
    refused = [ORDERS_NOT_PLACED] if strategy.refused or holding.refused else []
    return Result([s.day for s in period], strategy, holding, [*LIMITS, *refused])


def _first(rules: Rules, sessions: Sequence[Session]) -> int:
    """Rang de la première séance de la période : la dernière jusqu'au même jour, `years` ans plus tôt."""
    if not sessions:
        raise StrategyError("too_little_history")
    last = sessions[-1].day
    leap = last.month == 2 and last.day == 29
    start = last.replace(year=last.year - rules.years, day=28 if leap else last.day)
    first = bisect_right(sessions, start, key=lambda s: s.day) - 1
    if first < rules.average or first < 0:
        raise StrategyError("too_little_history")
    return first


def _signals(rules: Rules, closes: Sequence[Decimal]) -> list[bool]:
    """Faut-il détenir le titre, séance par séance, d'après les clôtures d'avant elle ? `closes` commence `average`
    séances avant la période. À égalité, non : on vend, ou on n'achète pas."""
    sums = list(accumulate(closes, initial=Decimal(0)))  # sums[i] : total des i premières clôtures
    n, short = rules.average, rules.short if rules.rule is Rule.AVERAGES_CROSS else 1  # la moyenne d'un jour est le cours
    # Moyennes comparées sans division : a/short > b/n revient à a × n > b × short.
    return [(sums[i] - sums[i - short]) * n > (sums[i] - sums[i - n]) * short for i in range(n, len(closes))]


def _monthly(capital: Decimal, days: Sequence[date]) -> dict[int, Decimal]:
    """Rang de chaque achat → montant, frais compris. Parts égales, au centime près ; leur total est exactement le capital."""
    opening = [i for i, day in enumerate(days) if i == 0 or (day.year, day.month) != (days[i - 1].year, days[i - 1].month)]
    until = [capital if k == len(opening) else _down(capital * k, Decimal(len(opening)), _CENT) for k in range(len(opening) + 1)]
    return {i: after - before for i, (before, after) in zip(opening, pairwise(until))}


def _down(total: Decimal, parts: Decimal, unit: Decimal) -> Decimal:
    return _DOWN.quantize(_DOWN.divide(total, parts), unit)


def _simulate(rules: Rules, period: Sequence[Session], deposits: dict[int, Decimal],
              spend: Callable[[int, bool], Decimal | None]) -> Outcome:
    """`spend` : somme à placer à l'ouverture, frais compris et dans la limite de l'argent disponible ; None pour tout vendre.
    `deposits` : sommes que la règle prévoit de placer, pour le taux par an."""
    cash, shares, fee = rules.capital, Decimal(0), rules.fee
    orders: list[Order] = []
    values: list[Decimal] = []
    shares_of_value: list[float] = []
    refused = False
    for i, session in enumerate(period):
        put = spend(i, shares > 0)
        if put != 0:
            price = session.open
            if price is None or price <= 0:
                raise StrategyError("missing_prices")
            # Un ordre que l'argent ne couvre pas n'est pas passé : pas de découvert, pas d'achat réduit à ses frais.
            quantity = -shares if put is None else _down(min(put, cash) - fee, price, _SHARE_UNIT)
            left = cash - quantity * price - fee
            if left < 0 or (put is not None and quantity <= 0):
                refused = True
            else:
                cash, shares = left, shares + quantity
                orders.append(Order(session.day, quantity, price))
        invested = shares * session.close
        values.append(cash + invested)
        shares_of_value.append(float(invested) / float(values[-1]) if values[-1] else 0.0)
    paid = [((period[-1].day - period[i].day).days / 365, float(part)) for i, part in deposits.items()]
    return Outcome(values, orders, fee * len(orders), refused, (float(values[-1]) / float(rules.capital) - 1) * 100,
                   _yearly(paid, float(values[-1])), _worst_fall([rules.capital, *values]),
                   sum(shares_of_value) / len(shares_of_value) * 100)


def _worst_fall(values: Sequence[Decimal]) -> float:
    """Plus forte baisse depuis un sommet, en pourcentage négatif."""
    tops = accumulate(values, max)
    return min((float(value) / float(top) - 1) * 100 for value, top in zip(values, tops))


def _yearly(paid: list[tuple[float, float]], value: float) -> float | None:
    """Taux par an qui mène des sommes placées (années écoulées, montant) à `value`, en pourcentage ; None s'il n'y en a pas."""
    def worth(rate: float) -> float:
        return sum(part * (1 + rate) ** years for years, part in paid)

    low, high = -0.9999, 1000.0
    if not worth(low) < value < worth(high):
        return None
    for _ in range(100):  # worth augmente avec le taux : chaque tour divise l'intervalle par deux
        middle = (low + high) / 2
        low, high = (middle, high) if worth(middle) < value else (low, middle)
    return low * 100
