import base64
import os
import re
import subprocess
import sys

import pytest
from conftest import BACKEND
from starlette.testclient import TestClient
from test_locales import LOCALES

import serve

client = TestClient(serve.app)


def basic(credentials: str) -> dict[str, str]:
    return {"Authorization": "Basic " + base64.b64encode(credentials.encode()).decode()}


GOOD = basic("testeur:clé:secrète")


@pytest.mark.parametrize("path", ["/", "/assets/index-abc.js", "/api/status", "/api/quotes?symbols=AAPL",
                                  "/docs", "/openapi.json", "/inconnu", "/terms.fr.html/",
                                  "/terms.fr.html/../index.html", "/terms.fr.html%2f..%2findex.html",
                                  "/x?/terms.fr.html"])
def test_everything_requires_the_password(path):
    response = client.get(path)
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Basic ")


TERMS = [f"/terms.{lang}.html" for lang in sorted(LOCALES)]


@pytest.mark.parametrize("path", TERMS)
def test_terms_are_public_in_every_language(path):
    page = client.get(path)
    assert page.status_code == 200 and "Artware Solutions LLC" in page.text
    # Le reste de l'interface exige le mot de passe : la page ne charge que des fichiers publics.
    assert not re.search(r"<(script|img|style)", page.text)
    assert re.findall(r'<link [^>]*href="([^"]+)"', page.text) == ["/terms.css"]
    css = client.get("/terms.css")
    assert css.status_code == 200 and not re.search(r"@import|url\(", css.text)


def test_terms_have_the_same_structure_in_every_language():
    def structure(path):
        return re.findall(r"<(h1|h2|p|ul|li|mark|strong)\b", client.get(path).text)
    assert all(structure(path) == structure(TERMS[0]) for path in TERMS)


def test_sign_in_page_links_to_the_terms():
    response = client.get("/")
    assert response.status_code == 401
    assert response.headers["content-type"].startswith("text/html")
    assert all(f'href="{path}"' in response.text for path in TERMS)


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
