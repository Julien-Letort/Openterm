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
| `AAPL STDY` · `STDY SMA 50 200 RSI` | Chart indicators: menu · add some (`STDY RESET` goes back to the 20-period average) |
| `STDY TREND` | Draw on the chart: `TREND`, `HLINE`, `CHANNEL`, `RECT`, `FIB`, `TEXT` or `MEASURE` |
| `MC.PA DES` | Company profile (`.PA` Paris, `.DE` Frankfurt, `.AS` Amsterdam, `.L` London) |
| `TSLA N` / `TOP` | News for the security / general news |
| `ADD NVDA` / `DEL NVDA` | Watchlist (saved with your account, or in the browser without one) |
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

## Technical analysis

The bar above the chart sets the candle interval, the chart type (candlesticks, bars, line, area, Heikin-Ashi), the
scale (linear, logarithmic, or % since the start of the period), the indicators and the drawing tools.

- **Indicators:** simple and exponential moving averages, Bollinger Bands, VWAP, RSI, MACD, stochastic, ATR. They always
  use the real prices, even on a Heikin-Ashi chart. VWAP needs 5 or 30 min candles and volume. The chart loads
  earlier candles, so that indicators are complete from the first visible one when the source has the history.
- **Drawings:** click each point, or drag. Click a drawing to select it, drag it or its points, change its colour, or
  press `Del`. `Esc` cancels. They are attached to dates and prices, for each security. They need a mouse.
- Indicators and drawings are kept in the browser.

The calculations are in `frontend/src/ta/indicators.ts` and tested against values computed with pandas. To add an
indicator: a function there, a line in `STUDIES` (`settings.ts`), its curves and its call in `study.ts`, its name in
`STUDY_NAMES` (`commands.ts`), and its texts `study.NAME` and `study.NAME.short` in the language files.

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

