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
  await expect(page.getByRole('link', { name: 'Quitter la démo' })).toHaveAttribute('href', '/')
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
