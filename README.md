# tradingdata.fr — financial terminal

An interface inspired by professional market terminals: dense panels on a black background,
a command line, candlestick charts, a watchlist, company profiles and news.
The interface is available in French, English and Spanish: choose with `FR` / `EN` / `ES` at the top right. By default it follows
the browser's language, and English if it is none of these.

## Run locally

Requirements: Python 3.10+ and Node 20+.

| System | Command, from the project folder |
|---|---|
| Windows | double-click `start.bat`, or `py start.py` |
| macOS / Linux | `./start.sh`, or `python3 start.py` |

On first launch, the script installs the dependencies (one to two minutes). It then starts the
data server (http://localhost:8000), checks that it responds, and opens the interface
(http://localhost:5173). `Ctrl+C` stops everything.

**Do the panels show "data server unreachable" ("serveur de données injoignable")?** The Python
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
| `MOST` · `MOST GAINERS` · `MOST LOSERS` | US stocks: most active, biggest gainers or biggest losers, with relative volume |
| `LYT` · `LYT name` | Layout menu · load a template (STANDARD, CHART, SCREENS, READING) or a saved layout |
| `LYT SAVE name` · `LYT DEL name` | Save · delete the current layout (`LYT RESET` undoes changes, `LYT LOCK` locks it) |
| `Esc` | Return to the security view |
| `HELP`, F1–F4 | Help, security, news |

French and Spanish names work too, whatever the language shown: `MOST HAUSSES` or `MOST SUBIDAS`, `DEVISES` or
`DIVISAS`, `LYT GRAPHIQUE` or `LYT GRÁFICO`, `AIDE` or `AYUDA`…

## Data

`backend/app.py` picks the source from `TERMINAL_DATA`:

- `auto` (default): Yahoo Finance through yfinance; simulated data if Yahoo is unreachable.
  After 2 failures in a row, the server stays on simulated data for 60 s.
- `live`: Yahoo only, with an error if Yahoo does not respond.
- `mock`: simulated data only, no network.

The badge at the top right shows the source: `YAHOO`, or `SIMULATED` (`SIMULÉ` in French, `SIMULADO` in Spanish).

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
`("SYMBOL", "Displayed name")` line to a group to show it. If the name depends on the language, write `None` instead and
add `name.SYMBOL` to the language files.

yfinance is not an official API: keep it to personal use.

## Terms of use

`frontend/public/terms.{fr,en,es}.html` are the terms, linked from the bottom bar, the help page and the page shown
when sign-in is cancelled. They, the privacy policy, their style sheets, the logo and the icons are the only files readable
without signing in (`PUBLIC` in `backend/serve.py`), so they must not load anything else. Change the three languages together.

They are a **draft**: fill in the highlighted passages (version and date) and have a lawyer review the
text before other people use the app.

## Panels

Drag a panel by its title bar and resize it by its edges. A panel cannot leave the screen: if there
is not enough room, it returns to its position and a message says so. The "DISPOSITION" (layout)
menu, or `LYT`, lets you load a template, save your own layouts, hide panels and lock the screen.
Everything is kept in the browser.

## Logo

Three rising candlesticks, one red and two green, on a 16 × 16 grid so that they stay sharp in a browser tab. The app uses the files in
`frontend/public/`: `logo.svg` (for dark backgrounds), `favicon.svg`, and the PNG icons and `share.png`, the preview
image for shared links. `docs/logo/` has the versions for light backgrounds and in one colour, and the SVG originals of
the PNG files (`app-icon.svg`, `share.svg`).

The name is set in JetBrains Mono Bold (SIL Open Font License) and converted to outlines. Colours: `#ff4d4d`
and `#2fd27a`, the red and green of the app, on `#141414`; ".fr" in `#ffa028`, or `#a85500` on a light background.

## Privacy page

The privacy policy is in `frontend/public/`, one file per language: `confidentialite.html`, `privacy.html` and
`privacidad.html`. These files and `legal.css` are served without signing in, like the terms, and linked from the same
places.

- Have the text reviewed by a lawyer or privacy specialist before opening the app to other people.
- Update the three files and their date whenever the app handles personal data differently: accounts, analytics, a new
  host, browser storage or log retention.
- If you deploy your own copy, replace the publisher and the contact address, and check that the text matches your setup.

## Deploy to Google Cloud Run

The `Dockerfile` puts the interface and the API in a single container, open only to people with an
account. Cloud Run's free tier should be enough for one person, but Google requires a billing
account: create a budget alert. Keep access to personal use (see the note on yfinance above).

GitHub Actions deploys the app on every push to `main` that changes it
(`.github/workflows/deploy.yml`). Google trusts that workflow directly, so no key is stored.

To set it up, once, with a Google Cloud project that has billing:

1. In [Cloud Shell](https://shell.cloud.google.com), from a clone of this repository, create the
   service accounts, their permissions and the secret. The script asks for the Client Secret of the Auth0
   application: see [Accounts](#accounts).

   ```bash
   bash deploy/setup-gcp.sh YOUR_PROJECT_ID
   ```

2. In `.github/workflows/deploy.yml`, set `PROJECT` to the project ID and `PROJECT_NUMBER` to the
   number the script prints. In a fork, also change `REPO` and `REPO_ID` in the script first.

3. Push to `main`. The address appears in the summary of the "Deploy" run, in the Actions tab.

The workflow turns off Google sign-in for this service (`--no-invoker-iam-check`): the app itself
asks people to sign in, and refuses to start without accounts or a password. It also limits the service
to one instance, which caps spending and keeps a single cache. Anyone who can push to this repository can deploy, and
therefore reach the Auth0 secret.

### Accounts

In production and on previews, each person signs in with their own [Auth0](https://auth0.com) account, and no shared password works.
Auth0 keeps the passwords, confirms email addresses and sends password reset links. The server checks its answer, then
keeps the person signed in for 7 days with a cookie (`backend/auth.py`). An account blocked in Auth0 can therefore keep
its access for up to 7 days; changing the Client Secret signs everyone out.

Once, in the [Auth0 dashboard](https://manage.auth0.com):

1. Applications → Create Application → **Regular Web Application**. In its settings:
   - Allowed Callback URLs: `https://tradingdata.fr/auth/callback`
   - Allowed Logout URLs: `https://tradingdata.fr/`
   - until the domain works, add the same two addresses on the `run.app` address, separated by a comma
2. Anyone can create an account, from the "Sign up" link of Auth0's page: leave **Disable Sign Ups** off
   (Authentication → Database → your connection). They must confirm their address before they can enter.
3. Before opening to the public:
   - Branding → Email Provider: connect your own. Auth0's built-in one is only meant for tests and sends few messages,
     and nobody can enter without the confirmation email.
   - In the application's Connections tab, turn off `google-oauth2`: it uses Auth0's test keys, and the privacy policy
     does not describe Google sign-in.
   - Settle the data source: yfinance is not an official API and is reserved for personal use (see above).
4. Put the application's Client ID in `AUTH0_CLIENT_ID` in `.github/workflows/deploy.yml` (it is not a secret). Give
   its Client Secret to `deploy/setup-gcp.sh`, which stores it in Secret Manager. Never put it in the repository.

After each deployment, `deploy/check.sh` checks that access is refused without an account and that Auth0 accepts the
address. It has no account, so it does not check the live data.

### Previews

Each pull request gets its own temporary copy of the app (`.github/workflows/preview.yml`). Its
link is at the top of the pull request's description, with details in a comment. Every push updates
the preview, and closing the pull request removes it.

- Data is simulated. Add the `live-data` label to the pull request to use live data.
- Pull requests from forks get no preview, so that their code never reaches Google Cloud.
- GitHub does not start workflows on a pull request with merge conflicts: solve them to update the preview.

People sign in to previews with the same accounts as in production. Previews run in a separate Google Cloud project and
use their own Auth0 application, so that code from a pull request never sees the production secret. To set them up, once:

1. In the [Auth0 dashboard](https://manage.auth0.com), in the same tenant as production, create a second **Regular Web
   Application**, for example "tradingdata.fr previews". **Never add these addresses to the production application.**
   `ojdlsfb4wa` is specific to the dev project: it is in the `run.app` address of any preview.
   - Allowed Callback URLs:
     `https://*.dev.tradingdata.fr/auth/callback, https://openterm-pr-*-ojdlsfb4wa-ew.a.run.app/auth/callback`
   - Allowed Logout URLs: `https://*.dev.tradingdata.fr/, https://openterm-pr-*-ojdlsfb4wa-ew.a.run.app/`
2. Create a Google Cloud project, link billing, then run the same script with `preview`. It asks for the Client Secret of
   that second application:

   ```bash
   bash deploy/setup-gcp.sh YOUR_DEV_PROJECT_ID preview
   ```

3. Set `PROJECT`, `PROJECT_NUMBER` and `AUTH0_CLIENT_ID` in `.github/workflows/preview.yml`.

### Custom domain

Production answers at `tradingdata.fr`, and pull request N at `prN.dev.tradingdata.fr`, through Cloud Run's
[domain mappings](https://docs.cloud.google.com/run/docs/mapping-custom-domains). Google still calls them a preview and
warns about their latency. Until the steps below are done, everything keeps working on the `run.app` addresses. Each
service turns its `run.app` address off after its own domain has answered over HTTPS.

**Production**, once. In Cloud Shell, with a Google account that has the "Cloud Run Admin" role on the project. Use the
same account in Search Console, because Google ties the ownership of a domain to the account that verified it:

```bash
bash deploy/setup-domain.sh YOUR_PROJECT_ID tradingdata.fr
```

The first time, it opens Search Console: add the TXT record it gives you at the DNS host (OVHcloud: Web Cloud → Domain
names → DNS zone), then run it again. It prints the DNS records to add. Replace the A, AAAA and CNAME records that
OVHcloud created for `tradingdata.fr` and `www`, and any TXT record on `www`. **Leave the MX and TXT records of
`tradingdata.fr`**, which email needs. When https://tradingdata.fr answers, run the "Deploy" workflow again.

**Previews**, once:

The dev deployment account must own `dev.tradingdata.fr`. Search Console refuses new service accounts ("email not
found"), so the account verifies the domain itself. **Never make it an owner of `tradingdata.fr`**: code from a pull
request could then take over the production address.

1. In Cloud Shell, as an owner of the dev project, allow yourself to act as that account:

   ```bash
   P=YOUR_DEV_PROJECT_ID
   SA=openterm-deploy@$P.iam.gserviceaccount.com
   gcloud services enable siteverification.googleapis.com iamcredentials.googleapis.com --project $P
   gcloud iam service-accounts add-iam-policy-binding $SA --project $P --condition=None \
     --member="user:$(gcloud config get account)" --role=roles/iam.serviceAccountTokenCreator
   ```

2. Two minutes later, ask for the verification code:

   ```bash
   T=$(gcloud auth print-access-token --impersonate-service-account=$SA --scopes=https://www.googleapis.com/auth/siteverification)
   curl -s https://www.googleapis.com/siteVerification/v1/token \
     -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
     -d '{"site":{"type":"INET_DOMAIN","identifier":"dev.tradingdata.fr"},"verificationMethod":"DNS_TXT"}'
   ```

3. At the DNS host, add two records, and keep them: `dev` `TXT` with that code, and `*.dev` `CNAME`
   `ghs.googlehosted.com.`

4. When the records are visible, complete the verification. The answer lists the account under `owners`:

   ```bash
   curl -s "https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT" \
     -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
     -d '{"site":{"type":"INET_DOMAIN","identifier":"dev.tradingdata.fr"}}'
   ```

   If the answer is a 401 error, the access key in `$T` has expired: run its line from step 2 again.

5. Remove your temporary access:

   ```bash
   gcloud iam service-accounts remove-iam-policy-binding $SA --project $P --condition=None \
     --member="user:$(gcloud config get account)" --role=roles/iam.serviceAccountTokenCreator
   ```

A new preview starts on its `run.app` address, and moves to its own when the certificate is ready: usually within 15
minutes, sometimes 24 hours. After 40 minutes the workflow stops waiting, and the next push tries again.

**To undo it**, turn the `run.app` address back on, remove the `DOMAIN` line and its uses from the workflow so that the
next deployment does not turn it off again, then delete the mapping and its DNS records:

```bash
gcloud run services update openterm --default-url --region europe-west1 --project YOUR_PROJECT_ID
```

```bash
gcloud beta run domain-mappings delete --domain tradingdata.fr --region europe-west1 --project YOUR_PROJECT_ID
```

### Roll back production

The clean way is to revert the pull request on GitHub: the revert is deployed like any change. To go
back at once, list the versions, then send visitors to an earlier one:

```bash
gcloud run revisions list --service openterm --region europe-west1 --project YOUR_PROJECT_ID
```

```bash
gcloud run services update-traffic openterm --to-revisions REVISION=100 --region europe-west1 --project YOUR_PROJECT_ID
```

Production then stays on that version, **even after new deployments**, until you run:

```bash
gcloud run services update-traffic openterm --to-latest --region europe-west1 --project YOUR_PROJECT_ID
```

### Settings and limitations

| Variable | Effect |
|---|---|
| `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` | Personal accounts: all three, or none. The password below is then ignored |
| `OPENTERM_PASSWORD` | Shared password, required without Auth0 (at home) |
| `OPENTERM_USER` | Username (`openterm` by default) |
| `OPENTERM_DOMAIN` | Public address: `www` and plain HTTP lead to it. Without it, search engines are told to ignore the site |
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

## Languages

All the text is in `frontend/src/locales/` (`fr.json`, `en.json`, `es.json`). The server only returns codes, such as `MOCK` or
`no_data`, and the interface translates them. Company profiles and news come from Yahoo and are not translated.

To add a language, copy `en.json`, `frontend/public/terms.en.html` and `frontend/public/privacy.html`, translate them, add
the new pages to `PUBLIC` and to the sign-in page (`backend/serve.py`), link the new privacy page from the other versions,
and add the language to `LANGUAGES`, `CATALOGS` (`frontend/src/i18n.ts`) and `SUFFIXES` (`frontend/src/format.ts`). The
tests fail if a translation is missing.

## Tests

```bash
pip install -r backend/requirements-dev.txt
```

```bash
python -m pytest backend/tests coordinator
```

```bash
cd frontend && npm test
```

They run on every pull request, and again before each deployment: a failure stops the deployment.

## Coordinator

A scheduled Claude task can take issues labelled `ready`, write the change, review it in a separate session, and merge
it. [`coordinator/README.md`](coordinator/README.md) explains how to start, pause and stop it.

## Architecture

```
backend/app.py          FastAPI: /api/quotes /api/markets /api/history /api/profile /api/news /api/me
                        /api/screen/{EQ,FX,CMDTY,CRYPTO} /api/curve?region=US|EU /api/compare
                        /api/macro?region=US|EU|FR /api/policy
                        /api/options?symbol=&expiry= /api/ivol?symbol= /api/movers?kind=
deploy/setup-gcp.sh     one-time Google Cloud setup for GitHub Actions
deploy/setup-domain.sh  one-time connection of the production domain
deploy/check.sh         checks after each deployment
deploy/domain.sh        custom addresses, used by the workflows
deploy/preview-link.sh  shows a preview's address on its pull request
coordinator/            rules and instructions of the Claude coordinator
frontend/public/         terms and privacy policy in each language, readable without signing in
backend/auth.py         sign-in with Auth0, session cookie
backend/serve.py        deployment: access control, API and built interface on a single port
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
