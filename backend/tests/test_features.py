"""L'interrupteur des données personnelles qui ne sont pas encore chiffrées."""

import os
import subprocess
import sys

import pytest
from conftest import BACKEND
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

import features

app = FastAPI()


@app.get("/new", dependencies=[Depends(features.new_personal_data)])
def new() -> str:
    return "ok"


@pytest.mark.parametrize("is_open, status", [(True, 200), (False, 404)])
def test_the_switch(monkeypatch, is_open, status):
    monkeypatch.setattr(features, "OPEN", is_open)
    response = TestClient(app).get("/new")
    assert response.status_code == status
    if not is_open:
        assert response.json() == {"detail": {"code": "not_available", "params": {}}}


@pytest.mark.parametrize("value, expected", [(None, "False"), ("", "False"), ("off", "False"), ("1", "False"), ("on", "True")])
def test_closed_unless_it_is_turned_on(value, expected):
    env = {k: v for k, v in os.environ.items() if k != "OPENTERM_UNENCRYPTED"}
    if value is not None:
        env["OPENTERM_UNENCRYPTED"] = value
    done = subprocess.run([sys.executable, "-c", "import features; print(features.OPEN)"], cwd=BACKEND, env=env,
                          capture_output=True, text=True, check=True)
    assert done.stdout.strip() == expected


def test_closed_in_production_and_open_on_previews():
    workflows = BACKEND.parent / ".github" / "workflows"
    assert "OPENTERM_UNENCRYPTED" not in (workflows / "deploy.yml").read_text(encoding="utf-8")
    assert "OPENTERM_UNENCRYPTED=on" in (workflows / "preview.yml").read_text(encoding="utf-8")
