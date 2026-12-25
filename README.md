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
| `AAPL MSFT 7203.T COMP` | Compare jusqu'à 6 titres, en % depuis le début de la période (`... COMP 5Y`) |
| `EQ` · F6 | Actions : indices mondiaux et carte de chaleur des secteurs du S&P 500 |
| `FX` · F7 | Devises : matrice des taux croisés et principales paires |
| `YCRV` / `YCRV EU` · F8 | Courbe des taux américaine / zone euro, avec écarts sur 1 mois et 1 an |
| `CMDTY` · F9 | Matières premières : énergie, métaux, agricoles |
| `CRYPTO` · F10 | Crypto-actifs |
| `ECO` / `ECO EU` / `ECO FR` | Économie : inflation, chômage, PIB, taux à 10 ans, taux directeurs Fed et BCE |
| `AAPL OMON` (ou `OMON`) | Options : chaîne par échéance, volume, intérêt ouvert, volatilité implicite, ratio put/call, mouvement attendu, max pain |
| `AAPL IVOL` | Volatilité : historique (10 j à 1 an), implicite à 30 j, smile, structure par échéance |
| `VOL` | Indices de volatilité : courbe du VIX, VXN, OVX (pétrole), GVZ (or), MOVE (taux), VVIX |
| `MOST` · `MOST HAUSSES` · `MOST BAISSES` | Valeurs américaines les plus échangées, plus fortes hausses ou baisses, avec volume relatif |
| `LYT` · `LYT nom` | Menu des dispositions · charger un modèle (STANDARD, GRAPHIQUE, ÉCRANS, LECTURE) ou une disposition enregistrée |
| `LYT SAVE nom` · `LYT DEL nom` | Enregistrer · supprimer la disposition actuelle (`LYT RESET` annule les changements, `LYT LOCK` verrouille) |
| `Échap` | Revient à la vue du titre |
| `HELP`, F1–F4 | Aide, titre, actualités |

## Données

`backend/app.py` choisit la source avec `TERMINAL_DATA` :

- `auto` (par défaut) : Yahoo Finance via yfinance ; données simulées si Yahoo est injoignable.
  Après 2 échecs de suite, le serveur reste 60 s sur les données simulées.
- `live` : Yahoo uniquement, et une erreur si Yahoo ne répond pas.
- `mock` : données simulées uniquement, sans réseau.

Le badge en haut à droite indique la source : `YAHOO` ou `SIMULÉ`.

