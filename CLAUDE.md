# tradingdata.fr

Financial terminal on the web: FastAPI in `backend/`, React and TypeScript in `frontend/`. `README.md` describes the
features, the setup, the deployment and the architecture. Read the part you need before changing something.

Simon (`simonletort`) and Julien (`Julien-Letort`) each work with their own Claude. Neither can see the other's
conversations or Claude's memory of them: **what is not on GitHub does not exist for the other person.**

If you are a coordinator run (you were told to follow `coordinator/RUN.md`), follow the files in `coordinator/`
instead of "Working together" below.

## Working together

**Before starting**
- Fetch `main`, then look at the open issues and pull requests. If someone is already on the same work or the same
  files, tell your user before writing code.
- Work from an issue, except for very small changes. Read its comments, and assign it to your user when you start. If
  it is assigned to the other person, or labelled `in-progress` (the coordinator has it), ask your user first.
- A "To decide" section is for people to settle. Ask, do not guess.

**While working**
- One subject per pull request, as small as is useful on its own. If an issue lists several steps, make one pull
  request per step.
- For work that will take a while, suggest opening a draft pull request early, so that the other person sees which
  files are changing.
- Do not push to the other person's branch unless your user asks.

**Handing over**
- When a decision is made in a conversation, offer to record it on the issue, with the reason. When work stops
  unfinished, offer to post what is done, what is left and the open questions.
- The pull request says what changed, how it was tested and what was not, and contains `Closes #N` if it finishes the
  issue. Suggest asking the other person to review it.
- A link to a Claude conversation is not a handover: the other person cannot open it.
- The repository is public. Never post secrets, personal details or private business information.

**Merging** to `main` deploys to production when the app changes. A person decides each merge.

A lasting rule or decision that both should follow belongs in this file, through a pull request. Keep it short.

## Checks before pushing

```bash
pip install -r backend/requirements-dev.txt
python -m pytest backend/tests coordinator
```

```bash
cd frontend
npm ci
npm run lint
npm test
npm run build
npm run test:e2e
```

`npm run lint` already prints warnings on `main`: do not add new ones. `npm run test:e2e` tests the built
interface in a browser: build first, and run `npx playwright install chromium` once. CI also builds the container.

## Rules of the project

- **Name:** `tradingdata.fr`, in lowercase, wherever a user sees it. Keep `openterm` in internal names: Google Cloud
  resources, `OPENTERM_*` variables, and the browser storage keys, whose renaming would lose people's saved data.
- **Languages:** every displayed text exists in French, English and Spanish. The terminal's texts are in
  `frontend/src/locales/`, and its API returns codes, not sentences. Pages outside the terminal keep their own:
  `backend/sign_in_pages.py`, `backend/terms.py`, and the homepage and legal pages in `frontend/public/`.
- **Legal pages** (terms, privacy policy, legal notice): change the three languages together.
  - Terms: any change to the text needs a new version in `frontend/public/terms.json`. A major version asks everyone to
    accept again, and the terms promise 30 days' notice by email. Read "Terms of use" in the README, and let your user
    choose between major and minor.
  - Privacy policy: update it, and its date, when the app handles personal data differently.
- **Personal data:** deleting an account must erase everything saved for that person. Keep it under their document in
  Firestore, or register a function that erases it. Read "Account management" in the README before saving anything new.
- **Data:** never show simulated data as if it were real. yfinance is reserved for personal use, and the choice of
  sources for a public service is still open (#21).
- **One app with modules** (markets, portfolio, risk, tax…), under the name tradingdata.fr, not separate apps: they share
  the same transactions, prices and exchange rates.
- **No secrets** in the code, logs, issues or pull requests.
- Add or update tests with each change in behaviour, and never weaken one to make it pass. Update the README too.
