"""Le stockage commun des données personnelles, avec un vrai Firestore local : voir test_preferences.py."""

import ast
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from conftest import BACKEND
from test_modules import imported
from test_preferences import emulator

import account
import personal
import preferences
from personal import Records, Refused


@pytest.fixture
def base():
    return preferences.Store("essai")


@pytest.fixture
def person():
    return f"google-oauth2|a/b.{uuid.uuid4()}"


@emulator
def test_records_come_back_as_they_were(base, person):
    records = Records(base.document, "essais", 5)
    record = {"texte": "é « \n", "liste": [[1, 2], []], "objet": {"a.b": None, "": True}, "montant": "0.10", "nombre": 0.1}
    assert records.all(person) == {} and records.read(person, "a") is None
    records.write(person, "a", record)
    records.write(person, "b", {})
    assert records.read(person, "a") == record and records.all(person) == {"a": record, "b": {}}
    assert records.all(person + "x") == {} and Records(base.document, "autres", 5).all(person) == {}
    records.delete(person, "a")
    records.delete(person, "a")  # sans dommage une seconde fois
    records.change(person, "b", lambda _: None)
    records.change(person, "c", lambda _: None)
    assert records.all(person) == {}


@emulator
def test_limits(base, person, monkeypatch):
    records = Records(base.document, "essais", 2)
    records.write(person, "a", {})
    records.write(person, "b", {})
    with pytest.raises(Refused, match="limit_reached"):
        records.write(person, "c", {})
    records.write(person, "a", {"n": 1})  # modifier reste possible
    monkeypatch.setattr(personal, "SIZE", 20)
    with pytest.raises(Refused, match="limit_reached"):
        records.write(person, "a", {"n": "é" * 10})  # en octets, pas en caractères
    assert records.all(person) == {"a": {"n": 1}, "b": {}}
    for id in ("", "a/b", "..", "é", "a" * 65, "a\n"):
        with pytest.raises(Refused, match="incomplete"):
            records.read(person, id)


@emulator
def test_devices_changing_the_same_record_at_once(base, person):
    records = Records(base.document, "essais", 1)
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(lambda n: records.change(person, "a", lambda r: {**(r or {}), str(n): n}), range(5)))
    assert records.read(person, "a") == {str(n): n for n in range(5)}


@emulator
def test_erasing(base, person, monkeypatch):
    monkeypatch.setattr(personal, "BATCH", 2)
    records, others = Records(base.document, "essais", 9), Records(base.document, "autres", 9)
    for n in range(5):
        records.write(person, str(n), {})
    others.write(person, "a", {})
    records.write(person + "x", "a", {})
    records.erase(person)
    assert records.all(person) == {} and others.all(person) == {"a": {}}
    records.write(person, "a", {})
    account.Data(base).erase(person)  # suppression du compte : sous-collections comprises
    assert list(base.document(person).collections()) == []
    assert records.all(person + "x") == {"a": {}}


def test_modules_leave_the_database_to_this_file():
    """Le journal a son propre stockage, plus ancien."""
    for module in ("tax", "trades"):
        for path in (BACKEND / module).rglob("*.py"):
            source = path.read_text(encoding="utf-8")
            assert not [name for name in imported(source) if name.startswith("google")], path
            calls = {node.attr for node in ast.walk(ast.parse(source)) if isinstance(node, ast.Attribute)}
            assert not calls & {"collection", "collections", "stream"}, path
