import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const isPhone = () => test.info().project.name.startsWith('phone')
const isTouch = () => test.info().project.name !== 'desktop'

const VIEWS = {
  markets: ['', '/chart', '/watchlist', '/news'], trades: ['', '/orders', '/strategies'], portfolio: ['', '/pnl', '/risk'], tax: [''],
}
const module = (page: Page, name: string) => page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name })
const title = (page: Page) => page.locator('main h1')

/** Rien ne dépasse de l'écran en largeur. */
async function expectFits(page: Page) {
  expect(await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    return [...document.querySelectorAll('.app *')]
      .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > width + 1)
      .map((el) => `${el.tagName}.${el.getAttribute('class')}`)
  })).toEqual([])
}

/** Requêtes vers autre chose que les fichiers du site. */
let outside: string[]
test.beforeEach(async ({ page, baseURL }) => {
  outside = []
  page.on('request', (request) => {
    const { origin, pathname } = new URL(request.url())
    if (origin !== baseURL || /^\/(api|auth)\//.test(pathname) || request.method() !== 'GET') outside.push(request.url())
  })
  await page.goto('/demo.html')
  await expect(title(page)).toBeVisible()
})
test.afterEach(() => expect(outside).toEqual([]))

test('les quatre modules s’ouvrent, et « précédent » revient', async ({ page }) => {
  for (const name of ['Trades', 'Portefeuille', 'Impôts', 'Marchés']) {
    await module(page, name).click()
    await expect(module(page, name)).toHaveAttribute('aria-current', 'page')
    await expect(title(page)).toContainText(name)
    await expect(page).toHaveTitle(new RegExp(`^${name} `))
  }
  await page.goBack()
  await expect(title(page)).toHaveText('Impôts')
})

test('chaque vue tient dans la largeur, dans les trois langues, sous « Données d’exemple »', async ({ page }) => {
  for (const [lang, example] of [['fr', "Données d'exemple"], ['en', 'Example data'], ['es', 'Datos de ejemplo']]) {
    await page.locator(`.langs [lang=${lang}]`).click()
    for (const [name, views] of Object.entries(VIEWS)) {
      for (const view of views) {
        await page.evaluate((hash) => { location.hash = hash }, name + view)
        await expect(page.locator('[aria-current=page]').first()).toBeVisible()
        await expect(page.locator('.demo-banner')).toContainText(example)
        await expectFits(page)
      }
    }
  }
})

test('compte et monnaie changent le total, et restent choisis d’une vue à l’autre', async ({ page }) => {
  await module(page, 'Portefeuille').click()
  const total = page.locator('.total strong')
  await expect(total).toHaveText(/^63\s835,45$/)
  await page.getByRole('combobox', { name: 'Compte' }).selectOption('PEA')
  await expect(total).toHaveText(/^22\s511,00$/)
  await page.getByLabel('Totaux en').selectOption('USD')
  await expect(total).toHaveText(/^24\s482,96$/) // 22 511 × 1,0876
  await page.getByRole('link', { name: 'Résultat' }).click()
  await expect(title(page)).toHaveText('Portefeuille · Résultat')
  await expect(total).toHaveText(/^\+676,70$/) // 622,20 × 1,0876
  await page.getByRole('link', { name: 'Positions' }).click()
  await expect(total).toHaveText(/^24\s482,96$/)
  await page.reload()
  await expect(total).toHaveText(/^63\s835,45$/)
})

test('la ligne de commande ouvre une vue, ou dit qu’elle ne sait pas', async ({ page }) => {
  const input = page.locator('.cmdbar input')
  await input.fill('port kraken')
  await input.press('Enter')
  await expect(page.locator('.total strong')).toHaveText(/^11\s123,67$/)
  await input.fill('zzz')
  await input.press('Enter')
  await expect(page.locator('.cmd-msg')).toContainText('ZZZ')
  await input.fill('tax')
  await input.press('Enter')
  await expect(title(page)).toHaveText('Impôts')
  await expect(page.locator('.cmd-msg')).toHaveCount(0)
})

test('la démo dit qu’on accepte les conditions en l’ouvrant, et y mène', async ({ page }) => {
  const footer = page.locator('main footer')
  await expect(footer).toContainText("vous acceptez les conditions d'utilisation")
  await expect(footer.getByRole('link', { name: 'Conditions' })).toHaveAttribute('href', '/terms.fr.html')
})

test('avant de créer un compte, on dit ce qu’il ouvre', async ({ page }) => {
  await page.locator('.demo-banner .main').click()
  const dialog = page.getByRole('dialog', { name: 'Créer un compte' })
  await expect(dialog).toContainText('Seulement dans cette démo')
  await expect(dialog.getByRole('link', { name: 'Créer un compte' })).toHaveAttribute('href', '/auth/login?lang=fr&signup=1')
  await expectFits(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.locator('.demo-banner .main').click()
  await dialog.getByRole('button', { name: 'Rester dans la démo' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('link', { name: 'Quitter la démo' })).toHaveAttribute('href', '/home.fr.html')
})

const YBUG = 'https://widget.ybug.io/button/xqt9nkdtv4q0aq8cw264.js'

test('l’avis : Ybug n’est chargé qu’à l’ouverture, dans la langue choisie', async ({ page }) => {
  // Un faux Ybug : les tests n'envoient rien au vrai.
  await page.route(YBUG, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `window.opened = window.opened || []
      window.Ybug = { destroy() {}, open(step) { window.opened.push([step, window.ybug_settings.language_override]) } }`,
  }))
  const opened = () => page.evaluate(() => (window as unknown as { opened?: unknown }).opened)
  const button = page.locator('.demo-banner').getByRole('button', { name: 'Votre avis' })
  await expect(button).toBeVisible()
  await button.click()
  // D'abord ce qui est envoyé. Annuler ne contacte pas Ybug, et on le redit la fois suivante.
  const notice = page.getByRole('dialog', { name: 'Votre avis' })
  await expect(notice).toContainText('adresse IP')
  await expect(notice.getByRole('link')).toHaveAttribute('href', '/confidentialite.html')
  await expectFits(page)
  await notice.getByRole('button', { name: 'Annuler' }).click()
  await expect(notice).toBeHidden()
  await button.click()
  await page.keyboard.press('Escape')
  await expect(notice).toBeHidden()
  expect(outside).toEqual([])
  await button.click()
  await notice.getByRole('button', { name: 'Continuer' }).click()
  await expect(notice).toBeHidden()
  await expect.poll(opened).toEqual([['feedback', 'fr']])
  await page.locator('.cmdbar input').fill('fb')
  await page.locator('.cmdbar input').press('Enter')
  await expect.poll(opened).toEqual([['feedback', 'fr'], ['feedback', 'fr']])
  expect(outside).toEqual([YBUG]) // chargé une seule fois
  const settings = await page.evaluate(() => (window as unknown as { ybug_settings: object }).ybug_settings)
  expect(settings).toMatchObject({ console_log: false, network_log: false })
  await page.locator('.langs [lang=en]').click()
  await page.getByRole('button', { name: 'Feedback' }).click()
  await expect.poll(opened).toEqual([['feedback', 'fr'], ['feedback', 'fr'], ['feedback', 'en']])
  expect(outside).toEqual([YBUG, YBUG])
  outside = []
})

test('l’avis : on le dit si Ybug est bloqué, et on peut réessayer', async ({ page }) => {
  await page.route(YBUG, (route) => route.abort())
  for (let i = 1; i <= 2; i++) {
    await page.getByRole('button', { name: 'Votre avis' }).click()
    if (i === 1) await page.getByRole('button', { name: 'Continuer' }).click()
    await expect(page.locator('.cmd-msg')).toContainText('bloqueur')
    await expect.poll(() => outside.length).toBe(i)
  }
  expect(outside).toEqual([YBUG, YBUG])
  outside = []
})

test('au doigt, tout est assez grand', async ({ page }) => {
  test.skip(!isTouch(), 'téléphones et tablettes')
  await module(page, 'Portefeuille').click()
  await expect(page.locator('.total')).toBeVisible()
  const small = () => page.locator('button:visible, a:visible, select:visible').evaluateAll((all) =>
    all.filter((el) => el.getBoundingClientRect().height < 36).map((el) => el.textContent))
  expect(await small()).toEqual([])
  await page.evaluate(() => { location.hash = 'portfolio/holdings/nvda' })
  await expect(page.locator('.holding-head')).toBeVisible()
  expect(await small()).toEqual([])
  for (const view of ['', '/chart', '/watchlist', '/watchlist/edit', '/news']) {
    await page.evaluate((hash) => { location.hash = hash }, `markets${view}`)
    await expect(page.locator('.markets .action, .markets a, .markets .periods').first()).toBeVisible()
    expect(await small(), view).toEqual([])
  }
  for (const view of ['', '/summary/residence', '/summary/foreign_accounts']) {
    await page.evaluate((hash) => { location.hash = hash }, `tax${view}`)
    await expect(page.locator('.tax .action').first()).toBeVisible()
    expect(await small(), view).toEqual([])
  }
  await page.evaluate(() => { location.hash = 'portfolio/add' })
  await expect(page.locator('.entries')).toBeVisible()
  expect(await small()).toEqual([])
  // En dessous de 16 px, l'iPhone agrandit la page quand on touche un champ.
  expect(await page.locator('.entries input, .entries select').evaluateAll((all) =>
    all.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).length)).toBe(0)
  if (isPhone()) await expect(page.locator('.module-tabs')).toBeInViewport({ ratio: 1 })
})