La courbe des taux vient directement des sources officielles, gratuites et sans clé :
le Trésor américain (home.treasury.gov) et la Banque centrale européenne
(data-api.ecb.europa.eu, courbe des emprunts d'État de la zone euro notés AAA).

Les indicateurs économiques viennent de FRED (Réserve fédérale de Saint-Louis, séries Eurostat
comprises) et de la BCE, sans clé. Leur téléchargement prend 10 à 20 s : ils sont gardés dans
`backend/.cache/` et rafraîchis au plus toutes les 6 heures. Si la source ne répond pas, la
dernière version téléchargée reste affichée. La liste se règle dans `backend/macro.py`.

Les options viennent de Yahoo et ne couvrent que les titres et indices américains (AAPL, SPY,
QQQ, ^SPX…) : Yahoo ne publie pas d'options sur les actions européennes. La volatilité historique,
elle, est calculée pour tous les titres.

## Panneaux

Chaque panneau se déplace par sa barre de titre et se redimensionne par ses bords. Un panneau ne
peut pas sortir de l'écran : s'il n'y a pas la place, il revient à sa position et un message
l'indique. Le menu « DISPOSITION » (ou `LYT`) permet de charger un modèle, d'enregistrer ses
propres dispositions, de masquer des panneaux et de verrouiller l'écran. Tout est conservé dans
le navigateur.

Les écrans par classe d'actifs se règlent dans `backend/screens.py` (dictionnaire `SCREENS`) :
ajoutez une ligne `("SYMBOLE", "Nom affiché")` dans un groupe pour l'afficher.
yfinance n'est pas une API officielle : réservez-le à un usage personnel.

## Déployer sur Google Cloud Run

Le `Dockerfile` réunit l'interface et l'API dans un seul conteneur, protégé par un identifiant et
un mot de passe. L'offre gratuite de Cloud Run suffit en principe pour une personne, mais Google
demande un compte de facturation : créez une alerte de budget. Réservez l'accès à un usage
personnel (voir la remarque sur yfinance plus haut).

Prérequis : un projet Google Cloud avec facturation et la commande `gcloud`, connectée à ce projet
(`gcloud auth login`, puis `gcloud config set project VOTRE_PROJET`).

1. Activer les services :

   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

2. Créer un mot de passe aléatoire, gardé dans Secret Manager :

   ```bash
   openssl rand -hex 24 | tr -d '\n' | gcloud secrets create openterm-password --data-file=-
   ```

3. Créer un compte de service qui n'a accès qu'à ce secret :

   ```bash
   gcloud iam service-accounts create openterm
   ```

   ```bash
   gcloud secrets add-iam-policy-binding openterm-password --role=roles/secretmanager.secretAccessor --member="serviceAccount:openterm@$(gcloud config get-value project).iam.gserviceaccount.com"
   ```

4. Déployer, depuis le dossier du projet (même commande pour chaque mise à jour) :

   ```bash
   gcloud run deploy openterm --source . --region europe-west1 --allow-unauthenticated --max-instances 1 --memory 1Gi --service-account "openterm@$(gcloud config get-value project).iam.gserviceaccount.com" --set-secrets OPENTERM_PASSWORD=openterm-password:latest
   ```

5. Lire le mot de passe, puis ouvrir l'adresse affichée à l'étape 4 (identifiant : `openterm`) :

   ```bash
   gcloud secrets versions access latest --secret openterm-password
   ```

`--allow-unauthenticated` désactive seulement la connexion Google : c'est OpenTerm qui demande le
mot de passe, et il refuse de démarrer sans. `--max-instances 1` limite la dépense et garde un seul
cache. Chaque déploiement conserve une image dans Artifact Registry : supprimez les anciennes de
temps en temps, leur stockage est facturé au-delà du quota gratuit.

| Variable | Effet |
|---|---|
| `OPENTERM_PASSWORD` | Mot de passe, obligatoire |
| `OPENTERM_USER` | Identifiant (`openterm` par défaut) |
| `TERMINAL_DATA` | `live` par défaut dans le conteneur : une erreur s'affiche plutôt que des prix simulés |

**Limites.** Yahoo bloque parfois les adresses des hébergeurs : les panneaux affichent alors
« source live indisponible ». Le même conteneur fonctionne aussi chez vous :

```bash
docker build -t openterm .
```

```bash
docker run --rm -p 127.0.0.1:8080:8080 -e OPENTERM_PASSWORD=choisissez-en-un openterm
```

Après une période sans visite, l'instance s'arrête et perd ses caches : le premier chargement est
plus lent, surtout pour l'écran économie.

`backend/requirements.lock` fixe les versions installées dans le conteneur. Pour les mettre à jour,
installez `backend/requirements.txt` dans un environnement Python 3.13 neuf, puis copiez-y le
résultat de `pip freeze`.

## Architecture

```
backend/app.py          FastAPI : /api/quotes /api/markets /api/history /api/profile /api/news
                        /api/screen/{EQ,FX,CMDTY,CRYPTO} /api/curve?region=US|EU /api/compare
                        /api/macro?region=US|EU|FR /api/policy
                        /api/options?symbol=&expiry= /api/ivol?symbol= /api/movers?kind=
backend/serve.py        déploiement : mot de passe, API et interface compilée sur un seul port
backend/screens.py      contenu des écrans, performances, matrice des devises, courbe des taux
backend/macro.py        indicateurs économiques (FRED, BCE), cache disque
backend/options.py      chaînes d'options, volatilité historique et implicite, valeurs les plus actives
frontend/src/App.tsx    mise en page, routage des commandes, touches F1–F5
frontend/src/commands.ts analyseur de la ligne de commande
frontend/src/components/ un composant par panneau (Markets, Chart, Watchlist, Description, News)
frontend/src/components/screens/ écrans : AssetScreen, YieldCurve, Compare, MacroScreen, TimeChart
frontend/src/layout.ts  modèles de disposition, enregistrement ; components/Workspace.tsx, LayoutMenu.tsx
```

Pour ajouter une source (FRED, Finnhub, CoinGecko…), créez un fournisseur avec les mêmes
méthodes que `LiveProvider` dans `backend/app.py`.