Exchange rates for the portfolio are the ECB's daily reference rates, since 1999 (`backend/rates.py`). No screen uses them yet
(#55). A weekend or a holiday takes the last rate published before it, up to 7 days. Beyond that, or for a currency that the
ECB does not publish, the rate is missing: a total that needs it must be marked as incomplete. These rates are never simulated,
and do not cover crypto. They are kept in `backend/.cache/` too. A screen that uses them must name the ECB as the source.

Daily prices for the portfolio, risk and strategies come from `backend/prices.py`: the open and close of a stock, fund, index or
crypto, since 1980 at the earliest. No screen uses them yet (#55).

- They are never simulated, whatever `TERMINAL_DATA` says. With `mock`, or if the source does not answer, a price is missing.
  A closed day takes the last price before it, up to 7 days.
- Yahoo's closes are already adjusted for later splits, but not for dividends. By default the adjustment is undone, to give the
  price traded on the day, which matches the quantities in the ledger. `adjusted=True` gives the continuous series, for charts
  and returns. On a day without a session, the price is for one share of that day: if a split took place since the last session,
  it is that session's price converted to the new shares.
- **Rule for callers:** a split that Yahoo did not list yet when the prices were downloaded (up to 6 hours ago, or 7 days in an
  outage) is not converted, and `backend/prices.py` cannot tell. If `latest` is true and the ledger has a split after
  `Price.day` and up to the valuation day, treat the price as missing. A converted price is never `latest`.
- Yahoo's splits are sometimes wrong, or its earlier prices not adjusted, or adjusted twice. Prices traded before a split are then
  missing, not guessed: when the ratio is implausible (over 500 for 1), when no price follows the split yet, or when the price
  jumps by about that ratio, in either direction. In this last case they are missing from the adjusted series too. A list can
  therefore start later than asked. A false split with an ordinary ratio, or a wrong adjustment for a ratio below 1.5, cannot be
  detected.
- Prices quoted in pence, US or South African cents, agorot or Kuwaiti fils are converted to the main unit. Yahoo gives no
  currency for some indices: it is then unknown.
- For today, the price is the latest known, up to 6 hours old (more during an outage), and marked as such, even if it comes from
  an earlier session. The history leaves today out, as it only has closes.
- They are kept in `backend/.cache/`: 5 years per symbol, or the whole history once an older date is asked for. Above 50 MB, the
  oldest files are deleted.
- The source is one small class, `Yahoo`, to be replaced before prices are shown to the public (#21).

`POST /api/securities/search`, with `{"q": "..."}`, finds a security by name, symbol or ISIN (`backend/securities.py`), for the
ledger. No screen uses it yet (#54). It is a POST so that the text stays out of the address, which access logs keep next to the IP
address. Results come from Yahoo, 10 at most, without indices and currency pairs. In `auto` mode too, a failure is an error, never a
simulated security: only `mock` answers from a short fixed list, with the source `MOCK`. After 2 different searches fail in a row,
all searches return the error `paused` for 60 s. It never repeats what someone searched for.

- Yahoo receives the text without accents or invisible characters, because it finds nothing with accents. Text that it refuses,
  such as Chinese, an emoji or `../`, returns `invalid_search`.
- `currency` is the one that the ledger expects, and `priceDivisor` is what to divide Yahoo's price by: 100 for a London price in
  pence (`GBp`) or a US one in cents (`USX`), 1000 for a Kuwaiti one in fils (`KWF`), otherwise 1. Both are null if Yahoo gives no
  currency, or an unknown code. `backend/prices.py` already converts its prices: do not divide them again.
- `isin` repeats the code when the search was one.

Options come from Yahoo and only cover US securities and indices (AAPL, SPY, QQQ, ^SPX…): Yahoo
does not publish options on European stocks. Historical volatility is calculated for every security.

The asset class screens are configured in `backend/screens.py` (the `SCREENS` dictionary): add a
`("SYMBOL", "Displayed name")` line to a group to show it. If the name depends on the language, write `None` instead and
add `name.SYMBOL` to the language files.

yfinance is not an official API: keep it to personal use.

## Homepage

With accounts, a visitor who is not signed in sees a page that presents the product, with "Create an account", "Try the demo" and "Sign in"; people
who are signed in go straight to the terminal. With a shared password there is no homepage, only the password prompt.

`frontend/public/home.{fr,en,es}.html` are the three versions: change them together. `/` shows the one that matches the browser's
language, and French to search engines. They load `home.css` and the screenshots `home-*.webp`, all listed in `PUBLIC`
(`backend/serve.py`).

The screenshots show simulated data, because Yahoo's terms may not allow publishing its own. To retake them after a change to the
interface, start the container with `TERMINAL_DATA=mock` (see [Settings](#settings-and-limitations)), then, with
[Playwright](https://playwright.dev) installed:

```bash
node docs/home-screens.mjs http://localhost:8080 THE_PASSWORD
```

If their size changes, update `width` and `height` in the three pages.

## Terms of use

`frontend/public/terms.{fr,en,es}.html` are the terms, linked from the bottom bar, the help page and the page shown
when sign-in is cancelled. They, the privacy policy, the homepage, their style sheets and images, the logo and the icons are, with the [demo](#demo), the only files readable
without signing in (`PUBLIC` in `backend/serve.py`), so they must not load anything else. Change the three languages together.

`terms.json`, next to them, holds the version, its effective date and a summary of the changes. The server puts the version and
date in the pages. While the version is empty, the pages show a "draft" notice and nobody is asked to accept anything.

**Acceptance.** Once the terms have a version, everyone must accept them after signing in (`backend/terms.py`). Firestore keeps
each acceptance: account identifier, version, date, language and SHA-256 of the page.

To publish the first version:

1. Have a lawyer review the text.
2. Run `deploy/setup-gcp.sh` again for production **and** for previews (see [Deploy](#deploy-to-google-cloud-run)): it creates
   the database and gives the app access to it. Without it, nobody could get past the acceptance page.
3. Fill in `terms.json`, for example:

   ```json
   {
     "version": "1.0",
     "effective": "2027-01-31",
     "changes": "First version."
   }
   ```

After that, every change to the three pages needs a new version in `terms.json`:

- **Major** (1.2 → 2.0): the change affects people's rights or obligations, such as liability, permitted use, price, governing law or
  operator. Everyone is asked again on their next visit. If in doubt, choose this one.
  The terms promise 30 days' notice by email: the app does not send it, so email every account first (addresses are in Auth0 → User
  Management → Users), and deploy the new version only on its effective date.
- **Minor** (1.2 → 1.3): a typo, clearer wording, a new contact address. Nobody is asked.

The tests fail if the text changes without a new version. After the deployment, `deploy.yml` creates a GitHub release such as `terms-2.0`
with the three pages as published. To check what someone accepted, compare the SHA-256 of their acceptance with the one in the release.

To see who accepted, open Firestore in the Google Cloud console: `users` → account identifier → `terms`. To delete an account, see
[Account management](#account-management).

## Panels

Drag a panel by its title bar and resize it by its edges. A panel cannot leave the screen: if there
is not enough room, it returns to its position and a message says so. The "DISPOSITION" (layout)
menu, or `LYT`, lets you load a template, save your own layouts, hide panels and lock the screen.
Everything is kept in the browser. The layouts you save by name are also kept with your account.

## Phones and tablets

- **Phone** (window up to 700 px wide, or a phone held sideways): one panel at a time, with tabs at the bottom. "MENU"
  opens every screen. Layouts are not used there, and the one saved for the computer is
  left as it is.
- **Tablet:** the same grid as on a computer, with larger buttons.
- **Touch:** tap a chart to read a value, tap each point to draw on it, and press and hold an item to see the details that a mouse shows on hover.
  "COMPARE" compares the current security with the first ones in the watchlist.

![Phone views](docs/mobile/phone-1.webp)

The limits are in `frontend/src/media.ts` and the styles in `frontend/src/mobile.css`. To check every screen at phone, tablet and
computer sizes with simulated data (the Python packages must be installed; the first line is needed once):

```bash
cd frontend
npx playwright install chromium
npm run build
npm run test:e2e
```

## Logo

Three rising candlesticks, one red and two green, on a 16 × 16 grid so that they stay sharp in a browser tab. The app uses the files in
`frontend/public/`: `logo.svg` (for dark backgrounds), `favicon.svg`, and the PNG icons and `share.png`, the preview
image for shared links. `docs/logo/` has the versions for light backgrounds and in one colour, and the SVG originals of
the PNG files (`app-icon.svg`, `share.svg`, `sign-in-logo.svg`).

Auth0's sign-in page shows `https://tradingdata.fr/sign-in-logo.png`, the icon with a thin rounded border (Auth0 →
Branding → Universal Login → Customization Options → Widget → Logo URL). Keep that file where it is.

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

## Legal notice

French law (LCEN, article 1-1) requires the site to name its publisher, publication director and host. The notice is in
`frontend/public/`: `mentions-legales.html`, `legal-notice.html` and `aviso-legal.html`. Change the three together. A test fails while a
passage is still marked with `<mark>`, so an incomplete notice cannot be deployed. If you deploy your own copy, replace these details with yours.

## Deploy to Google Cloud Run

The `Dockerfile` puts the interface and the API in a single container, open only to people with an
account. Cloud Run's free tier should be enough for one person, but Google requires a billing
account: create a budget alert. Keep access to personal use (see the note on yfinance above).

GitHub Actions deploys the app on every push to `main` that changes it
(`.github/workflows/deploy.yml`). Google trusts that workflow directly, so no key is stored.

To set it up, once, with a Google Cloud project that has billing:

1. In [Cloud Shell](https://shell.cloud.google.com), from a clone of this repository, create the
   service accounts, their permissions, the database and the secret. The script asks for the Client Secret of the Auth0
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

In production and on previews, each person signs in with their own [Auth0](https://auth0.com) account, by email address
and password or with Google, and no shared password works.
Auth0 keeps the passwords, confirms email addresses and sends password reset links. The server checks its answer, then
keeps the person signed in for 7 days with a cookie (`backend/auth.py`). An account blocked in Auth0 can therefore keep
its access for up to 7 days; changing the Client Secret signs everyone out.

Someone who signs up with an email address must confirm it first. Until then, `/auth/confirm` tells them where the link was sent, and can send
it again: at most once a minute and 5 times a day per person, counted in memory. This needs the
[Management API](#account-management); without it, the page has no such button. That page and the ones shown when sign-in fails are in
`backend/sign_in_pages.py`, one language at a time.

The round button at the top right, on a computer and on a phone, leads to the profile page (`/#profile`) and to "Sign out". It
shows the picture chosen on the profile page, else the person's Google picture, loaded from Google by the browser, else an icon. The page is
`frontend/src/components/Profile.tsx`: add one `section` for each group of settings.

### Profile picture

Anyone with an account can add, change or remove a picture, Google accounts included: it replaces the Google one on this site only. The
browser crops it to a square (`frontend/src/components/PictureEditor.tsx`); the server accepts JPEG, PNG and WebP, checked from the content,
and keeps only a copy redrawn at 256 pixels, without the file's hidden data (`backend/pictures.py`). It is stored in Firestore
under the account, can be read only by its owner, and is erased with the account. Without Firestore, the profile does not offer it.

### Preferences

Each person's language, date format, watchlist and saved layouts are kept with their account and follow them between devices. The
language and the date format are chosen on the profile page; without accounts, the language stays in the top bar, dates follow it, and
everything is only kept in the browser. The date format applies to full dates; months and quarters alone follow the language.

- **First time on a device:** what it already has is added to the account: symbols added to the starting watchlist, and layouts
  whose name is not already taken. After that, the account decides.
- **Kept per device:** the panels as currently arranged, and the chart's indicators and drawings.
- **Two devices open at once:** each reads the account when the page opens. The last change to a list replaces the whole
  list, so reload a page left open before editing it.

- **Storage:** Firestore, in the same Google Cloud project as the app, with one document per person: `users/{Auth0 user ID}`.
  It holds the preferences and a date, no name or email address. `deploy/setup-gcp.sh` creates the database and gives the app access. Previews
  share the dev project's database, separate from production.
- **If the database does not answer**, the site still works: choices stay in the browser, a message says so, and lists are sent again the next time
  the page opens.
- **To add a preference**, follow the note at the top of `backend/preferences.py`, and update the privacy policy.
- **To delete an account**, see [Account management](#account-management).

Once, in the [Auth0 dashboard](https://manage.auth0.com):

1. Applications → Create Application → **Regular Web Application**. In its settings:
   - Allowed Callback URLs: `https://tradingdata.fr/auth/callback`
   - Allowed Logout URLs: `https://tradingdata.fr/`
   - until the domain works, add the same two addresses on the `run.app` address, separated by a comma
   - Application Login URI: `https://tradingdata.fr/auth/login`. Auth0 then shows a button back to the site once an address is
     confirmed or a password changed. Not on previews: it accepts one address only
2. Anyone can create an account, from the "Sign up" link of Auth0's page: leave **Disable Sign Ups** off
   (Authentication → Database → your connection). They must confirm their address before they can enter.
3. Before opening to the public:
   - Branding → Email Provider: connect your own. Auth0's built-in one is only meant for tests and sends few messages,
     and nobody can enter without the confirmation email.
   - Set up [Google sign-in](#google-sign-in). Until then, turn off `google-oauth2` in the application's Connections
     tab: by default it uses Auth0's test keys, which are not meant for production.
   - Settle the data source: yfinance is not an official API and is reserved for personal use (see above).
4. Put the application's Client ID in `AUTH0_CLIENT_ID` in `.github/workflows/deploy.yml` (it is not a secret). Give
   its Client Secret to `deploy/setup-gcp.sh`, which stores it in Secret Manager. Never put it in the repository.

After each deployment, `deploy/check.sh` checks that the homepage is public, that the API is refused without an account and that Auth0 accepts the
address. It has no account, so it does not check the live data.

Sign-in runs on `login.tradingdata.fr`, a custom domain of the Auth0 tenant `tradingdatafr.eu.auth0.com` (Auth0 →
Settings → Custom Domains). Keep its CNAME record at the DNS host: Auth0 needs it to renew the certificate.
`AUTH0_DOMAIN` in `deploy.yml` is this address. Previews use another tenant.

#### Google sign-in

The server needs no setting: it accepts any Auth0 account whose email address is confirmed. Once:

1. In the [Google Auth Platform](https://console.cloud.google.com/auth/overview) of the production project:
   - Branding: name `tradingdata.fr`, home page `https://tradingdata.fr/`, privacy policy
     `https://tradingdata.fr/privacy.html`, terms `https://tradingdata.fr/terms.en.html`, authorized domain
     `tradingdata.fr`. Add the logo last (see below).
   - Data Access: only `openid`, `userinfo.email` and `userinfo.profile`.
   - Audience: External, then **Publish app**. In testing mode, only the listed test users can sign in.
   - Clients → Create client → **Web application**, with the authorized redirect URI
     `https://login.tradingdata.fr/login/callback`.
2. In Auth0, Authentication → Social → `google-oauth2`: enter that client's ID and secret, and request only the email
   address and basic profile. The secret stays in Auth0, never in the repository. Then turn the connection on in the
   production application's Connections tab.
3. In a private window, sign in with Google, sign out, and sign in again. Auth0's page must no longer warn about
   development keys.

To show the name and logo on its page, Google must first verify the brand. It asks for a home page that describes the
app without signing in, and for proof in Search Console that you own every authorized domain. That is why sign-in runs on
`login.tradingdata.fr` and not on `auth0.com`.

Someone who uses both a password and Google with the same address has two separate Auth0 accounts.

### Account management

People can change their name, and delete their account, from the profile page once the server has access to Auth0's
[Management API](https://auth0.com/docs/api/management/v2). Without it, everything else works and the profile says to write to
`privacy@tradingdata.fr` to delete an account. To turn it on, once:

1. In the [Auth0 dashboard](https://manage.auth0.com): Applications → Create Application → **Machine to Machine Applications**,
   for example "tradingdata.fr account management". Select **Auth0 Management API** and only these two permissions: `delete:users` and
   `update:users`.
2. Run `bash deploy/setup-gcp.sh YOUR_PROJECT_ID` again and give it the Client Secret of that application. It stores it in Secret
   Manager and lets the app read it. It also makes Firestore erase the traces described below.
3. Then put its Client ID in `AUTH0_MANAGEMENT_CLIENT_ID` in `.github/workflows/deploy.yml` and push. In this order: the
   deployment fails, and production stays on its current version, if the secret does not exist.

**Never give these credentials to previews**: code from a pull request can read a preview's secrets, so it could change or delete
the accounts of production. [Previews](#previews) have their own application, in their own tenant.

**Name and password** are only offered to accounts created with an email address; Google manages those of the others.

- **Password:** the server asks Auth0 to email its usual reset link, so it never sees a password. This does not need the Management
  API and works on previews too. It uses the connection `Username-Password-Authentication`; if yours has another name (Auth0 →
  Authentication → Database), set `AUTH0_CONNECTION` to it. With a wrong name, Auth0 may not report any error.
- **After a password change**, "Forgot password" included, every open session of that account ends. Auth0 tells the server through an
  Action, which signs its message; the date is kept with the account (`backend/password_changes.py`). Without the Action, sessions stay open for
  up to 7 days. To install it, once:
  1. Auth0 → Actions → Library → Create Action → Build from scratch, trigger **Post Change Password**. Paste
     `deploy/auth0-password-changed.js`.
  2. In its Secrets, add `SITE` (`https://tradingdata.fr`) and `CLIENT_SECRET`, the Client Secret of the **web application** (not
     the machine-to-machine one). Change it there too if you ever change the Client Secret.
  3. Deploy, then Actions → Triggers → post-change-password: drag the Action into the flow and Apply.

  In the previews' tenant, `SITE` can only name one preview: set it to the one you are testing. If a password change signs nobody out,
  look at Monitoring → Logs in Auth0.
- **Email address:** it cannot be changed from the profile. Auth0 replaces an address before it is confirmed, so after a typo someone
  else could reset the password and take the account. To offer it, first build a confirmation of the new address. Until then, change it
  in Auth0 → User Management → Users, after checking who is asking.
- Check once that the emails arrive and have the right language and sender (Auth0 → Branding → Email Templates).

**Deletion** (`backend/account.py`):

- The person must have signed in again less than 10 minutes ago: an unlocked computer or a stolen cookie is not enough.
- The server erases `users/{Auth0 user ID}` and everything under it, then the Auth0 user. If a step fails, the page says that the
  deletion is not complete, and trying again from there is safe. The logs name the step, not the person.
- Other devices may still have a session, valid for up to 7 days. It can no longer save anything, and ends the next time the site is opened.
  For that, `deleted/{SHA-256 of the user ID}` records the deletion and Firestore erases it after 7 days. Someone who comes back
  with the same Google account starts from scratch.
- A module that keeps its data under `users/{Auth0 user ID}` has nothing to do. For data kept elsewhere, register a function with
  `@account.erases`. Before saving anything for a person, use `signed_in()` (`backend/app.py`).

**To delete an account by hand**, delete the user in Auth0 *and* their data in the Google Cloud console (Firestore → `(default)` →
`users` → the document with the same ID): first its collections, such as `terms`, then the document itself. Deleting only the document
leaves them behind.

Previews accounts are separate: people delete them from the profile page of any preview.

### Previews

Each pull request gets its own temporary copy of the app (`.github/workflows/preview.yml`). Its
`run.app` link is in a comment on the pull request, about two minutes after it opens. Every push updates
the preview, and closing the pull request removes it.

- Data is simulated. Add the `live-data` label to the pull request to use live data.
- Pull requests from forks get no preview, so that their code never reaches Google Cloud.
- GitHub does not start workflows on a pull request with merge conflicts: solve them to update the preview.

Production accounts do not work on previews: sign up there once, and the account works on every preview. Previews run in a separate
Google Cloud project and use their own Auth0 tenant, `tradingdata-nonprod.eu.auth0.com`, so that code from a pull request can never reach
production's secrets or accounts. To set them up, once:

1. In the [Auth0 dashboard](https://manage.auth0.com), in a tenant separate from production's, create a **Regular Web
   Application**, for example "tradingdata.fr previews". **Never add these addresses to the production application.**
   `ojdlsfb4wa` is specific to the dev project: it is in the `run.app` address of any preview.
   - Allowed Callback URLs:
     `https://openterm-pr-*-ojdlsfb4wa-ew.a.run.app/auth/callback`
   - Allowed Logout URLs: `https://openterm-pr-*-ojdlsfb4wa-ew.a.run.app/`
2. Create a Google Cloud project, link billing, then run the same script with `preview`. It asks for the Client Secret of
   that application:

   ```bash
   bash deploy/setup-gcp.sh YOUR_DEV_PROJECT_ID preview
   ```

   It then asks for the Client Secret of a **Machine to Machine** application, also in that tenant: create it as described in
   [Account management](#account-management), so that changing and deleting an account can be tried on previews.
3. Set `PROJECT`, `PROJECT_NUMBER`, `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID` and `AUTH0_MANAGEMENT_CLIENT_ID` in
   `.github/workflows/preview.yml`.
4. For Google sign-in, follow [the same steps](#google-sign-in) with a separate Google client, created in the dev project, whose
   redirect URI is `https://tradingdata-nonprod.eu.auth0.com/login/callback`. Leave its audience in testing mode and list the people
   who test: nobody else can then sign in with Google. Enter its ID and secret in the previews' tenant. Otherwise, turn off
   `google-oauth2` in the application's Connections tab.

### Custom domain

Production answers at `tradingdata.fr`, through Cloud Run's
[domain mappings](https://docs.cloud.google.com/run/docs/mapping-custom-domains). Google still calls them a preview and
warns about their latency. Until the steps below are done, production keeps working on its `run.app` address, which is
turned off after the domain has answered over HTTPS. Previews stay on `run.app`: each would need its own certificate,
which takes about 17 minutes.

To set it up, once: in Cloud Shell, with a Google account that has the "Cloud Run Admin" role on the project. Use the
same account in Search Console, because Google ties the ownership of a domain to the account that verified it:

```bash
bash deploy/setup-domain.sh YOUR_PROJECT_ID tradingdata.fr
```

The first time, it opens Search Console: add the TXT record it gives you at the DNS host (OVHcloud: Web Cloud → Domain
names → DNS zone), then run it again. It prints the DNS records to add. Replace the A, AAAA and CNAME records that
OVHcloud created for `tradingdata.fr` and `www`, and any TXT record on `www`. **Leave the MX and TXT records of
`tradingdata.fr`**, which email needs. When https://tradingdata.fr answers, run the "Deploy" workflow again.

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
| `AUTH0_MANAGEMENT_DOMAIN`, `AUTH0_MANAGEMENT_CLIENT_ID`, `AUTH0_MANAGEMENT_CLIENT_SECRET` | Changing one's name, and deleting one's account: see [Account management](#account-management). Without the last two, it is not offered |
| `AUTH0_CONNECTION` | Auth0 database connection, for password links (`Username-Password-Authentication` by default) |
| `OPENTERM_PASSWORD` | Shared password, required without Auth0 (at home) |
| `OPENTERM_USER` | Username (`openterm` by default) |
| `OPENTERM_DOMAIN` | Public address: `www` and plain HTTP lead to it. Without it, search engines are told to ignore the site |
| `FIRESTORE_PROJECT` | Google Cloud project whose Firestore database keeps the preferences. Without it, they stay in the browser |
| `TERMINAL_DATA` | `live` by default in the container: shows an error rather than simulated prices |
| `OPENTERM_UNENCRYPTED` | `on` opens the features that store new kinds of personal data before they are encrypted (#72): on previews only. Leave it unset in production |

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

To add a language, copy `en.json`, `frontend/public/home.en.html`, `terms.en.html`, `privacy.html` and `legal-notice.html`, translate them, add
the new terms, privacy and legal notice pages to `PUBLIC` (`backend/serve.py`) and to `TEXTS` (`backend/sign_in_pages.py`, translate its texts too), link the new pages from the other
versions, retake the [homepage's screenshots](#homepage) after adding the language to `docs/home-screens.mjs`,
and add it to `LANGUAGES` (`backend/auth.py`), `LANGUAGES`, `CATALOGS` (`frontend/src/i18n.ts`) and `SUFFIXES` (`frontend/src/format.ts`). The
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
backend/app.py          FastAPI: /api/quotes /api/markets /api/history?warmup= /api/profile /api/news /api/me
                        /api/screen/{EQ,FX,CMDTY,CRYPTO} /api/curve?region=US|EU /api/compare
                        /api/macro?region=US|EU|FR /api/policy
                        /api/options?symbol=&expiry= /api/ivol?symbol= /api/movers?kind=
                        POST /api/securities/search
deploy/setup-gcp.sh     one-time Google Cloud setup for GitHub Actions
deploy/setup-domain.sh  one-time connection of the production domain
deploy/check.sh         checks after each deployment
deploy/domain.sh        custom addresses, used by the workflows
deploy/preview-link.sh  shows a preview's address on its pull request
coordinator/            rules and instructions of the Claude coordinator
docs/home-screens.mjs   retakes the homepage's screenshots
frontend/public/         homepage, terms and privacy policy in each language, readable without signing in
backend/auth.py         sign-in with Auth0, session cookie
backend/ledger_api.py   addresses of the ledger, under /api/ledger
backend/ledger/         transactions and the positions they give (see Modules)
backend/trades_api.py   address of the strategy test, under /api/trades
backend/trades/         the test of a strategy on past prices (see Modules)
backend/preferences.py  preferences saved with each account, in Firestore
backend/account.py      changes to an account, deletion of the account and its data
backend/terms.py        acceptance of the terms of use, kept in Firestore
backend/terms_text.py   version and text of the terms, checks and GitHub release
backend/pictures.py     the profile picture chosen on the site
backend/password_changes.py  ends open sessions when a password changes
deploy/auth0-password-changed.js  the Auth0 Action that tells the server about it
backend/sign_in_pages.py  address to confirm, failed sign-in, account required
backend/serve.py        deployment: access control, API and built interface on a single port
backend/screens.py      screen contents, performance, currency matrix, yield curve
backend/macro.py        economic indicators (FRED, ECB), disk cache
backend/rates.py        daily exchange rates with their history (ECB), to value a portfolio
backend/prices.py       daily prices with their history, never simulated, to value a portfolio
backend/securities.py   search for a security by name, symbol or ISIN
backend/options.py      option chains, historical and implied volatility, most active stocks
frontend/src/App.tsx    page layout, command routing, function keys
frontend/src/commands.ts command line parser
frontend/src/components/ one component per panel (Markets, Chart, Watchlist, Description, News)
frontend/src/components/screens/ screens: AssetScreen, YieldCurve, Compare, MacroScreen, TimeChart
frontend/src/ta/        technical analysis: calculations, settings, drawings
frontend/src/modules/    navigation of the modules: Markets, Trades, Portfolio, Taxes (see Demo)
frontend/src/demo/       the demo: its page, its example data and the mock backend that serves it (see Demo)
frontend/src/layout.ts  layout templates, saving; components/Workspace.tsx, LayoutMenu.tsx
```

### Modules

Portfolio, risk and tax are being added as modules of this app, each in its own folder of `backend/`. They all read the ledger.

| Module | May use | Status |
|---|---|---|
| `ledger` | nothing | Stores transactions and computes positions; no screen yet (#54) |
| `portfolio` | `ledger` | Values the ledger and calculates gains; no address or screen yet (#55) |
| `risk` | `ledger`, `portfolio` | To build (#56) |
| `tax` | `ledger` | To build (#57) |
| `trades` | `ledger`, `portfolio` | Tests a strategy on past prices; no screen yet (#114). Ideas and orders to build (#74) |

A module is used only through the names in its `__init__.py`. `backend/tests/test_modules.py` refuses any other import. A new
module also needs a line in the `Dockerfile` and in `.dockerignore`.

Until personal data is encrypted with each person's key (#72), a route that stores a new kind of it depends on
`features.new_personal_data` (`backend/features.py`). In production, it then answers `not_available`.

In the ledger, a transaction is a list of movements: a quantity of an asset, received or given, on an account. Cash is an asset
like any other, so positions are a sum. Quantities are exact decimals, never floating point. There is no cost basis: each
country has its own rule, and all of them must start from the same transactions.

`portfolio.value()` gives the value and the gains of a ledger on a day, in the display currency. Each transaction counts at the
exchange rate of its date: nothing is calculated in euros and converted afterwards. The cost is a weighted average across all
accounts, even when only one is shown, without fees, which are shown apart; it is not a tax calculation. Cash in another currency can gain or lose too. A reward costs
nothing, and a transfer between accounts changes no cost.
A split must be recorded at the same instant on every account that holds the security. A swap counts at the market value of what is received, or of what
is given if that is unknown. A security deposited or withdrawn counts at its market value. When a price
or a rate is missing, the amount is unknown and each total names the assets it leaves out. It receives its prices from outside:
they must be real, and those of the time, not adjusted for later splits.

Each person's ledger is in Firestore, under their account (`backend/ledger/store.py`), and is erased with it. `backend/ledger_api.py` gives
access to it under `/api/ledger`: accounts, instruments, transactions (`events`), positions at any date, export and deletion. The caller
chooses the identifiers, so sending the same request twice adds nothing. Quantities are text in the database, the API and the export.

A person can also enter what no source gives:

- **The value of a transaction without cash**, such as a crypto swap, a reward or securities moved between accounts:
  `"value": {"amount": "1854.03", "currency": "EUR"}`. It is the worth of everything exchanged or received, without the
  fees; for fees alone, such as network fees paid in crypto, it is their worth. It is refused when cash is part of the exchange,
  because the value is then already known.
- **The exchange rate of a transaction**: `"rate": {"source": "USD", "target": "EUR", "rate": "0.92"}` means that 1 USD was
  worth 0.92 EUR. `source` must be a currency of the transaction. `target` can be any other currency, except the other side of
  a currency exchange, whose amounts already give the rate. Values and rates take the ISO 4217 codes, those the euro replaced, and CNH.
- **Prices of a security that nothing quotes**: `PUT` and `DELETE /api/ledger/instruments/{id}/prices/{day}`, with
  `{"price": "4.20", "currency": "USD", "source": "annual report"}`; `source` is optional. The price is for one unit as it was on that day, before any later
  split, in the currency of the instrument. The request repeats that currency, and is refused if another device has changed it in the
  meantime. It cannot change while there are prices. There is one price a day, up to 500 for each instrument, on up to 200
  instruments. They are deleted with the instrument.

Prices of an instrument are stored as one JSON text, not one field a day: Firestore indexes every field, and deleting a full
ledger or account could then exceed the size it allows at once. Every write reads the trace of deleted accounts in its own database transaction (`account.still_exists`), so that one already under
way when an account is deleted is refused instead of creating data that nothing would erase. In the same way, a transaction saved while its owner erases the ledger is
erased too, or refused.

Amounts in a smaller unit (GBX, ILA, KWF, USX, ZAC) are refused
when saving: convert them first. Those already saved are still read.

While `features.new_personal_data` is closed, all three are refused with `not_available`; other transactions are still accepted.
The export is at version 2 since these were added: a program written for version 1 would not know them. A version 1
file is also a valid version 2 file, without `prices`.

These tests need a local Firestore, as CI does; without it they are skipped:
`gcloud emulators firestore start --host-port=localhost:8085`, then
`FIRESTORE_EMULATOR_HOST=localhost:8085 python -m pytest backend/tests`.

#### Strategies

`POST /api/trades/strategies/test` tries a simple rule on past prices, next to buying once and holding. The calculation is in
`backend/trades/strategy.py`. It needs an account, and saves nothing.

```json
{"symbol": "MC.PA", "rule": "averages_cross", "average": 200, "short": 50, "years": 5, "capital": "10000", "fee": "5"}
```

| Field | |
|---|---|
| `rule` | `above_average`: hold while the close is above its average. `averages_cross`: hold while the short average is above the long one. `monthly`: equal parts of the capital, on the first session of the period and of each month after it |
| `average`, `short` | 20, 50, 100 or 200 sessions. `average` for the first two rules, `short` for `averages_cross` only, and shorter |
| `years` | 1, 3 or 5, up to the last close |
| `capital`, `fee` | text, in the currency of the security: 100 to 1 billion, and 0 to 100 for each order |

- **No knowledge of the future.** A signal comes from a close, and its order is filled at the next session's open, as in the demo.
  The monthly purchases follow the calendar only.
- **Same money on both sides.** `pct` is the result on the whole capital, available from the first day: with `monthly`, the rest
  waits in cash and earns nothing. `yearly_pct` is a yearly rate that counts each sum only from the day it is due to be invested
  (a money-weighted return): it compares monthly purchases with holding without the effect of the waiting cash.
  It is null if no rate gives the final value, for example when nothing is left.
- **Exact amounts.** Money, fees and quantities are decimals. Only two things are rounded: the quantity bought, down to 12
  decimals, and the parts of `monthly`, to the cent (they still add up to the capital). Percentages and the lines use floating point. The answer gives them as text, rounded to two decimals, as is `value`.
- **An order that the money does not cover is not placed,** and `limits` then has `orders_not_placed`. This differs from the
  demo, where a sale can leave less than zero once the fee is paid.
- **`currency`** is null when the source gives none, as for some indices.
- **`limits`** always lists what the result leaves out: `past_results` (they do not predict the future), `dividends_not_counted`,
  `taxes_not_counted`, `spreads_not_counted`, `exchange_rates_not_counted`, `cash_earns_nothing`, `fractional_shares`.
- **No figure without its prices.** The period is never shortened: if the security, or the average before the period, does not go
  back far enough, the answer is `too_little_history`. More than 14 days without a session, or no open on the day of an order,
  gives `missing_prices`. A single missing session cannot be detected. Prices are never simulated: with `TERMINAL_DATA=mock`, the answer is
  `price_unavailable`.
- **Limits of use:** one test at a time and 10 a minute, 60 an hour for each person, and 4 at a time in all. Beyond that, the
  answer is `too_many_tests`.

### Demo

The demo (#75) shows the four modules to anyone, with example data and without an account, at `/demo`. The homepage
links to it with `?lang=`, so that it opens in the same language. Visitors accept the terms of use by opening
it (decided by Simon on 2027-01-01): the homepage and the demo's footer say so. Nothing is
recorded, because there is no account to attach it to. Markets and the three views of Portfolio are there, a
security opens from either, a transaction or an account can be added, an example broker file imported (none is read from
the device), a price entered for a security that has none, and the watchlist edited. Taxes lists what to check for the
countries someone lived in, and writes files for an accountant; it calculates no tax. Trades follows ideas and the
orders placed at a broker: a fill can be added to the holdings. Strategies tests a simple rule on the example prices.

Only the demo is public: `DEMO` in `backend/serve.py` holds its address and the files its page loads, read from
`demo.html` when the server starts. The terminal and the API still need an account. A file that the demo would load
later, from its code, would be refused: `deploy/check.sh` checks those of the page on each deployment. With a shared
password, the demo needs it too.

- `frontend/src/modules/` holds what the real modules will use too, and receives its data from outside: the modules, their
  views, addresses (`#portfolio/pnl`, `#portfolio/holdings/nvda`) and commands (`PORT PNL`, `PORT NVDA`) in `routes.ts`, the bar of modules (at the top on a
  computer, at the bottom on a phone), the choice of account and display currency.
- `frontend/src/modules/markets/` holds Markets: one screen on a computer, four views on a phone. `NVDA` or `NVDA GP 6M` in
  the command line opens a chart. Charts are lines: the demo has one price a day.
- `frontend/src/modules/trades/` holds Trades. `trading.ts` holds the rules on ideas, orders and fills. Nothing is ever sent to a
  broker.
- `frontend/src/modules/tax/` holds Taxes. `residence.ts` chooses the points to check from the countries, and `pages.ts` holds the
  links to official pages. The points are general information that no adviser has checked yet.
- `frontend/src/modules/portfolio/` holds the views of Portfolio: holdings, one holding, P&L and risk. Amounts arrive in euros and totals are
  shown in the display currency; prices keep their own, and percentages are always calculated in euros. A security without
  a price is left out of the totals, and each view says so. Transactions show their amount in euros at the rate of their date.
  `transaction.ts` checks a transaction being entered (`#portfolio/add/sell/nvda`, `ADD SELL NVDA`) and turns it into the movements of
  the ledger. It refuses to sell or spend more than the account holds, on that date or later. A split keeps its ratio, as in the
  real ledger, so that an older purchase added later is counted. In the demo, only a security without a price can be split,
  because the example prices contain no split; a transfer moves cash only.
- `frontend/src/demo/DemoApp.tsx` puts them around the example data, with the "Example data" banner and the window that
  says what an account opens today. What a visitor chooses or adds is forgotten when the page is reloaded: each added
  transaction rebuilds the example with `createDemo(now, added)`.

`createDemo()` in `backend.ts` is a mock backend that runs in the browser. It has one asynchronous method per screen, calls neither
the API nor a data source, and stores nothing. A test refuses any request, and any import from the rest of the terminal other
than the type of the texts.

- `ledger.json` holds the transactions of an invented person, in the format of `/api/ledger`. A test reads it with the real ledger.
- `data.ts` holds the rest: prices, rates, ideas, orders, news, tax profile. Its texts are in `frontend/src/locales/`, under `demo.`.
- `portfolio.ts` and `strategy.ts` compute every figure from them, so that all screens agree.

**Feedback (#76).** In the demo only, a button and the command `FB` open [Ybug](https://ybug.io), where a visitor can
write a message and annotate a screenshot. The terminal does not use it: a screenshot could show someone's real
holdings. Messages from previews arrive in the same project: the address of the page tells them apart. The privacy
policy promises 12 months: delete older messages by hand, in Ybug and in the mailbox that receives its alerts.
`frontend/src/feedback.ts` loads Ybug only when someone opens it, without console or network recording. Before that, and
once per visit, `FeedbackNotice.tsx` says what is sent: keep it in line with the privacy policy. Messages go to our Ybug
project, whose ID in the code is not a secret. Browser tests replace Ybug with a fake.

Dates are written as if today were 31 December 2026. When shown, each becomes the same number of trading days before the
latest one, so the example never looks old. Prices are simulated, and always pass through those of the transactions.

To add a source (FRED, Finnhub, CoinGecko…), create a provider with the same methods as
`LiveProvider` in `backend/app.py`.
