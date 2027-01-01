import base64
import json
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


def loaded(page: str) -> set[str]:
    """Fichiers du site que la page charge (feuilles de style, images, scripts), image de partage comprise."""
    tags = re.findall(r"<(?:link|script|img|source|meta property=\"og:image\")[^>]*>", page)
    urls = [url for tag in tags for url in re.findall(r'(?:href|src|srcset|content)="([^"]+)"', tag)]
    return {url.removeprefix("https://tradingdata.fr") for url in urls}


def basic(credentials: str) -> dict[str, str]:
    return {"Authorization": "Basic " + base64.b64encode(credentials.encode()).decode()}


GOOD = basic("testeur:clé:secrète")


@pytest.mark.parametrize("path", ["/", "/assets/index-abc.js", "/api/status", "/api/quotes?symbols=AAPL",
                                  "/docs", "/openapi.json", "/inconnu", "/demo", "/terms.fr.html/",
                                  "/terms.fr.html/../index.html", "/terms.fr.html%2f..%2findex.html",
                                  "/x?/terms.fr.html", "/confidentialite.html/",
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
    assert f'href="{path}"' in client.get("/", headers={"Accept-Language": lang}).text  # lien si l'on annule la saisie du mot de passe
    # Rien d'autre à charger : le reste exige le mot de passe.
    assert "/logo.svg" in loaded(page) and loaded(page) <= serve.PUBLIC
    # Tout ce que l'interface garde dans le navigateur doit être décrit.
    code = "".join(f.read_text(encoding="utf-8") for f in source.rglob("*.ts*"))
    assert set(re.findall(r"'(openterm\.\w+)'", code)) == set(re.findall(r"<code>(openterm\.\w+)</code>", page))


@pytest.mark.parametrize("lang", sorted(LOCALES))
def test_legal_notice_in_each_language(lang):
    path = LOCALES[lang]["notice.page"]
    page = client.get(path).text
    assert f'<html lang="{lang}">' in page and f'href="{path}"' in client.get("/", headers={"Accept-Language": lang}).text
    assert "/logo.svg" in loaded(page) and loaded(page) <= serve.PUBLIC
    links = set(re.findall(r'href="(/[^"]+\.html)"', page))
    others = {LOCALES[other]["notice.page"] for other in LOCALES if other != lang}
    assert links == {f"/terms.{lang}.html", LOCALES[lang]["privacy.page"], *others}


@pytest.mark.parametrize("lang", sorted(LOCALES))
def test_legal_notice_is_complete(lang):
    """Bloque le déploiement tant qu'il reste des informations obligatoires à compléter."""
    missing = re.findall(r"<mark>(.*?)</mark>", client.get(LOCALES[lang]["notice.page"]).text)
    assert not missing, f"À compléter dans {LOCALES[lang]['notice.page']} : {missing}"


TERMS = [f"/terms.{lang}.html" for lang in sorted(LOCALES)]


@pytest.mark.parametrize("path", TERMS)
def test_terms_are_public_in_every_language(path):
    page = client.get(path)
    assert page.status_code == 200 and "Artware Solutions LLC" in page.text
    # Le reste de l'interface exige le mot de passe : la page ne charge que des fichiers publics.
    assert not re.search(r"<(script|style)", page.text)
    assert "/logo.svg" in loaded(page.text) and loaded(page.text) <= serve.PUBLIC
    css = client.get("/terms.css")
    assert css.status_code == 200 and not re.search(r"@import|url\(", css.text)


def test_terms_have_the_same_structure_in_every_language():
    def structure(path):
        return re.findall(r"<(h1|h2|p|ul|li|mark|strong)\b", client.get(path).text)
    assert all(structure(path) == structure(TERMS[0]) for path in TERMS)


def test_logo_and_icons_need_no_password():
    assert "/logo.svg" in loaded(client.get("/").text) and loaded(client.get("/").text) <= serve.PUBLIC
    # L'interface elle-même : le navigateur demande son manifeste et ses icônes sans s'identifier.
    interface = (BACKEND.parent / "frontend" / "index.html").read_text(encoding="utf-8")
    assert loaded(interface) - {"/src/main.tsx"} <= serve.PUBLIC
    assert {icon["src"] for icon in client.get("/manifest.webmanifest").json()["icons"]} <= serve.PUBLIC


@pytest.mark.parametrize("lang", sorted(LOCALES))
def test_sign_in_page_links_to_the_terms(lang):
    response = client.get("/", headers={"Accept-Language": lang})
    assert response.status_code == 401 and f'<html lang="{lang}">' in response.text
    assert response.headers["content-type"].startswith("text/html")
    assert [path for path in TERMS if f'href="{path}"' in response.text] == [f"/terms.{lang}.html"]


@pytest.mark.parametrize("headers", [
    basic("testeur:faux"), basic("autre:clé:secrète"), basic("testeur:"), basic(""),
    {"Authorization": "Basic"}, {"Authorization": "Basic %%%"}, {"Authorization": "Bearer clef"},
])
def test_bad_credentials_are_refused(headers):
    assert client.get("/api/status", headers=headers).status_code == 401


def test_interface_and_api_with_the_password():
    page = client.get("/", headers=GOOD)
    assert page.status_code == 200 and "<title>tradingdata.fr</title>" in page.text
    assert page.headers["cache-control"] == "no-cache"
    assert "immutable" in client.get("/assets/index-abc.js", headers=GOOD).headers["cache-control"]
    assert client.get("/api/status", headers=GOOD).json()["mode"] == "mock"
    assert client.get("/api/quotes?symbols=AAPL", headers=GOOD).json()["data"][0]["symbol"] == "AAPL"
    assert client.get("/inconnu", headers=GOOD).status_code == 404


def test_password_prompt_shows_the_name():
    assert client.get("/").headers["www-authenticate"] == 'Basic realm="tradingdata.fr", charset="UTF-8"'


@pytest.mark.parametrize("path", ["start.py", ".github/workflows/ci.yml"])
def test_checks_look_for_the_title_of_the_interface(path):
    root = BACKEND.parent
    title = re.search(r"<title>.+</title>", (root / "frontend" / "index.html").read_text(encoding="utf-8"))[0]
    assert title in (root / path).read_text(encoding="utf-8")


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
