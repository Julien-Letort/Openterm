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
  await page.getByRole('link', { name: 'Risque' }).click()
  await expect(title(page)).toHaveText('Portefeuille · Risque')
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
  expect(outside).toEqual([])
  await button.click()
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
  const small = await page.locator('button:visible, a:visible, select:visible').evaluateAll((all) =>
    all.filter((el) => el.getBoundingClientRect().height < 36).map((el) => el.textContent))
  expect(small).toEqual([])
  if (isPhone()) await expect(page.locator('.module-tabs')).toBeInViewport({ ratio: 1 })
})