test('positions : prix dans leur monnaie, titre sans prix signalé', async ({ page }) => {
  await module(page, 'Portefeuille').click()
  const rows = page.locator(isPhone() ? '.holding-list li' : '.figures tbody tr')
  await expect(rows).toHaveCount(10)
  await page.getByLabel('Totaux en').selectOption('GBP')
  await expect(rows.first()).toContainText(/100\s817,54 USD/)
  await expect(rows.filter({ hasText: 'ALNEO' })).toContainText('Sans prix')
  await expectFits(page)
})

test('résultat et risque : la période change les chiffres, sans changer l’autre vue', async ({ page }) => {
  await page.goto('/demo.html#portfolio/pnl')
  const own = page.locator('.way strong').first()
  const year = await own.textContent()
  await page.getByRole('button', { name: 'Tout' }).click()
  await expect(page.getByRole('heading', { name: 'Performance, depuis le début' })).toBeVisible()
  await expect(own).not.toHaveText(year!)
  await page.getByRole('link', { name: 'Risque' }).click()
  await expect(page.getByRole('button', { name: '1A' })).toHaveAttribute('aria-pressed', 'true')
  const volatility = page.locator('.summary-tiles strong').first()
  const before = await volatility.textContent()
  await page.locator('.cmdbar input').fill('risk 3y')
  await page.locator('.cmdbar input').press('Enter')
  await expect(page.getByRole('button', { name: '3A' })).toHaveAttribute('aria-pressed', 'true')
  await expect(volatility).not.toHaveText(before!)
  await expectFits(page)
})

