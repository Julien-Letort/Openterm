"""Erreurs destinées à l'interface : un code et ses paramètres, jamais une phrase.

L'interface les traduit avec les clés « error.CODE » de frontend/src/locales/.
"""

from __future__ import annotations

from fastapi import HTTPException

# Tous les codes possibles : un test vérifie que chacun est traduit.
CODES = {
    "account_not_changed", "account_not_editable", "confirm_identity", "currency_in_use", "deletion_failed",
    "deletion_unavailable", "empty_curve", "empty_screen", "empty_series", "in_use", "incomplete", "invalid_account",
    "invalid_amount", "invalid_currency", "invalid_date", "invalid_instrument", "invalid_isin", "invalid_price",
    "invalid_search", "invalid_split", "invalid_strategy", "invalid_symbol", "invalid_transaction", "ledger_full",
    "ledger_unavailable", "live_unavailable", "missing_prices", "no_closes", "no_data", "no_expirations",
    "no_indicators", "no_news", "no_quotes", "no_recent_data", "no_symbol", "no_time_zone", "not_available",
    "other_currency", "password_link_failed", "paused", "picture_not_changed", "picture_too_large",
    "picture_unreadable", "preferences_not_saved", "price_unavailable", "profile_not_found", "signed_out", "timeout",
    "too_little_history", "too_many_tests", "unknown_account", "unknown_instrument", "unknown_interval", "unknown_list",
    "unknown_period", "unknown_region", "unknown_screen",
}


def detail(code: str, **params: str) -> dict:
    if code not in CODES:
        raise ValueError(f"code d'erreur non déclaré : {code}")
    return {"code": code, "params": params}


class DataError(RuntimeError):
    """La source a répondu, mais sans données utilisables."""

    def __init__(self, code: str, **params: str) -> None:
        self.detail = detail(code, **params)
        super().__init__(" ".join([code, *params.values()]))


def http_error(status: int, code: str, **params: str) -> HTTPException:
    return HTTPException(status, detail(code, **params))


def live_error(exc: Exception) -> HTTPException:
    """Panne de la source : la cause est une erreur connue, ou le message brut d'une bibliothèque."""
    if isinstance(exc, TimeoutError):
        exc = DataError("timeout")
    reason = exc.detail if isinstance(exc, DataError) else str(exc) or type(exc).__name__
    return HTTPException(502, {**detail("live_unavailable"), "reason": reason})
