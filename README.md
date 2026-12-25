# OpenTerm — financial terminal

An interface inspired by professional market terminals: dense panels on a black background,
a command line, candlestick charts, a watchlist, company profiles and news.
The interface itself is in French.

## Run locally

Requirements: Python 3.10+ and Node 20+.

| System | Command, from the project folder |
|---|---|
| Windows | double-click `start.bat`, or `py start.py` |
| macOS / Linux | `./start.sh`, or `python3 start.py` |

On first launch, the script installs the dependencies (one to two minutes). It then starts the
data server (http://localhost:8000), checks that it responds, and opens the interface
(http://localhost:5173). `Ctrl+C` stops everything.

**Do the panels show "serveur de données injoignable" (data server unreachable)?** The Python
server is not running. Read the message in the window where you launched `start.py`. You can also
open http://localhost:8000/api/status, which should return `{"mode":"auto",...}`.

## Commands

| Command | Effect |
|---|---|
| `AAPL` | Load a security (chart, profile, news) |
| `AAPL GP 6M` | Chart over 1D 5D 1M 3M 6M YTD 1Y 5Y MAX |
| `MC.PA DES` | Company profile (`.PA` Paris, `.DE` Frankfurt, `.AS` Amsterdam, `.L` London) |
| `TSLA N` / `TOP` | News for the security / general news |
| `ADD NVDA` / `DEL NVDA` | Watchlist (saved in the browser) |
| `AAPL MSFT 7203.T COMP` | Compare up to 6 securities, in % since the start of the period (`... COMP 5Y`) |
| `EQ` · F6 | Equities: world indices and S&P 500 sector heatmap |
| `FX` · F7 | Currencies: cross-rate matrix and major pairs |
| `YCRV` / `YCRV EU` · F8 | US / euro area yield curve, with 1-month and 1-year changes |
| `CMDTY` · F9 | Commodities: energy, metals, agriculture |
| `CRYPTO` · F10 | Crypto-assets |
| `ECO` / `ECO EU` / `ECO FR` | Economy: inflation, unemployment, GDP, 10-year yield, Fed and ECB policy rates |
| `AAPL OMON` (or `OMON`) | Options: chain by expiry, volume, open interest, implied volatility, put/call ratio, expected move, max pain |
| `AAPL IVOL` | Volatility: historical (10 days to 1 year), 30-day implied, smile, term structure |
| `VOL` | Volatility indices: VIX curve, VXN, OVX (oil), GVZ (gold), MOVE (rates), VVIX |
| `MOST` · `MOST HAUSSES` · `MOST BAISSES` | US stocks: most active, biggest gainers or biggest losers, with relative volume |
| `LYT` · `LYT name` | Layout menu · load a template (STANDARD, GRAPHIQUE, ÉCRANS, LECTURE) or a saved layout |
| `LYT SAVE name` · `LYT DEL name` | Save · delete the current layout (`LYT RESET` undoes changes, `LYT LOCK` locks it) |
| `Esc` | Return to the security view |
| `HELP`, F1–F4 | Help, security, news |

## Data

`backend/app.py` picks the source from `TERMINAL_DATA`:

- `auto` (default): Yahoo Finance through yfinance; simulated data if Yahoo is unreachable.
  After 2 failures in a row, the server stays on simulated data for 60 s.
- `live`: Yahoo only, with an error if Yahoo does not respond.
- `mock`: simulated data only, no network.

The badge at the top right shows the source: `YAHOO` or `SIMULÉ` (simulated).

The yield curve comes directly from official sources, free and without a key: the US Treasury
(home.treasury.gov) and the European Central Bank (data-api.ecb.europa.eu, curve of AAA-rated
euro area government bonds).

Economic indicators come from FRED (Federal Reserve Bank of St. Louis, including Eurostat series)
and the ECB, without a key. Downloading them takes 10 to 20 s, so they are kept in
`backend/.cache/` and refreshed at most every 6 hours. If the source does not respond, the last
downloaded version stays on screen. The list is configured in `backend/macro.py`.

Options come from Yahoo and only cover US securities and indices (AAPL, SPY, QQQ, ^SPX…): Yahoo
does not publish options on European stocks. Historical volatility is calculated for every security.

The asset class screens are configured in `backend/screens.py` (the `SCREENS` dictionary): add a
`("SYMBOL", "Displayed name")` line to a group to show it.

yfinance is not an official API: keep it to personal use.

## Panels

Drag a panel by its title bar and resize it by its edges. A panel cannot leave the screen: if there
is not enough room, it returns to its position and a message says so. The "DISPOSITION" (layout)
menu, or `LYT`, lets you load a template, save your own layouts, hide panels and lock the screen.
Everything is kept in the browser.

## Deploy to Google Cloud Run

The `Dockerfile` puts the interface and the API in a single container, protected by a username and
password. Cloud Run's free tier should be enough for one person, but Google requires a billing
account: create a budget alert. Keep access to personal use (see the note on yfinance above).

Requirements: a Google Cloud project with billing, and the `gcloud` command connected to it
(`gcloud auth login`, then `gcloud config set project YOUR_PROJECT`).

1. Enable the services:

   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

2. Create a random password, stored in Secret Manager:

   ```bash
   openssl rand -hex 24 | tr -d '\n' | gcloud secrets create openterm-password --data-file=-
   ```

3. Create a service account that can only access this secret:

   ```bash
   gcloud iam service-accounts create openterm
   ```

   ```bash
   gcloud secrets add-iam-policy-binding openterm-password --role=roles/secretmanager.secretAccessor --member="serviceAccount:openterm@$(gcloud config get-value project).iam.gserviceaccount.com"
   ```

4. Deploy from the project folder (use the same command for every update):

   ```bash
   gcloud run deploy openterm --source . --region europe-west1 --allow-unauthenticated --max-instances 1 --memory 1Gi --service-account "openterm@$(gcloud config get-value project).iam.gserviceaccount.com" --set-secrets OPENTERM_PASSWORD=openterm-password:latest
   ```

5. Read the password, then open the address shown in step 4 (username: `openterm`):

   ```bash
   gcloud secrets versions access latest --secret openterm-password
   ```

`--allow-unauthenticated` only turns off Google sign-in: OpenTerm itself asks for the password, and
refuses to start without one. `--max-instances 1` limits spending and keeps a single cache. Each
deployment keeps an image in Artifact Registry: delete old ones from time to time, as storage is
billed beyond the free quota.

| Variable | Effect |
|---|---|
| `OPENTERM_PASSWORD` | Password, required |
| `OPENTERM_USER` | Username (`openterm` by default) |
| `TERMINAL_DATA` | `live` by default in the container: shows an error rather than simulated prices |

**Limitations.** Yahoo sometimes blocks hosting providers' addresses: the panels then show
"source live indisponible" (live source unavailable). The same container also runs at home, at
http://localhost:8080:

```bash
docker build -t openterm .
```

```bash
docker run --rm -p 127.0.0.1:8080:8080 -e OPENTERM_PASSWORD=choose-one openterm
```

After a period without visits, the instance stops and loses its caches: the first load is slower,
especially on the economy screen.

`backend/requirements.lock` pins the versions installed in the container. To update them, install
`backend/requirements.txt` in a fresh Python 3.13 environment, then replace the file's contents
with the output of `pip freeze`.

## Architecture

```
backend/app.py          FastAPI: /api/quotes /api/markets /api/history /api/profile /api/news
                        /api/screen/{EQ,FX,CMDTY,CRYPTO} /api/curve?region=US|EU /api/compare
                        /api/macro?region=US|EU|FR /api/policy
                        /api/options?symbol=&expiry= /api/ivol?symbol= /api/movers?kind=
backend/serve.py        deployment: password, API and built interface on a single port
backend/screens.py      screen contents, performance, currency matrix, yield curve
backend/macro.py        economic indicators (FRED, ECB), disk cache
backend/options.py      option chains, historical and implied volatility, most active stocks
frontend/src/App.tsx    page layout, command routing, function keys
frontend/src/commands.ts command line parser
frontend/src/components/ one component per panel (Markets, Chart, Watchlist, Description, News)
frontend/src/components/screens/ screens: AssetScreen, YieldCurve, Compare, MacroScreen, TimeChart
frontend/src/layout.ts  layout templates, saving; components/Workspace.tsx, LayoutMenu.tsx
```

To add a source (FRED, Finnhub, CoinGecko…), create a provider with the same methods as
`LiveProvider` in `backend/app.py`.
