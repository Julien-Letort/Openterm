# OpenTerm — terminal financier

Interface inspirée des terminaux de marché professionnels : panneaux denses sur fond noir,
ligne de commande, graphiques en chandeliers, liste de suivi, fiche société, actualités.

## Lancer

Prérequis : Python 3.10+ et Node 20+.

| Système | Commande, depuis le dossier du projet |
|---|---|
| Windows | double-cliquez sur `start.bat`, ou `py start.py` |
| macOS / Linux | `./start.sh`, ou `python3 start.py` |

Au premier lancement, le script installe les dépendances (une à deux minutes). Il démarre ensuite
le serveur de données (http://localhost:8000), vérifie qu'il répond, puis ouvre l'interface
(http://localhost:5173). `Ctrl+C` arrête tout.

**Les panneaux affichent « serveur de données injoignable » ?** Le serveur Python ne tourne pas.
Lisez le message affiché dans la fenêtre où vous avez lancé `start.py`. Vous pouvez aussi ouvrir
http://localhost:8000/api/status, qui doit renvoyer `{"mode":"auto",...}`.

## Commandes

| Commande | Effet |
|---|---|
| `AAPL` | Charge un titre (graphique, fiche, actualités) |
| `AAPL GP 6M` | Graphique sur 1D 5D 1M 3M 6M YTD 1Y 5Y MAX |
| `MC.PA DES` | Fiche société (`.PA` Paris, `.DE` Francfort, `.AS` Amsterdam, `.L` Londres) |
| `TSLA N` / `TOP` | Actualités du titre / générales |
| `ADD NVDA` / `DEL NVDA` | Liste de suivi (enregistrée dans le navigateur) |
| `HELP`, F1–F5 | Aide, changement de panneau |

## Données

`backend/app.py` choisit la source avec `TERMINAL_DATA` :

- `auto` (par défaut) : Yahoo Finance via yfinance ; données simulées si Yahoo est injoignable.
  Après 2 échecs de suite, le serveur reste 60 s sur les données simulées.
- `live` : Yahoo uniquement, et une erreur si Yahoo ne répond pas.
- `mock` : données simulées uniquement, sans réseau.

Le badge en haut à droite indique la source : `YAHOO` ou `SIMULÉ`.
yfinance n'est pas une API officielle : réservez-le à un usage personnel.

## Architecture

```
backend/app.py          FastAPI : /api/quotes /api/markets /api/history /api/profile /api/news
frontend/src/App.tsx    mise en page, routage des commandes, touches F1–F5
frontend/src/commands.ts analyseur de la ligne de commande
frontend/src/components/ un composant par panneau (Markets, Chart, Watchlist, Description, News)
```

Pour ajouter une source (FRED, Finnhub, CoinGecko…), créez un fournisseur avec les mêmes
méthodes que `LiveProvider` dans `backend/app.py`.
