"""Trades : pour l'instant, l'essai d'une stratégie sur les cours passés. Les idées et les ordres viendront (#74).

Le reste du serveur n'utilise que les noms ci-dessous (test_modules.py le vérifie).
"""

from trades.strategy import (
    AVERAGES, CODES, LIMITS, YEARS, Order, Outcome, Result, Rule, Rules, Session, StrategyError, needed_from, read_rules, run,
)

__all__ = [
    "AVERAGES", "CODES", "LIMITS", "YEARS", "Order", "Outcome", "Result", "Rule", "Rules", "Session", "StrategyError",
    "needed_from", "read_rules", "run",
]