test('toucher ou survoler une courbe donne ses valeurs', async ({ page }) => {
  await page.goto('/demo.html#portfolio/pnl')
  const chart = page.locator('.line-chart svg')
  await chart.scrollIntoViewIfNeeded()
  const at = { position: { x: 120, y: 80 } }
  await (isTouch() ? chart.tap(at) : chart.hover(at))
  await expect(page.locator('.line-chart .tip')).toContainText('Euro Stoxx 50')
})

test('chaque compte s’affiche dans les trois vues', async ({ page }) => {
  await module(page, 'Portefeuille').click()
  for (const account of ['PEA', 'IBKR', 'Kraken', 'ISA']) {
    await page.getByRole('combobox', { name: 'Compte' }).selectOption(account)
    for (const [view, shown] of [['Positions', '.total'], ['Résultat', '.way'], ['Risque', '.summary-tiles']]) {
      await page.getByRole('link', { name: view }).click()
      await expect(page.locator(shown).first()).toBeVisible()
      await expect(page.locator('main')).not.toContainText(/NaN|Infinity|undefined/)
      await expectFits(page)
    }
  }
})

test('un titre s’ouvre depuis les positions, et « précédent » y ramène', async ({ page }) => {
  await module(page, 'Portefeuille').click()
  await page.locator('.portfolio').getByRole('link', { name: 'NVDA' }).click()
  await expect(page).toHaveURL(/#portfolio\/holdings\/nvda$/)
  const main = page.locator('.portfolio')
  await expect(main).toContainText(/7\s883,41/)
  await expect(main).toContainText(/Réalisé sur 30 vendus\s*\+1\s240,50/)
  await expect(main).toContainText('Demande des centres de données.')
  await expect(page.locator(isPhone() ? '.holding-list li' : '.figures tbody tr')).toHaveCount(4)
  await expectFits(page)
  // Le total suit la monnaie choisie ; les prix et les opérations gardent la leur.
  await page.getByLabel('Totaux en').selectOption('USD')
  await expect(main).toContainText(/8\s574,00\s*USD/)
  await expect(main).toContainText(/142,90\sUSD/)
  await expect(main).toContainText(/\+3\s706,86/)
  await page.getByRole('link', { name: 'Toutes les positions' }).click()
  await expect(page.locator('.holding-list, .holdings-grid')).toBeVisible()
  await page.goBack()
  await expect(main).toContainText('Demande des centres de données.')
})

test('chaque titre s’ouvre, dans les trois langues', async ({ page }) => {
  for (const lang of ['fr', 'en', 'es']) {
    await page.locator(`.langs [lang=${lang}]`).click()
    for (const [asset, symbol] of [['btc', 'BTC'], ['vusa', 'VUSA'], ['aapl', 'AAPL'], ['mc', 'MC.PA'], ['asml', 'ASML.AS'],
      ['tte', 'TTE.PA'], ['alneo', 'ALNEO']]) {
      await page.evaluate((hash) => { location.hash = hash }, `portfolio/holdings/${asset}`)
      await expect(page.locator('.holding-head h2')).toContainText(symbol)
      await expect(page.locator('main')).not.toContainText(/NaN|Infinity|undefined/)
      await expect(page.locator('.line-chart')).toHaveCount(asset === 'alneo' ? 0 : 1)
      await expectFits(page)
    }
  }
})

test('titre : sans prix, taux saisi à la main, absent du compte affiché', async ({ page }) => {
  const main = page.locator('.portfolio')
  await page.goto('/demo.html#portfolio/holdings/alneo')
  await expect(main).toContainText('Aucun prix trouvé pour ALNEO')
  await page.goto('/demo.html#portfolio/holdings/aapl')
  await expect(main).toContainText('il a été saisi à la main')
  await page.getByRole('combobox', { name: 'Compte' }).selectOption('PEA')
  await expect(main).toContainText('Les comptes affichés ne contiennent pas ce titre.')
  // La commande montre le titre, quitte à changer de compte.
  await page.locator('.cmdbar input').fill('port nvda')
  await page.locator('.cmdbar input').press('Enter')
  await expect(main).toContainText(/7\s883,41/)
  await expect(page.getByRole('combobox', { name: 'Compte' })).toHaveValue('')
})

test('ajouter un achat : ce qu’il change, puis les écrans le montrent jusqu’au rechargement', async ({ page }) => {
  await module(page, 'Portefeuille').click()
  await page.getByRole('link', { name: 'Ajouter une opération' }).click()
  await page.getByLabel('Titre', { exact: true }).selectOption('tte')
  await expect(page.locator('.entries').getByLabel('Compte')).toHaveValue('pea')
  await expect(page.getByLabel('Prix, EUR')).toHaveValue('56,12')
  await page.getByLabel('Quantité').fill('10')
  await page.getByLabel('Prix, EUR').fill('55,80')
  await page.getByLabel('Frais, EUR').fill('1,99')
  const effect = page.locator('.effect')
  await expect(effect).toContainText(/Total payé\s*559,99 EUR/)
  await expect(effect).toContainText(/4\s210,00 → 3\s650,01/)
  await expect(effect).toContainText('90 → 100')
  await expectFits(page)
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/holdings\/tte$/)
  await expect(page.getByRole('status')).toContainText('Achat 10 TTE.PA')
  await expect(page.getByRole('status')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.portfolio')).toContainText('100 × 56,12 EUR')
  await expectFits(page)
  await page.reload()
  await expect(page.locator('.portfolio')).toContainText('90 × 56,12 EUR')
  await expect(page.getByRole('status')).toBeEmpty()
})

test('ajouter une vente : trop, puis une autre ; la saisie dit ce qui ne va pas', async ({ page }) => {
  await page.locator('.cmdbar input').fill('add sell nvda')
  await page.locator('.cmdbar input').press('Enter')
  const quantity = page.getByLabel('Quantité')
  await expect(quantity).toHaveAttribute('aria-invalid', 'false')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(quantity).toBeFocused()
  await expect(quantity).toHaveAccessibleDescription(/Remplissez ce champ/)
  await quantity.fill('75')
  await expect(quantity).toHaveAccessibleDescription(/Vous en détenez 60 à cette date/)
  await expect(page.locator('.effect')).toContainText('Corrigez les champs en rouge')
  await quantity.fill('20')
  await page.getByRole('button', { name: 'Et en ajouter une' }).click()
  await expect(page.getByRole('status')).toContainText('Vente 20 NVDA')
  await expect(page.getByRole('status')).toBeInViewport({ ratio: 1 })
  await expect(quantity).toHaveValue('')
  await quantity.fill('41')
  await expect(quantity).toHaveAccessibleDescription(/Vous en détenez 40 à cette date/)
  await quantity.fill('40')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/#portfolio$/)
  await expect(page.locator('.holding-list, .figures tbody').first()).not.toContainText('NVDA')
})

test('chaque type d’opération tient dans la largeur, dans les trois langues', async ({ page }) => {
  for (const lang of ['fr', 'en', 'es']) {
    await page.locator(`.langs [lang=${lang}]`).click()
    for (const kind of ['buy/aapl', 'sell/aapl', 'dividend/aapl', 'interest', 'fee', 'deposit', 'withdrawal',
      'transfer', 'exchange', 'split', 'swap']) {
      await page.evaluate((hash) => { location.hash = hash }, `portfolio/add/${kind}`)
      await expect(page.locator('.kinds [aria-pressed=true]')).toBeVisible()
      await page.locator('.entries input[inputmode=decimal]').first().fill(kind === 'swap' ? '0.02' : '2')
      if (kind === 'swap') await page.locator('.entries input[inputmode=decimal]').nth(1).fill('0.5')
      await expect(page.locator('.effect dl')).toBeVisible()
      await expect(page.locator('main')).not.toContainText(/NaN|Infinity|undefined/)
      await expectFits(page)
    }
  }
})

test('un compte que l’on vide reste lisible dans les trois vues', async ({ page }) => {
  await page.goto('/demo.html#portfolio/add/sell/btc')
  await page.getByLabel('Quantité').fill('0,12')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/#portfolio$/)
  await page.goto('/demo.html#portfolio/add/withdrawal')
  await page.locator('.entries').getByLabel('Compte').selectOption('kraken')
  await page.getByLabel('Devise').selectOption('USD')
  await page.getByLabel('Montant, USD').fill('12098,10')
  await expect(page.locator('.effect')).toContainText('→ 0,00')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByRole('combobox', { name: 'Compte' }).selectOption('Kraken')
  await expect(page.locator('.total strong')).toHaveText('0,00')
  for (const view of ['Résultat', 'Risque', 'Positions']) {
    await page.getByRole('link', { name: view }).click()
    await expect(page.locator('main')).not.toContainText(/NaN|Infinity|undefined/)
    await expectFits(page)
  }
})

test('une division et un échange de cryptos donnent les chiffres de la maquette', async ({ page }) => {
  await page.goto('/demo.html#portfolio/add')
  const more = page.getByRole('button', { name: /^Plus/ })
  if (await more.isVisible()) await more.click()
  await page.getByRole('button', { name: 'Division', exact: true }).click()
  await expect(page.getByLabel('Titre', { exact: true })).toHaveValue('alneo')
  await page.getByLabel('Vous recevez').fill('10')
  const effect = page.locator('.effect')
  await expect(effect).toContainText(/250 → 2\s500/)
  await expect(effect).toContainText('Divisé par 10')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/holdings\/alneo$/)
  await expect(page.locator('.portfolio')).toContainText(/\+2\s250/)
  await expectFits(page)

  await page.evaluate(() => { location.hash = 'portfolio/add/swap' })
  await page.getByLabel('Vous avez donné').fill('0,02')
  await expect(page.getByLabel('Valeur à cette date, EUR')).toHaveValue('1853,95')
  await page.getByLabel('Vous avez reçu').fill('0,559')
  await expect(effect).toContainText('0,12 → 0,1')
  await expect(effect).toContainText('0 → 0,559')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/holdings\/eth$/)
  await expect(page.locator('.portfolio')).toContainText('+0,559')
  await expectFits(page)
})

