"""Tout ce que le serveur désigne par un code doit avoir un texte dans chaque langue de l'interface."""

import json
import re
from concurrent.futures import ThreadPoolExecutor

import pytest
from conftest import BACKEND

import app
import errors
import ledger_api
import macro
import options as opt
import screens
import tax_api
from errors import DataError

LOCALES = {p.stem: json.loads(p.read_text(encoding="utf-8"))
           for p in (BACKEND.parent / "frontend" / "src" / "locales").glob("*.json")}


def expected_keys() -> set[str]:
    keys = {f"error.{code}" for code in errors.CODES}
    keys |= {f"market.{group}" for group in app.MARKET_GROUPS}
    keys |= {f"movers.{kind}" for kind in opt.MOVERS}
    keys |= {f"news.mock.{n}" for n in range(1, app.MOCK_NEWS + 1)}
    keys |= {f"policy.{series}" for series in macro.POLICY}
    keys |= {f"vix.term.{days}" for days, _ in screens.VIX_TERM}
    keys |= {f"curve.label.{region}" for region in screens.REGIONS}
    sources = {app.MOCK, "MIXED", "FRED", "FRED_ECB", app.LiveProvider.source}
    sources |= {spec["source"] for spec in screens.REGIONS.values()}
    for region, spec in macro.REGIONS.items():
        keys.add(f"region.{region}")
        for ind in spec["indicators"]:
            keys |= {f"macro.{region}.{ind.id}", f"macro.{region}.{ind.id}.note"}
            sources.add(ind.source)
    symbols = {s for group in app.MARKET_GROUPS.values() for s in group}
    for name, spec in screens.SCREENS.items():
        keys.add(f"screen.{name}")
        for group, items in [*spec["groups"], *([spec["heatmap"]] if "heatmap" in spec else [])]:
            keys.add(f"group.{group}")
            symbols |= {s for s, _ in items}
    # Un titre sans nom commun à toutes les langues doit être traduit.
    keys |= {f"name.{s}" for s in symbols if s not in app.NAMES}
    return keys | {f"source.{s}" for s in sources}


@pytest.mark.parametrize("lang", sorted(LOCALES))
def test_every_code_is_translated(lang):
    assert expected_keys() - LOCALES[lang].keys() == set()


def test_no_translation_is_left_without_a_code():
    prefixes = ("error.", "group.", "macro.", "name.", "policy.", "source.", "vix.term.")
    front_only = {"error.unreachable", "error.unreachable_dev", "error.http"}  # erreurs de l'interface elle-même
    unused = {k for k in LOCALES["fr"] if k.startswith(prefixes)} - expected_keys() - front_only
    assert unused == set()


def test_every_error_code_used_is_declared():
    used = set()
    for file in BACKEND.glob("*.py"):
        used |= set(re.findall(r'(?:DataError\(|detail\(|http_error\(\d+, )"(\w+)"', file.read_text(encoding="utf-8")))
    assert used | ledger_api.CODES | tax_api.CODES == errors.CODES


@pytest.mark.parametrize("failure, reason", [
    (DataError("no_data", symbol="AAPL"), {"code": "no_data", "params": {"symbol": "AAPL"}}),
    (TimeoutError(), {"code": "timeout", "params": {}}),
    (ValueError("Too Many Requests"), "Too Many Requests"),
])
def test_a_live_failure_gives_its_cause(monkeypatch, failure, reason):
    def quotes(symbols):
        raise failure
    monkeypatch.setattr(app, "MODE", "live")
    monkeypatch.setattr(app, "live", type("Live", (), {"quotes": staticmethod(quotes), "source": "YAHOO"}))
    monkeypatch.setattr(app, "_pool", ThreadPoolExecutor(max_workers=1))
    with pytest.raises(app.HTTPException) as error:
        app.fetch("quotes", ["AAPL"])
    assert error.value.status_code == 502
    assert error.value.detail == {"code": "live_unavailable", "params": {}, "reason": reason}
