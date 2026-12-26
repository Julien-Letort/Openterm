#!/usr/bin/env python3
"""Lanceur de tradingdata.fr, pour Windows, macOS et Linux.

    python start.py        (Windows : py start.py)

1. Crée l'environnement Python (.venv) et installe les dépendances si besoin.
2. Installe les dépendances de l'interface (npm install) si besoin.
3. Démarre le serveur de données (port 8000) et vérifie qu'il répond.
4. Démarre l'interface (port 5173) et ouvre le navigateur.
Ctrl+C arrête tout.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
VENV = ROOT / ".venv"
WINDOWS = os.name == "nt"
VENV_PY = VENV / ("Scripts/python.exe" if WINDOWS else "bin/python")
API_PORT = 8000
UI_PORT = 5173
STATUS_URL = f"http://127.0.0.1:{API_PORT}/api/status"


def info(msg: str) -> None:
    print(f"[tradingdata.fr] {msg}", flush=True)


def fail(msg: str) -> None:
    print(f"\n[tradingdata.fr] ERREUR : {msg}\n", file=sys.stderr, flush=True)
    sys.exit(1)


def run(cmd: list[str], cwd: Path, what: str) -> None:
    info(f"{what}…")
    if subprocess.call(cmd, cwd=cwd, shell=False) != 0:
        fail(f"échec de l'étape « {what} » (commande : {' '.join(cmd)}).")


def port_busy(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def api_ok() -> bool:
    try:
        with urllib.request.urlopen(STATUS_URL, timeout=2) as r:
            return "mode" in json.load(r)
    except Exception:
        return False


def spawn(cmd: list[str], cwd: Path) -> subprocess.Popen:
    """Lance un processus dans son propre groupe, pour pouvoir l'arrêter avec ses enfants."""
    if WINDOWS:
        return subprocess.Popen(cmd, cwd=cwd, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
    return subprocess.Popen(cmd, cwd=cwd, start_new_session=True)


def stop(p: subprocess.Popen) -> None:
    """Arrête un processus et tous ses enfants (npm lance Vite comme sous-processus)."""
    if p.poll() is not None:
        return
    if WINDOWS:
        subprocess.call(["taskkill", "/T", "/F", "/PID", str(p.pid)],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    try:
        os.killpg(p.pid, signal.SIGTERM)
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def ui_is_openterm() -> bool:
    """Vrai si le port de l'interface est déjà occupé par une interface tradingdata.fr."""
    try:
        with urllib.request.urlopen(f"http://localhost:{UI_PORT}/", timeout=2) as r:
            return b"<title>tradingdata.fr</title>" in r.read()
    except Exception:
        return False


def setup_python() -> None:
    if sys.version_info < (3, 10):
        fail(f"Python 3.10 ou plus est requis (version actuelle : {sys.version.split()[0]}).")
    if not VENV_PY.exists():
        info("Création de l'environnement Python (.venv)…")
        if VENV.exists():
            shutil.rmtree(VENV)  # environnement incomplet d'un essai précédent
        if subprocess.call([sys.executable, "-m", "venv", str(VENV)]) != 0:
            fail("impossible de créer .venv. Sous Debian/Ubuntu : sudo apt install python3-venv")
    # On vérifie les imports plutôt que l'existence du dossier : une installation
    # interrompue est ainsi réparée au lancement suivant.
    if subprocess.call([str(VENV_PY), "-c", "import fastapi, uvicorn, yfinance"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) != 0:
        run([str(VENV_PY), "-m", "pip", "install", "-r", str(BACKEND / "requirements.txt")], ROOT,
            "Installation des dépendances Python")


def setup_node() -> str:
    npm = shutil.which("npm")
    if not npm:
        fail("Node.js (npm) est introuvable. Installez Node 20 ou plus : https://nodejs.org")
    # npm tient à jour node_modules/.package-lock.json : s'il est plus ancien que
    # package-lock.json (après un git pull qui ajoute une dépendance), on réinstalle.
    lock = FRONTEND / "package-lock.json"
    installed = FRONTEND / "node_modules" / ".package-lock.json"
    if not installed.exists() or (lock.exists() and lock.stat().st_mtime > installed.stat().st_mtime):
        run([npm, "install"], FRONTEND, "Installation des dépendances de l'interface (npm install)")
    return npm


def start_backend() -> subprocess.Popen | None:
    if api_ok():
        info(f"Serveur de données déjà lancé sur le port {API_PORT}, je le réutilise.")
        return None
    if port_busy(API_PORT):
        fail(f"le port {API_PORT} est occupé par un autre programme. Fermez-le puis relancez.")
    info(f"Démarrage du serveur de données (port {API_PORT})…")
    proc = spawn([str(VENV_PY), "-m", "uvicorn", "app:app", "--host", "127.0.0.1",
                  "--port", str(API_PORT)], BACKEND)
    for _ in range(60):
        if proc.poll() is not None:
            fail("le serveur de données s'est arrêté au démarrage : lisez le message d'erreur juste au-dessus.")
        if api_ok():
            info("Serveur de données prêt.")
            return proc
        time.sleep(0.5)
    stop(proc)
    fail(f"le serveur de données ne répond pas sur {STATUS_URL} après 30 s.")
    return None


def _stop(*_: object) -> None:
    raise KeyboardInterrupt


def main() -> None:
    os.chdir(ROOT)
    # Arrêt par fermeture de la fenêtre ou « kill » : on arrête aussi les deux serveurs.
    for sig in ("SIGTERM", "SIGHUP", "SIGBREAK"):
        if hasattr(signal, sig):
            signal.signal(getattr(signal, sig), _stop)
    setup_python()
    npm = setup_node()
    # Vérifié avant de démarrer quoi que ce soit, pour ne rien laisser tourner en cas d'échec.
    reuse_ui = ui_is_openterm()
    if not reuse_ui and port_busy(UI_PORT):
        fail(f"le port {UI_PORT} est occupé par un autre programme. "
             + (f"Trouvez-le avec « netstat -ano | findstr :{UI_PORT} » puis « Stop-Process -Id <PID> »."
                if WINDOWS else f"Trouvez-le avec « lsof -i :{UI_PORT} » puis « kill <PID> »."))
    api = start_backend()
    ui: subprocess.Popen | None = None
    if reuse_ui:
        # Interface restée ouverte d'un lancement précédent : elle relaie déjà vers le port 8000.
        info(f"Interface déjà lancée sur http://localhost:{UI_PORT}, je la réutilise.")
        webbrowser.open(f"http://localhost:{UI_PORT}")
    else:
        ui = spawn([npm, "run", "dev", "--", "--port", str(UI_PORT), "--open"], FRONTEND)
    info(f"tradingdata.fr : http://localhost:{UI_PORT}  (Ctrl+C pour tout arrêter)")
    try:
        while True:
            if api and api.poll() is not None:
                info("Le serveur de données s'est arrêté : lisez le message d'erreur ci-dessus.")
                break
            if ui and ui.poll() is not None:
                break
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for p in (ui, api):
            if p:
                stop(p)
        info("Arrêté.")


if __name__ == "__main__":
    main()
