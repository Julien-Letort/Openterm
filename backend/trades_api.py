"""Adresse du module trades, sous /api/trades : l'essai d'une stratégie sur les cours passés.

Rien n'est enregistré. Les cours viennent de prices.py, qui n'en donne jamais de simulés : avec TERMINAL_DATA=mock, la
réponse est donc price_unavailable. Un essai peut télécharger 45 ans de cours, et le serveur n'a qu'un processus : voir Turns.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from typing import Any

from fastapi import APIRouter, Body, Request

import prices
import trades
from account import signed_in
from errors import http_error

router = APIRouter(prefix="/api/trades")


class Turns:
    """Limite les essais, donc aussi les symboles téléchargés : un seul à la fois par personne, quelques-uns en tout.

    Au-delà, l'essai est refusé tout de suite : en attente, il occuperait l'un des fils que toutes les adresses partagent.
    En mémoire, l'heure des essais de la dernière heure, et non leur contenu.
    """
    TOGETHER = 4
    LIMITS = ((60, 10), (3600, 60))  # (secondes, essais par personne)

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.running: set[str] = set()
        self.past: dict[str, deque[float]] = {}

    @contextmanager
    def turn(self, user_id: str) -> Iterator[None]:
        with self.lock:
            now, hour = time.monotonic(), self.LIMITS[-1][0]
            self.past = {user: times for user, times in self.past.items() if now - times[-1] < hour}
            times = self.past.get(user_id, deque(maxlen=self.LIMITS[-1][1]))
            if (user_id in self.running or len(self.running) >= self.TOGETHER
                    or any(sum(now - t < seconds for t in times) >= most for seconds, most in self.LIMITS)):
                raise http_error(429, "too_many_tests")
            times.append(now)
            self.past[user_id] = times
            self.running.add(user_id)
        try:
            yield
        finally:
            with self.lock:
                self.running.discard(user_id)


turns = Turns()


@router.post("/strategies/test")
def test_strategy(request: Request, record: dict[str, Any] = Body()) -> dict:
    """Essaie une règle sur un titre. Montants dans la monnaie du titre ; nombres en texte. Voir « Strategies » dans le README."""
    user = signed_in(request)
    symbol = record.pop("symbol", None)
    symbol = symbol.upper() if isinstance(symbol, str) else ""
    if not prices.SYMBOL.fullmatch(symbol) or prices.ISIN.fullmatch(symbol):
        raise http_error(422, "invalid_symbol")
    try:
        rules = trades.read_rules(record)
        with turns.turn(user["id"]):
            today = date.today()
            found = prices.history(symbol, trades.needed_from(rules, today), adjusted=True)
            if found is None:
                raise http_error(502, "price_unavailable", symbol=symbol)
            result = trades.run(rules, [trades.Session(p.day, p.open, p.close) for p in found], today)
    except trades.StrategyError as exc:
        raise http_error(422, exc.code) from None
    return {
        "source": prices.source.code, "symbol": symbol, "currency": found[-1].currency,
        "from": result.days[0].isoformat(), "to": result.days[-1].isoformat(), "sessions": len(result.days),
        "filled_at": "next_open", "limits": result.limits,
        "strategy": _written(result.strategy), "holding": _written(result.holding),
        "days": [day.isoformat() for day in result.days],
        "lines": {"strategy": _line(result.strategy, rules), "holding": _line(result.holding, rules)},
    }


def _written(outcome: trades.Outcome) -> dict:
    """Seuls endroits arrondis, avec _line : la valeur au centime et les pourcentages à deux décimales."""
    return {"value": _text(outcome.values[-1]), "fees": format(outcome.fees, "f"), "orders": len(outcome.orders),
            "pct": _text(outcome.pct), "yearly_pct": None if outcome.yearly_pct is None else _text(outcome.yearly_pct),
            "worst_fall_pct": _text(outcome.worst_fall), "invested_pct": _text(outcome.invested_pct)}


def _line(outcome: trades.Outcome, rules: trades.Rules) -> list[str]:
    """Base 100 : le capital au début."""
    return [_text(float(value) / float(rules.capital) * 100) for value in outcome.values]


def _text(value: Any) -> str:
    text = f"{value:.2f}"
    return "0.00" if text == "-0.00" else text
