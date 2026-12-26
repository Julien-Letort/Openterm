import base64
import os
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
                                  "/docs", "/openapi.json", "/inconnu"])
def test_everything_requires_the_password(path):
    response = client.get(path)
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Basic ")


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


public = TestClient(serve.PublicAddress(serve.app, "tradingdata.fr"), follow_redirects=False)


@pytest.mark.parametrize("url, proto", [
    ("https://www.tradingdata.fr", "https"), ("http://www.tradingdata.fr", "http"), ("http://tradingdata.fr", "http"),
])
def test_other_addresses_lead_to_the_public_one(url, proto):
    response = public.get(f"{url}/a%20b?symbols=MC.PA,%5EFCHI", headers={"X-Forwarded-Proto": proto})
    assert response.status_code == 308
    assert response.headers["location"] == "https://tradingdata.fr/a%20b?symbols=MC.PA,%5EFCHI"


@pytest.mark.parametrize("host", ["tradingdata.fr", "openterm-abc.run.app", "www.example.com"])
def test_the_public_address_still_requires_the_password(host):
    headers = {"Host": host, "X-Forwarded-Proto": "https"}
    assert public.get("/api/status", headers=headers).status_code == 401
    assert public.get("/api/status", headers={**headers, **GOOD}).status_code == 200


def test_search_engines_ignore_sites_without_a_public_address():
    assert client.get("/", headers=GOOD).headers["x-robots-tag"] == "noindex"
    assert client.get("/").headers["x-robots-tag"] == "noindex"


@pytest.mark.parametrize("password", ["", "\n"])
def test_refuses_to_start_without_password(password):
    result = subprocess.run([sys.executable, "-c", "import serve"], cwd=BACKEND, capture_output=True,
                            env={**os.environ, "OPENTERM_PASSWORD": password, "PYTHONIOENCODING": "utf-8"})
    assert result.returncode != 0
    assert b"OPENTERM_PASSWORD" in result.stderr