test('un change propose le taux du jour, et un virement un autre compte', async ({ page }) => {
  await page.goto('/demo.html#portfolio/add/exchange')
  await page.getByLabel('Devise donnée').selectOption('USD')
  await page.locator('.entries').getByLabel('Compte').selectOption('ibkr')
  await page.getByLabel('Devise donnée').selectOption('USD')
  await page.getByLabel('Vous avez donné').fill('100')
  await expect(page.getByLabel('Vous avez reçu')).toHaveValue('91,95')
  await page.getByLabel('Vous avez reçu').fill('91')
  await expect(page.locator('.effect')).toContainText('1 USD = 0,9100 EUR')
  await page.evaluate(() => { location.hash = 'portfolio/add/transfer' })
  await page.getByLabel('Du compte').selectOption('ibkr')
  await expect(page.getByLabel('Vers le compte')).toHaveValue('pea')
  await page.getByLabel('Vers le compte').selectOption('kraken')
  await page.getByLabel('Montant').fill('1')
  await expect(page.locator('.effect')).toContainText('Liquidités sur Kraken')
})

test('Marchés : un titre, sa position, et les liens vers le portefeuille', async ({ page }) => {
  const markets = page.locator('.markets')
  if (isPhone()) {
    await expect(markets).toContainText('Vos titres, plus fortes variations')
    await markets.getByRole('link', { name: /AAPL/ }).click()
  }
  await expect(markets).toContainText('226,41')
  await expect(markets.locator('.position')).toContainText(/1\s764,16/)
  await expect(markets.locator('.line-chart')).toBeVisible()
  await expectFits(page)
  await page.locator('.cmdbar input').fill('msft gp 5y')
  await page.locator('.cmdbar input').press('Enter')
  await expect(markets).toContainText('440,15')
  await expect(markets.getByRole('button', { name: '5A' })).toHaveAttribute('aria-pressed', 'true')
  await expect(markets.locator('.position')).toHaveCount(0)
  await page.goBack()
  await page.evaluate(() => { location.hash = 'markets/chart/AAPL' })
  await markets.locator('.position, .position a').last().click()
  await expect(page).toHaveURL(/#portfolio\/holdings\/aapl$/)
  await page.getByRole('link', { name: 'Graphique' }).click()
  await expect(page).toHaveURL(/#markets\/chart\/AAPL$/)
})

test('Marchés : la liste de suivi se modifie, et se défait', async ({ page }) => {
  await page.evaluate(() => { location.hash = 'markets/watchlist/edit' })
  const rows = page.locator('.watch-edit .holding-list li')
  await expect(rows).toHaveCount(9)
  await page.getByRole('button', { name: 'Retirer MSFT' }).click()
  await expect(rows).toHaveCount(8)
  await page.getByRole('button', { name: 'Annuler' }).click()
  await expect(rows.nth(5)).toContainText('MSFT')
  await page.getByRole('button', { name: 'Monter MSFT' }).click()
  await expect(rows.nth(4)).toContainText('MSFT')
  await page.getByLabel('Titre', { exact: true }).selectOption('BTC')
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click()
  await expect(rows.last()).toContainText('BTC')
  await expectFits(page)
  await page.getByRole('link', { name: 'Terminé' }).click()
  if (isPhone()) await page.getByRole('link', { name: 'Suivi', exact: true }).or(page.getByRole('navigation', { name: 'Vues' }).getByRole('link').nth(2)).first().click()
  await expect(page.locator('.markets')).toContainText('BTC')
  await expect(page.locator('.markets .held').first()).toBeVisible()
})

test('Marchés sur téléphone : les nouvelles se filtrent, et tous les marchés s’ouvrent', async ({ page }) => {
  test.skip(!isPhone())
  await page.getByRole('button', { name: 'Tous les marchés' }).click()
  await expect(page.locator('.markets tbody tr')).toHaveCount(11)
  await page.evaluate(() => { location.hash = 'markets/news' })
  await expect(page.locator('.news-row')).toHaveCount(3)
  await page.getByRole('button', { name: 'Toutes' }).click()
  await expect(page.locator('.news-row')).toHaveCount(3)
  await expectFits(page)
})

test('Impôts : un point se vérifie, avec une note', async ({ page }) => {
  await page.evaluate(() => { location.hash = 'tax' })
  const tax = page.locator('.tax')
  await expect(tax).toContainText('À vérifier : 3 · Vérifiés : 1')
  await tax.getByRole('button', { name: 'Marquer comme vérifié : Votre PEA' }).click()
  await expect(tax).toContainText('À vérifier : 2 · Vérifiés : 2')
  await tax.getByRole('link', { name: /^Comptes à l'étranger/ }).click()
  await page.getByRole('checkbox', { name: /Kraken/ }).check()
  await expect(page.getByRole('textbox', { name: 'Votre note' })).toHaveValue(/Kraken/)
  await page.getByRole('textbox', { name: 'Votre note' }).fill('Fait')
  await expectFits(page)
  await tax.getByRole('button', { name: 'Marquer comme vérifié' }).click()
  await expect(tax).toContainText('À vérifier : 1 · Vérifiés : 3')
  await module(page, 'Trades').click()
  await page.evaluate(() => { location.hash = 'tax/summary/foreign_accounts' })
  await expect(page.getByRole('textbox', { name: 'Votre note' })).toHaveValue('Fait')
  await expect(page.getByRole('checkbox', { name: /Kraken/ })).toBeChecked()
})

test('Impôts : les pays et l’année choisissent les points', async ({ page }) => {
  await page.evaluate(() => { location.hash = 'tax/summary/residence' })
  const tax = page.locator('.tax')
  await page.getByLabel('Du', { exact: true }).last().fill('')
  await expect(tax).toContainText("Choisissez une date dans l'année")
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  await page.getByRole('button', { name: 'Retirer États-Unis' }).click()
  await expectFits(page)
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(tax.locator('.point')).toHaveCount(2)
  await expect(tax.locator('.stays b')).toHaveText(['France'])
  await tax.getByRole('group', { name: 'Année fiscale' }).getByRole('button').first().click()
  await expect(tax).toContainText('À vérifier : 0 · Vérifiés : 2')
})

test('Impôts : les fichiers pour le comptable se téléchargent, et disent que ce sont des exemples', async ({ page }) => {
  await page.evaluate(() => { location.hash = 'tax' })
  if (isPhone()) await page.getByRole('button', { name: 'Exporter pour votre comptable' }).click()
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /^Télécharger : Ventes/ }).click()])
  expect(file.suggestedFilename()).toBe('demo-sales.csv')
  const lines = (await readFile(await file.path(), 'utf8')).trim().split('\r\n')
  expect(lines).toHaveLength(3)
  expect(lines[0]).toContain("Données d'exemple")
  await page.getByRole('link', { name: 'La voir' }).click()
  await expect(page).toHaveURL(/#portfolio\/holdings\/aapl$/)
})

test('Trades : une idée, son ordre, son exécution, et le titre dans le portefeuille', async ({ page }) => {
  const trades = page.locator('.trades')
  await page.evaluate(() => { location.hash = 'trades/ideas/new-MSFT' })
  await page.getByRole('button', { name: "Enregistrer l'idée" }).click()
  await expect(page.getByLabel('Entrée')).toBeFocused()
  await page.getByLabel('Pourquoi').fill('Essai')
  await page.getByLabel('Entrée').fill('400')
  await page.getByLabel('Stop').fill('410')
  await expect(trades).toContainText("Le stop doit être sous l'entrée")
  await page.getByLabel('Stop').fill('380')
  await page.getByLabel('Perte que vous acceptez, EUR').fill('100')
  // 100 € ÷ (20 $ en euros)
  await expect(page.getByLabel('Quantité')).toHaveValue('5')
  await page.getByLabel('Quantité').fill('2')
  await expect(trades.locator('.effect')).toContainText('Poids de MSFT')
  await expectFits(page)
  await page.getByRole('button', { name: "Enregistrer l'idée" }).click()
  await expect(trades).toContainText('Idée enregistrée : Achat MSFT')
  await expect(trades).toContainText('Essai')
  await page.getByRole('link', { name: "J'ai passé cet ordre" }).click()
  await expect(page.getByLabel('Prix limite, USD')).toHaveValue('400,00')
  await expect(trades.locator('.effect')).toContainText('2 MSFT')
  await expectFits(page)
  await page.getByRole('button', { name: "Enregistrer l'ordre" }).click()
  await expect(trades).toContainText('Ordre enregistré : MSFT')
  await page.getByRole('link', { name: 'Noter une exécution' }).click()
  await page.getByLabel('Quantité exécutée').fill('3')
  await expect(trades).toContainText('Il reste au plus 2')
  await page.getByLabel('Quantité exécutée').fill('2')
  await expect(trades.locator('.effect')).toContainText('0 → 2')
  await expectFits(page)
  await page.getByRole('button', { name: "Enregistrer l'exécution" }).click()
  await expect(trades).toContainText('ajoutée aux positions : MSFT')
  await page.evaluate(() => { location.hash = 'portfolio/holdings/msft' })
  await expect(page.locator('.portfolio')).toContainText('400,00')
  await page.getByRole('link', { name: 'Essai' }).click()
  await expect(trades).toContainText('En cours')
})

test('Trades : un ordre exécuté en partie s’ajoute ou s’annule', async ({ page }) => {
  await page.evaluate(() => { location.hash = 'trades/orders/vusa' })
  const trades = page.locator('.trades')
  await expect(trades).toContainText('pas encore dans les positions : 4')
  await expect(trades).toContainText('un versement de 329,92 GBP')
  await page.getByRole('button', { name: 'Ajouter les 4 aux positions' }).click()
  await expect(trades).toContainText('Ajouté aux positions : VUSA')
  await expect(page.getByRole('button', { name: /^Ajouter les/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Marquer comme annulé' }).click()
  await expect(trades).toContainText('Annulé')
  await page.evaluate(() => { location.hash = 'portfolio/holdings/vusa' })
  await expect(page.locator('.portfolio')).toContainText('114')
})

test('Trades : chaque écran tient dans la largeur, et se touche au doigt', async ({ page }) => {
  for (const view of ['', '/ideas/asml', '/ideas/closed', '/ideas/new', '/ideas/edit-asml', '/orders', '/orders/vusa', '/orders/new', '/orders/fill-vusa']) {
    await page.evaluate((hash) => { location.hash = hash }, `trades${view}`)
    await expect(page.locator('.trades h2').first()).toBeVisible()
    await expectFits(page)
    if (!isTouch()) continue
    expect(await page.locator('.trades').evaluate((el) => [...el.querySelectorAll('button, .action, .back, input, select, label.tick')]
      .filter((x) => !x.closest('label.tick') || x.matches('label')).map((x) => [x.textContent, x.getBoundingClientRect().height] as const)
      .filter(([, height]) => height > 0 && height < 36)), view).toEqual([])
  }
  await page.evaluate(() => { location.hash = 'trades/ideas/closed' })
  await page.getByLabel("Qu'avez-vous appris ?").fill('Patience')
  await page.evaluate(() => { location.hash = 'trades' })
  await page.getByRole('link', { name: /^Closes/ }).click()
  await expect(page.getByLabel("Qu'avez-vous appris ?")).toHaveValue('Patience')
})

test('Trades : tester une stratégie, la changer, en créer une', async ({ page }) => {
  const trades = page.locator('.trades')
  await page.evaluate(() => { location.hash = 'trades/strategies' })
  await expect(trades).toContainText('Les résultats passés ne prédisent pas')
  const result = trades.locator('.figures td').first()
  const before = await result.textContent()
  await expectFits(page)
  await page.getByLabel('Moyenne', { exact: true }).selectOption('50')
  await expect(trades).toContainText('Vous avez changé les règles')
  await expect(result).toHaveText(before!)
  await page.getByRole('button', { name: 'Tester à nouveau' }).click()
  await expect(result).not.toHaveText(before!)
  await expect(trades).not.toContainText('Vous avez changé les règles')
  await page.evaluate(() => { location.hash = 'trades/strategies/monthly' })
  await expect(trades).toContainText('Testez cette stratégie')
  await page.getByRole('button', { name: 'Tester', exact: true }).click()
  await expect(trades.locator('.figures')).toContainText('Ordres')
  await page.getByRole('link', { name: 'Nouvelle stratégie' }).click()
  await page.getByLabel('Nom').fill('Mon essai')
  await page.getByText('Deux moyennes se croisent').click()
  await expect(page.getByLabel('Moyenne courte').locator('option')).toHaveCount(3)
  await page.getByLabel('Frais par ordre, EUR').fill('500')
  await expect(trades).toContainText('Saisissez un nombre de 0 à 100')
  await page.getByLabel('Frais par ordre, EUR').fill('1')
  await expectFits(page)
  if (isTouch()) {
    expect(await trades.evaluate((el) => [...el.querySelectorAll('button, .action, .back, input:not([type=radio]), select, label.tick')]
      .map((x) => x.getBoundingClientRect().height).filter((h) => h > 0 && h < 36))).toEqual([])
  }
  await page.getByRole('button', { name: 'Enregistrer et tester' }).click()
  await expect(trades).toContainText('Stratégie enregistrée : Mon essai')
  await expect(trades.locator('.figures')).toContainText('Pire baisse')
  await expectFits(page)
})

test('Portefeuille : saisir le prix d’un titre non coté', async ({ page }) => {
  const portfolio = page.locator('.portfolio')
  await page.evaluate(() => { location.hash = 'portfolio/holdings/alneo' })
  await page.getByRole('link', { name: 'Saisir un prix' }).click()
  await page.getByRole('button', { name: 'Enregistrer le prix' }).click()
  await expect(page.getByLabel("Prix d'un titre, EUR")).toBeFocused()
  await page.getByLabel("Prix d'un titre, EUR").fill('4,20')
  await page.getByLabel("D'où il vient").fill('Dernière levée')
  await expect(portfolio.locator('.effect')).toContainText('050,00 EUR')
  await expect(portfolio.locator('.effect')).toContainText('1,6 %')
  await expectFits(page)
  if (isTouch()) {
    expect(await portfolio.evaluate((el) => [...el.querySelectorAll('button, .action, .back, input')]
      .map((x) => x.getBoundingClientRect().height).filter((h) => h > 0 && h < 36))).toEqual([])
  }
  await page.getByRole('button', { name: 'Enregistrer le prix' }).click()
  await expect(portfolio).toContainText('Prix enregistré')
  await expect(portfolio).toContainText('Dernière levée')
  await page.evaluate(() => { location.hash = 'portfolio' })
  await expect(portfolio).toContainText(/Saisi par vous/i)
  await expect(portfolio).not.toContainText('Sans prix')
  await expectFits(page)
  await page.evaluate(() => { location.hash = 'portfolio/risk' })
  await expect(portfolio.locator('.notice')).toContainText('ALNEO')
})

test('Portefeuille : ajouter un compte, puis y verser de l’argent', async ({ page }) => {
  const portfolio = page.locator('.portfolio')
  await page.evaluate(() => { location.hash = 'portfolio' })
  await page.getByRole('link', { name: 'Ajouter un compte' }).click()
  await page.getByLabel('Nom').fill('pea')
  await expect(portfolio).toContainText('Un autre compte porte ce nom')
  await page.getByLabel('Nom').fill('Compte joint')
  await page.getByLabel('Pays du compte').selectOption('LU')
  await expectFits(page)
  await page.getByRole('button', { name: 'Ajouter le compte' }).click()
  await expect(portfolio).toContainText('Compte ajouté : Compte joint')
  await expect(page.locator('.scope select').first()).toHaveValue('account-1')
  await expectFits(page)
  await page.evaluate(() => { location.hash = 'portfolio/add/deposit' })
  await page.getByLabel(/^Montant/).fill('1000')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(portfolio).toContainText(/1\s000,00/)
  await page.evaluate(() => { location.hash = 'tax' })
  await expect(page.locator('.tax')).toContainText('Compte joint')
})

test('Portefeuille : importer le fichier d’exemple, régler ses lignes, puis annuler', async ({ page }) => {
  const portfolio = page.locator('.portfolio')
  await page.evaluate(() => { location.hash = 'portfolio' })
  await page.getByRole('link', { name: 'Importer un fichier' }).click()
  await expect(portfolio).toContainText('Aucun fichier n’est lu sur votre appareil'.replace('’', "'"))
  await expectFits(page)
  await page.getByRole('link', { name: 'Vérifier les lignes' }).click()
  await expect(page.getByRole('button', { name: 'Ajouter 4 opérations' })).toBeVisible()
  await expectFits(page)
  await page.getByRole('link', { name: 'Régler ces lignes' }).click()
  await page.getByLabel('Quel est ce titre ?').selectOption('mc')
  await expect(portfolio).toContainText('Vérifiez que')
  await page.getByLabel('Quel est ce titre ?').selectOption('air')
  await expect(portfolio).not.toContainText('Vérifiez que')
  await page.getByRole('button', { name: 'Choisir ce titre' }).click()
  await expect(portfolio).toContainText('3 sur 5')
  await expectFits(page)
  await page.getByRole('link', { name: "Revenir à l'import" }).click()
  await page.getByRole('button', { name: 'Ajouter 7 opérations' }).click()
  await expect(portfolio).toContainText('Opérations ajoutées : 7')
  await expect(portfolio).toContainText('Lignes encore à régler : 2')
  await expectFits(page)
  await page.getByRole('link', { name: 'Les voir' }).click()
  await page.getByRole('button', { name: 'Utiliser ce taux' }).click()
  await expect(page.getByLabel('EUR pour 1 USD')).toBeFocused()
  await page.getByLabel('EUR pour 1 USD').fill('0,92')
  await page.getByRole('button', { name: 'Utiliser ce taux' }).click()
  await page.getByRole('button', { name: 'Laisser de côté' }).click()
  await expect(portfolio).toContainText('5 sur 5')
  await page.getByRole('link', { name: "Revenir à l'import" }).click()
  await expect(portfolio).toContainText('Opérations ajoutées : 8')
  await page.getByRole('link', { name: 'Voir les positions' }).click()
  await expect(portfolio).toContainText('MSFT')
  await expect(portfolio).toContainText('AIR.PA')
  await page.getByRole('link', { name: 'Importer un fichier' }).click()
  await page.getByRole('button', { name: 'Annuler cet import' }).click()
  await expect(portfolio).toContainText('Import annulé.')
  await expect(portfolio).not.toContainText('MSFT')
})

test('de la page d’accueil à la démo, dans la même langue, et retour', async ({ page }) => {
  for (const [lang, name, back] of [['es', 'Probar la demo', 'Salir de la demo'], ['en', 'Try the demo', 'Leave the demo']]) {
    await page.goto(`/home.${lang}.html`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.locator('main').getByRole('link', { name }).first().click()
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.getByRole('link', { name: back })).toHaveAttribute('href', `/home.${lang}.html`)
  }
  // La langue de l'adresse n'est pas retenue ; une autre, choisie dans la démo, l'emporte sur elle.
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await page.locator('.langs [lang=fr]').click()
  await expect(page).not.toHaveURL(/lang=/)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
})
