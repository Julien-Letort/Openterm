import base64
import json
import os
import re
import subprocess
import sys

import pytest
from conftest import BACKEND
from starlette.testclient import TestClient

import serve

client = TestClient(serve.app)


def basic(credentials: str) -> dict[str, str]:
    return {"Authorization": "Basic " + base64.b64encode(credentials.encode()).decode()}


GOOD = basic("testeur:clé:secrète")


@pytest.mark.parametrize("path", ["/", "/assets/index-abc.js", "/api/status", "/api/quotes?symbols=AAPL",
                                  "/docs", "/openapi.json", "/inconnu", "/confidentialite.html/",
                                  "/confidentialite.html/../index.html", "/confidentialite.html%2F..%2Findex.html",
                                  "//confidentialite.html", "/CONFIDENTIALITE.html"])
def test_everything_requires_the_password(path):
    response = client.get(path)
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Basic ")


@pytest.mark.parametrize("path", sorted(serve.PUBLIC))
def test_public_files_need_no_password(path):
    assert client.get(path).status_code == 200
    assert client.head(path).status_code == 200
    assert client.post(path).status_code == 401


@pytest.mark.parametrize("lang", ["fr", "en", "es"])
def test_privacy_policy_in_each_language(lang):
    source = BACKEND.parent / "frontend" / "src"
    path = json.loads((source / "locales" / f"{lang}.json").read_text(encoding="utf-8"))["privacy.page"]
    page = client.get(path).text
    assert f'<html lang="{lang}">' in page
    assert f'href="{path}"' in client.get("/").text  # lien si l'on annule la saisie du mot de passe
    # Rien d'autre à charger : le reste exige le mot de passe.
    assert re.findall(r'<(?:link|script|img)[^>]+(?:href|src)="([^"]+)"', page) == ["/legal.css"]
    # Tout ce que l'interface garde dans le navigateur doit être décrit.
    code = "".join(f.read_text(encoding="utf-8") for f in source.rglob("*.ts*"))
    assert set(re.findall(r"'(openterm\.\w+)'", code)) == set(re.findall(r"<code>(openterm\.\w+)</code>", page))


@pytest.mark.parametrize("headers", [
    basic("testeur:faux"), basic("autre:clé:secrète"), basic("testeur:"), basic(""),
    {"Authorization": "Basic"}, {"Authorization": "Basic %%%"}, {"Authorization": "Bearer clef"},
])
def test_bad_credentials_are_refused(headers):
    assert client.get("/api/status", headers=headers).status_code == 401


def test_interface_and_api_with_the_password():
    page = client.get("/", headers=GOOD)
    assert page.status_code == 200 and "OpenTerm" in page.text
    assert page.headers["cache-control"] == "no-cache"
    assert "immutable" in client.get("/assets/index-abc.js", headers=GOOD).headers["cache-control"]
    assert client.get("/api/status", headers=GOOD).json()["mode"] == "mock"
    assert client.get("/api/quotes?symbols=AAPL", headers=GOOD).json()["data"][0]["symbol"] == "AAPL"
    assert client.get("/inconnu", headers=GOOD).status_code == 404


def test_other_sites_are_not_allowed():
    response = client.get("/api/status", headers={**GOOD, "Origin": "https://example.com"})
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("password", ["", "\n"])
def test_refuses_to_start_without_password(password):
    result = subprocess.run([sys.executable, "-c", "import serve"], cwd=BACKEND, capture_output=True,
                            env={**os.environ, "OPENTERM_PASSWORD": password, "PYTHONIOENCODING": "utf-8"})
    assert result.returncode != 0
    assert b"OPENTERM_PASSWORD" in result.stderr
