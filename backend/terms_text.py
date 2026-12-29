"""Texte et version des conditions d'utilisation, sans dépendance : utilisé par le serveur et par GitHub Actions.

    python backend/terms_text.py check COMMIT      le texte a changé depuis COMMIT : la version aussi ?
    python backend/terms_text.py export DOSSIER    pages telles que publiées, et texte de la release GitHub

frontend/public/terms.json contient la version (« 2.1 »), sa date d'effet (« 2027-01-31 ») et un résumé des changements,
en anglais. Version vide : le texte est un projet. Passer de 1.x à 2.0 redemande l'accord de tous ; de 1.0 à 1.1, non.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path

PUBLIC = Path(__file__).resolve().parent.parent / "frontend" / "public"
# Affiché à la place de la version et de la date tant que le texte est un projet.
TO_SET = {"fr": "à fixer", "en": "to be set", "es": "por fijar"}


def number(version: str) -> tuple[int, int]:
    if not re.fullmatch(r"[1-9][0-9]*\.(0|[1-9][0-9]*)", version):
        raise ValueError(f"terms.json : version « {version} » invalide, attendu par exemple 1.0")
    major, minor = version.split(".")
    return int(major), int(minor)


@dataclass(frozen=True)
class Document:
    version: str
    effective: str
    changes: str
    sources: dict[str, str]  # langue → contenu de terms.LANGUE.html

    def __post_init__(self) -> None:
        if self.version:
            number(self.version)
            date.fromisoformat(self.effective)
            if not self.changes.strip():
                raise ValueError("terms.json : résumer les changements dans « changes »")
            for lang in self.sources:
                if "<mark>" in self.page(lang):
                    raise ValueError(f"terms.{lang}.html : il reste des passages à compléter (<mark>)")

    @property
    def major(self) -> str:
        """Ce que les gens acceptent : « 2 » pour toutes les versions 2.x."""
        return str(number(self.version)[0])

    def page(self, lang: str) -> str:
        """Page telle que publiée."""
        text = self.sources[lang]
        if self.version:
            text = re.sub(r" *<!-- draft -->.*?<!-- /draft -->\n*", "", text, flags=re.S)
        to_set = f"<mark>{TO_SET[lang]}</mark>"
        return text.replace("@version@", self.version or to_set).replace("@effective@", self.effective or to_set)

    def sha256(self, lang: str) -> str:
        """Empreinte de la page publiée, la même que « sha256sum » sur le fichier de la release."""
        return hashlib.sha256(self.page(lang).encode()).hexdigest()


def parse(settings: str, sources: dict[str, str]) -> Document:
    return Document(**json.loads(settings), sources=sources)


def load(folder: Path = PUBLIC) -> Document:
    return parse((folder / "terms.json").read_text(encoding="utf-8"),
                 {lang: (folder / f"terms.{lang}.html").read_text(encoding="utf-8") for lang in TO_SET})


def problem(before: Document, after: Document) -> str | None:
    """Ce qui empêche de publier `after` à la place de `before`."""
    if not before.version:
        return None
    if not after.version:
        return "Published terms cannot become a draft again: restore the version in terms.json."
    if after.version == before.version:
        if (after.sources, after.effective) != (before.sources, before.effective):
            return (f"The terms changed but are still version {after.version}. In terms.json, raise the major number if "
                    "the change affects anyone's rights or obligations (everyone is asked again), else the minor one.")
        return None
    major, minor = number(before.version)
    if number(after.version) not in ((major, minor + 1), (major + 1, 0)):
        return f"After version {before.version} comes {major}.{minor + 1} or {major + 1}.0, not {after.version}."
    if after.effective < before.effective:
        return f"Version {after.version} takes effect before version {before.version}: check the date in terms.json."
    return None


def at(commit: str) -> Document | None:
    """Conditions à ce commit ; None s'il n'avait pas encore terms.json."""
    def show(name: str) -> str:
        return subprocess.run(["git", "show", f"{commit}:frontend/public/{name}"], cwd=PUBLIC, check=True,
                              capture_output=True, encoding="utf-8").stdout
    subprocess.run(["git", "cat-file", "-e", f"{commit}^{{commit}}"], cwd=PUBLIC, check=True)  # commit inconnu : échec
    listed = subprocess.run(["git", "ls-tree", "--name-only", commit, "terms.json"], cwd=PUBLIC, check=True,
                            capture_output=True, encoding="utf-8").stdout
    if not listed.strip():
        return None
    return parse(show("terms.json"), {lang: show(f"terms.{lang}.html") for lang in TO_SET})


def notes(document: Document) -> str:
    asked = number(document.version)[1] == 0
    hashes = "\n".join(f"{document.sha256(lang)}  terms.{lang}.html" for lang in document.sources)
    return (f"{document.changes.strip()}\n\nIn force since {document.effective}. "
            + ("Everyone is asked to accept this version." if asked else
               f"Minor change: people who accepted version {document.major}.x are not asked again.")
            + f"\n\nThe attached pages are the published ones. SHA-256, saved with each acceptance:\n\n```\n{hashes}\n```\n")


def main(command: str, argument: str) -> int:
    document = load()
    if command == "check":
        before = at(argument)
        error = problem(before, document) if before else None
        if error:
            print(f"::error::{error}")
            return 1
        print(f"Terms: version {document.version or '(draft)'}")
    elif command == "export":
        folder = Path(argument)
        folder.mkdir(parents=True, exist_ok=True)
        for lang in document.sources:
            (folder / f"terms.{lang}.html").write_text(document.page(lang), encoding="utf-8", newline="\n")
        (folder / "notes.md").write_text(notes(document), encoding="utf-8", newline="\n")
    else:
        raise SystemExit(__doc__)
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    sys.exit(main(*sys.argv[1:]))
