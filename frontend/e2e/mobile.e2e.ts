import { expect, test, type Page } from '@playwright/test'

const isPhone = () => test.info().project.name.startsWith('phone')
const isTouch = () => test.info().project.name !== 'desktop'

/** Touches de fonction, et code du panneau qu'elles ouvrent. */
const SCREENS: [string, string][] = [
  ['F2', 'GP'], ['F6', 'EQ'], ['F7', 'FX'], ['F8', 'YCRV'], ['F9', 'CMDTY'], ['F10', 'CRYPTO'], ['ECO', 'ECO'],
  ['VOL', 'VOL'], ['MOST', 'MOST'], ['OMON', 'OMON'], ['IVOL', 'IVOL'], ['COMP', 'COMP'], ['F4', 'N'], ['TOP', 'N'],
]
const PANELS = ['MKT', 'W', 'DES', 'N']

const panel = (page: Page, code: string) =>
  page.locator('.panel:visible').filter({ has: page.locator('.panel-code', { hasText: new RegExp(`^${code}$`) }) })

async function openScreen(page: Page, key: string) {
  if (isPhone()) await page.locator('.tabs button').last().tap()
  await page.locator('.fkeys button').filter({ has: page.locator('.fk', { hasText: new RegExp(`^${key}$`) }) }).click()
}

async function loaded(page: Page, code: string) {
  await expect(panel(page, code)).toBeVisible()
  await expect(panel(page, code).getByText('Chargement')).toHaveCount(0)
  await expect(page.locator('.status.err')).toHaveCount(0)
}

/** Rien ne dépasse de l'écran, sauf dans une zone qui défile horizontalement. */
async function expectFits(page: Page) {
  const found = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const scrolls = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
        if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true
      return false
    }
    return {
      page: document.documentElement.scrollWidth - width,
      out: [...document.querySelectorAll('.app *')]
        .filter((el) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && r.right > width + 1 && getComputedStyle(el).visibility === 'visible' && !scrolls(el)
        })
        .map((el) => `${el.tagName}.${el.getAttribute('class')}`),
    }
  })
  expect(found).toEqual({ page: 0, out: [] })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.big').first()).toBeVisible()
})

test.describe('écrans tactiles', () => {
  test.beforeEach(() => test.skip(!isTouch(), 'téléphones et tablettes'))

  for (const [key, code] of SCREENS) {
    test(`${key} s'ouvre au doigt et tient dans la largeur`, async ({ page }) => {
      await openScreen(page, key)
      await loaded(page, code)
      await expectFits(page)
    })
  }

  test("l'aide tient dans la largeur", async ({ page }) => {
    await openScreen(page, 'F1')
    await expect(page.locator('.help')).toBeVisible()
    await expectFits(page)
    await page.locator('.help header button').tap()
    await expect(page.locator('.help')).toHaveCount(0)
  })

  test('<GO> lance la commande, sans zoom à la saisie', async ({ page }) => {
    const input = page.locator('.cmdbar input')
    await input.fill('msft')
    await page.locator('.go').tap()
    await expect(panel(page, 'GP').locator('.panel-title .ticker')).toHaveText('MSFT')
    await expect(input).toHaveValue('')
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
  })

  test('les boutons sont assez grands', async ({ page }) => {
    for (const [key, code] of SCREENS.filter(([k]) => ['F2', 'F6', 'OMON', 'COMP'].includes(k))) {
      await openScreen(page, key)
      await loaded(page, code)
      const small = await page.locator('button:visible').evaluateAll((all) =>
        all.filter((b) => b.getBoundingClientRect().height < 32).map((b) => `${b.className} ${b.textContent}`))
      expect(small).toEqual([])
    }
  })

  test('toucher une courbe affiche sa valeur, toucher ailleurs la retire', async ({ page }) => {
    await openScreen(page, 'F8')
    await loaded(page, 'YCRV')
    await page.locator('.curve-plot svg').tap({ position: { x: 120, y: 100 } })
    await expect(page.locator('.tip')).toBeVisible()
    await page.locator('.panel-title:visible').first().tap()
    await expect(page.locator('.tip')).toHaveCount(0)
  })

  test('toucher le graphique lit une bougie', async ({ page }) => {
    const ohlc = page.locator('.ohlc')
    const last = await ohlc.textContent()
    await page.locator('.chart-box').tap({ position: { x: 60, y: 80 } })
    await expect(ohlc).not.toHaveText(last!)
  })

  test('le menu des indicateurs et les dessins marchent au doigt', async ({ page }) => {
    await page.locator('.studies > button').tap()
    const rows = page.locator('.study-row')
    const before = await rows.count()
    await page.locator('.study-menu .lyt-item').first().tap()
    await expect(rows).toHaveCount(before + 1)
    await expectFits(page)
    const menu = (await page.locator('.study-menu').boundingBox())!
    const box = (await panel(page, 'GP').boundingBox())!
    expect(menu.x + menu.width).toBeLessThanOrEqual(box.x + box.width + 1)
    await page.locator('.studies > button').dispatchEvent('click')
    await expect(rows).toHaveCount(0)

    await page.locator('.chart-tools > .group').last().locator('button').first().tap() // ligne de tendance
    await page.locator('.chart-box').tap({ position: { x: 60, y: 60 } })
    await page.locator('.chart-box').tap({ position: { x: 160, y: 90 } })
    await expect(page.locator('.draw-bar')).toBeVisible()
    await expectFits(page)
  })

  test("l'appui long montre l'infobulle sans déclencher l'élément", async ({ page }) => {
    await openScreen(page, 'F6')
    await loaded(page, 'EQ')
    const tile = page.locator('.tile').first()
    const { x, y } = (await tile.boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 20, y: y + 20 }] })
    await expect(page.locator('.touch-tip')).toHaveText((await tile.getAttribute('title'))!)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(panel(page, 'EQ')).toBeVisible()
  })
})

test.describe('téléphone', () => {
  test.beforeEach(() => test.skip(!isPhone(), 'téléphones'))

  test('un seul panneau à la fois, en pleine largeur', async ({ page }) => {
    for (const [i, code] of ['GP', ...PANELS].entries()) {
      await page.locator('.tabs button').nth(i).tap()
      await loaded(page, code)
      await expect(page.locator('.panel:visible')).toHaveCount(1)
      expect((await panel(page, code).boundingBox())!.width).toBe(page.viewportSize()!.width)
      await expectFits(page)
    }
  })

  test('le menu couvre exactement le panneau, sans le redimensionner', async ({ page }) => {
    const stage = page.locator('.stage')
    const before = await stage.boundingBox()
    await page.locator('.tabs button').last().tap()
    expect(await page.locator('.phone-menu').boundingBox()).toEqual(before)
    expect(await stage.boundingBox()).toEqual(before)
    await page.locator('.phone-menu .legal a').last().scrollIntoViewIfNeeded()
    await expect(page.locator('.phone-menu .legal a').last()).toBeInViewport()
  })

  test("ne modifie pas la disposition de l'ordinateur", async ({ page }) => {
    const mine = {
      name: 'MOI', locked: false,
      items: [{ i: 'MAIN', x: 0, y: 0, w: 16, h: 24 }, { i: 'W', x: 16, y: 0, w: 8, h: 24 }], saved: {},
    }
    await page.evaluate((l) => localStorage.setItem('openterm.layout', JSON.stringify(l)), mine)
    await page.reload()
    await page.locator('.tabs button').nth(1).tap()
    await loaded(page, 'MKT') // masqué sur l'ordinateur, accessible ici
    await page.locator('.cmdbar input').fill('LYT STANDARD')
    await page.locator('.go').tap()
    await expect(page.locator('.cmd-msg')).toBeVisible()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('openterm.layout')!))).toEqual(mine)
  })

  test("les options montrent les calls ou les puts, avec le prix d'exercice d'abord", async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'le tableau complet tient à l’horizontale')
    await openScreen(page, 'OMON')
    await loaded(page, 'OMON')
    await expect(page.locator('.chain thead th')).toHaveCount(7)
    await expect(page.locator('.chain thead th').first()).toHaveClass('strike')
    const first = page.locator('.chain tbody tr').first()
    const calls = await first.textContent()
    await page.locator('.sides button').last().tap()
    await expect(first).not.toHaveText(calls!)
  })
})

test('les options gardent un tableau lisible', async ({ page }) => {
  test.skip(!isTouch(), 'téléphones et tablettes')
  await openScreen(page, 'OMON')
  await loaded(page, 'OMON')
  expect((await page.locator('.omon-table').boundingBox())!.height).toBeGreaterThanOrEqual(190)
})

test.describe("copier pour l'IA", () => {
  const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())
  const command = async (page: Page, text: string) => {
    await page.locator('.cmdbar input').fill(text)
    await page.locator('.cmdbar input').press('Enter')
  }
  test.beforeEach(({ context }) => context.grantPermissions(['clipboard-read', 'clipboard-write']))

  test('chaque écran se copie, avec sa source et un lien', async ({ page }) => {
    const all = ['AAPL', 'EQ', 'FX', 'CMDTY', 'CRYPTO', 'VOL', 'YCRV EU', 'ECO FR', 'AAPL OMON', 'AAPL IVOL', 'MOST LOSERS',
      'AAPL MC.PA COMP 5Y', 'AAPL DES', 'AAPL N', 'TOP', 'W', 'MKT']
    for (const text of all) {
      await command(page, text)
      const copy = page.locator('.panel.active .copy-ai')
      await copy.click()
      await expect(page.locator('.panel.active .copy-result')).toContainText('Copié')
      const result = (await page.locator('.panel.active .copy-result').boundingBox())!
      expect(result.x).toBeGreaterThanOrEqual(0)
      expect(result.x + result.width).toBeLessThanOrEqual(page.viewportSize()!.width)
      const copied = await clipboard(page)
      expect(copied, text).toContain('DONNÉES SIMULÉES')
      expect(copied, text).toMatch(/\/#go=\S+/)
      expect(copied, text).not.toMatch(/undefined|NaN|\[object|\{\w+\}/)
      expect(copied.length, text).toBeLessThan(12_000)
    }
  })

  test('la commande COPY copie le panneau actif', async ({ page }) => {
    await command(page, 'YCRV EU')
    await loaded(page, 'YCRV')
    await expect(page.locator('.panel.active .copy-ai')).toBeVisible()
    await command(page, 'COPY')
    await expect(page.locator('.panel.active .copy-result')).toContainText('Copié')
    expect(await clipboard(page)).toContain('#go=YCRV%20EU')
  })

  test("un lien ouvre l'écran, mais ne modifie rien", async ({ page }) => {
    await page.goto('/#go=MC.PA%20GP%205Y')
    await expect(panel(page, 'GP').locator('.panel-title .ticker')).toHaveText('MC.PA')
    await expect(panel(page, 'GP').locator('.periods .on')).toHaveText('5Y')
    await expect(page).toHaveURL(/\/$/)
    await page.goto('/#go=YCRV%20EU') // page déjà ouverte
    await expect(panel(page, 'YCRV')).toBeVisible()
    const saved = () => page.evaluate(() => localStorage.getItem('openterm.watchlist'))
    const before = await saved()
    await page.goto('/#go=DEL%20AAPL')
    await expect(page).toHaveURL(/\/$/)
    expect(await saved()).toBe(before)
  })

  test('un refus du navigateur est signalé', async ({ page }) => {
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refus')) })
    await page.locator('.panel.active .copy-ai').click()
    await expect(page.locator('.panel.active .copy-result')).toContainText('Copie impossible')
  })
})

test.describe('profil', () => {
  const PICTURE = 'https://lh3.googleusercontent.com/a/ada=s96-c'
  const ADA = { email: 'ada@example.com', name: null, picture: null, preferences: { lang: 'fr' } }
  const signedInAs = async (page: Page, user: object) => {
    await page.route('**/api/me', (route) => route.fulfill({ json: { user } }))
    await page.reload()
  }
  const button = (page: Page) => page.getByRole('button', { name: 'Compte' })
  const menu = (page: Page) => page.getByRole('group', { name: 'Compte' })
  const title = (page: Page) => page.getByRole('heading', { name: 'Profil' })
  const openProfile = async (page: Page) => {
    await button(page).click()
    await menu(page).getByRole('link', { name: 'Profil' }).click()
    await expect(title(page)).toBeVisible()
  }

  test('le bouton est en haut à droite, avec la photo de Google', async ({ page }) => {
    await page.route(PICTURE, (route) => route.fulfill({
      contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"/>' }))
    await signedInAs(page, { email: `${'ada.'.repeat(20)}lovelace@example.com`, name: 'Ada Lovelace', picture: PICTURE, preferences: null })
    await expect(button(page).locator('img')).toHaveAttribute('src', PICTURE)
    const { width } = page.viewportSize()!
    const at = (await button(page).boundingBox())!
    expect(at.y).toBeLessThan(12)
    expect(width - at.x - at.width).toBeLessThan(12)
    expect(at.width).toBe(at.height)
    await button(page).click()
    await expect(menu(page)).toContainText('Ada Lovelace')
    await expectFits(page)
    await menu(page).getByRole('link', { name: 'Se déconnecter' }).click({ trial: true })
  })

  test('sans photo, ou si elle ne se charge pas, une silhouette la remplace', async ({ page }) => {
    await page.route(PICTURE, (route) => route.abort())
    await signedInAs(page, { ...ADA, picture: PICTURE })
    await expect(button(page).locator('svg')).toBeVisible()
    await signedInAs(page, ADA)
    await expect(button(page).locator('svg')).toBeVisible()
  })

  test('la barre du haut tient sur un très petit téléphone', async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'téléphone')
    await page.setViewportSize({ width: 320, height: 568 })
    await signedInAs(page, { ...ADA, preferences: { lang: 'es' } }) // l'étiquette la plus longue
    await page.locator('.account-btn').tap()
    await expect(page.locator('.account-menu')).toBeVisible()
    await expectFits(page)
    expect((await page.locator('.cmdbar input').boundingBox())!.width).toBeGreaterThan(60)
    // Les trois langues tiennent sur une ligne du profil.
    await page.locator('.account-menu a').first().tap()
    await expect(page.locator('.page .langs button')).toHaveCount(3)
    const rows = await page.locator('.page .langs button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top))
    expect(new Set(rows).size).toBe(1)
  })

  test("le menu se ferme sans changer d'écran", async ({ page }) => {
    await signedInAs(page, ADA)
    await openScreen(page, 'F6')
    await loaded(page, 'EQ')
    for (const close of [
      () => page.keyboard.press('Escape'),
      () => button(page).click(),
      () => page.locator('.panel-title:visible').first().click({ position: { x: 5, y: 5 } }), // le menu couvre la suite du titre
    ]) {
      await button(page).click()
      await expect(menu(page)).toBeVisible()
      await close()
      await expect(menu(page)).toHaveCount(0)
      await expect(panel(page, 'EQ')).toBeVisible()
    }
  })

  test("la page couvre tout, et l'écran d'avant revient", async ({ page }) => {
    await signedInAs(page, { ...ADA, name: 'Ada Lovelace' })
    await openScreen(page, 'F6')
    await loaded(page, 'EQ')
    if (isPhone()) await page.locator('.tabs button').last().tap() // aussi depuis le menu du téléphone
    for (const leave of [
      () => page.getByRole('button', { name: 'Retour au terminal' }).click(),
      () => page.keyboard.press('Escape'),
      () => page.goBack(),
    ]) {
      await openProfile(page)
      await expect(page.locator('.page')).toContainText('Ada Lovelace')
      await expect(page.locator('.page')).toContainText('ada@example.com')
      await expect(page.locator('.panel:visible')).toHaveCount(0)
      const box = (await page.locator('.page').boundingBox())!
      const { width, height } = page.viewportSize()!
      expect([box.x, box.width, Math.round(box.y + box.height)]).toEqual([0, width, height])
      await expectFits(page)
      await leave()
      await expect(title(page)).toHaveCount(0)
      await expect(panel(page, 'EQ')).toBeVisible()
    }
  })

  test("la page reste après actualisation, et une commande la quitte", async ({ page }) => {
    await signedInAs(page, ADA)
    await openProfile(page)
    await page.reload()
    await expect(title(page)).toBeVisible()
    await page.locator('.cmdbar input').fill('MSFT')
    await page.keyboard.press('Enter')
    await expect(title(page)).toHaveCount(0)
    await expect(panel(page, 'GP').locator('.panel-title .ticker')).toHaveText('MSFT')

    await openProfile(page)
    await page.route('**/auth/logout', (route) => route.fulfill({ body: 'au revoir' }))
    await page.locator('.page').getByRole('link', { name: 'Se déconnecter' }).click()
    await expect(page).toHaveURL(/\/auth\/logout$/)
  })

  test('la langue se choisit dans le profil et suit le compte', async ({ page }) => {
    const sent: unknown[] = []
    let status = 204
    await page.route('**/api/me/preferences', (route) => {
      sent.push(route.request().method(), route.request().postDataJSON())
      return route.fulfill(status === 204 ? { status } : { status, json: { detail: { code: 'preferences_not_saved' } } })
    })
    await signedInAs(page, ADA)
    await expect(button(page)).toBeVisible()
    await expect(page.locator('.langs')).toHaveCount(0)
    if (isPhone()) {
      await page.locator('.tabs button').last().tap()
      await expect(page.locator('.phone-menu')).toBeVisible()
      await expect(page.locator('.langs')).toHaveCount(0)
    }
    await openProfile(page)
    await page.getByRole('button', { name: 'English' }).click()
    await expect(page.getByRole('heading', { name: 'Preferences' })).toBeVisible()
    await expect(page.getByRole('status')).toBeEmpty()
    await expectFits(page)
    expect(sent).toEqual(['PATCH', { lang: 'en' }])

    status = 503
    await page.getByRole('button', { name: 'Español' }).click()
    await expect(page.getByRole('heading', { name: 'Preferencias' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText('solo en este dispositivo')
  })

  test("le compte décide de la langue, ou reçoit celle de l'appareil", async ({ page }) => {
    const sent: unknown[] = []
    await page.route('**/api/me/preferences', (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill({ status: 204 })
    })
    const shown = (lang: string) => expect(page.locator('html')).toHaveAttribute('lang', lang)
    await signedInAs(page, { ...ADA, preferences: { lang: null } }) // rien de choisi nulle part
    await expect(page.locator('.account-btn')).toBeVisible()
    expect(sent).toEqual([])

    await page.evaluate(() => localStorage.setItem('openterm.lang', 'es'))
    await signedInAs(page, { ...ADA, preferences: { lang: null } })
    await expect.poll(() => sent).toEqual([{ lang: 'es' }])
    await shown('es')
    await signedInAs(page, { ...ADA, preferences: { lang: 'en' } })
    await shown('en')
    await signedInAs(page, { ...ADA, preferences: null }) // base de données en panne
    await expect(page.locator('.account-btn')).toBeVisible()
    await shown('en')
    expect(sent).toHaveLength(1)
  })

  const remove = (page: Page) => page.getByRole('button', { name: 'Supprimer définitivement mon compte' })

  test('sans les réglages nécessaires, le profil dit comment demander la suppression', async ({ page }) => {
    await signedInAs(page, { ...ADA, deletable: false, confirmed: true })
    await openProfile(page)
    await expect(page.locator('.page a[href="mailto:privacy@tradingdata.fr"]')).toBeVisible()
    await expect(remove(page)).toHaveCount(0)
    await expect(page.getByRole('link', { name: "S'identifier à nouveau" })).toHaveCount(0)
    await expectFits(page)
  })

  test("supprimer le compte demande de s'identifier à nouveau", async ({ page }) => {
    await signedInAs(page, { ...ADA, deletable: true, confirmed: false })
    await openProfile(page)
    await expect(remove(page)).toHaveCount(0)
    await expect(page.getByRole('link', { name: "S'identifier à nouveau" })).toHaveAttribute('href', '/auth/login?confirm=1&lang=fr')
  })

  test("la suppression n'est annoncée que si elle a réussi, puis cet appareil oublie tout", async ({ page }) => {
    let status = 503
    let code = 'deletion_failed'
    const sent: string[] = []
    await signedInAs(page, { ...ADA, deletable: true, confirmed: true })
    await page.route('**/api/me', (route) => {
      if (route.request().method() === 'GET') return route.fallback()
      sent.push(route.request().method())
      return route.fulfill(status === 204 ? { status } : { status, json: { detail: { code } } })
    })
    await openProfile(page)
    await expect(remove(page)).toBeDisabled()
    await page.getByRole('checkbox').focus()
    await page.keyboard.press('Space') // la frappe ne part pas vers la ligne de commande
    await expect(page.getByRole('checkbox')).toBeChecked()
    await expectFits(page)
    await remove(page).click()
    await expect(page.locator('.page section').last().getByRole('alert')).toContainText("la suppression n'est pas terminée")
    expect(await page.evaluate(() => localStorage.getItem('openterm.watchlist'))).not.toBeNull()

    status = 204
    await page.evaluate(() => localStorage.setItem('autre', '1'))
    await remove(page).click()
    await expect(page.getByRole('heading', { name: 'Votre compte est supprimé' })).toBeVisible()
    await expect(page.getByRole('link', { name: "Retour à l'accueil" })).toHaveAttribute('href', '/auth/logout')
    await expect(page.locator('.app')).toHaveCount(0)
    expect(sent).toEqual(['DELETE', 'DELETE'])
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage))).toEqual(['autre'])
  })

  test("une confirmation d'identité trop ancienne est redemandée", async ({ page }) => {
    await signedInAs(page, { ...ADA, deletable: true, confirmed: true })
    await page.route('**/api/me', (route) => route.request().method() === 'GET'
      ? route.fallback() : route.fulfill({ status: 403, json: { detail: { code: 'confirm_identity' } } }))
    await openProfile(page)
    await page.getByRole('checkbox').check()
    await remove(page).click()
    await expect(page.getByRole('link', { name: "S'identifier à nouveau" })).toBeVisible()
    await expect(remove(page)).toHaveCount(0)
  })

  test('la liste de suivi et les dispositions suivent le compte', async ({ page }) => {
    const sent: unknown[] = []
    let status = 204
    await page.route('**/api/me/preferences', (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill(status === 204 ? { status } : { status, json: { detail: { code: 'preferences_not_saved' } } })
    })
    const items = [{ i: 'MAIN', x: 0, y: 0, w: 24, h: 24 }]
    const stored = (key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key)
    const list = () => stored('openterm.watchlist')
    const command = async (text: string) => {
      await page.locator('.cmdbar input').fill(text)
      await page.locator('.cmdbar input').press('Enter')
    }
    const as = (watchlist: string[] | null, layouts: object[] | null) =>
      signedInAs(page, { ...ADA, preferences: { lang: 'fr', watchlist, layouts } })

    // Rien de choisi nulle part : rien à enregistrer.
    await as(null, null)
    await expect(button(page)).toBeVisible()
    await expect.poll(() => stored('openterm.synced.watchlist')).toBe(1)
    expect(sent).toEqual([])

    // Le compte décide, et un changement est enregistré.
    await as(['MC.PA', 'NVDA'], [{ name: 'MATIN', items }])
    await expect.poll(list).toEqual(['MC.PA', 'NVDA'])
    await expect.poll(async () => (await stored('openterm.layout')).saved).toEqual({ MATIN: items })
    await command('ADD TSLA')
    await expect.poll(() => sent).toEqual([{ watchlist: ['MC.PA', 'NVDA', 'TSLA'] }])
    await expect.poll(() => stored('openterm.synced.watchlist')).toBe(1)

    // Enregistrement impossible : un message le dit, et l'ouverture suivante réessaie.
    status = 503
    await command('ADD AIR.PA')
    await expect(page.locator('.cmdbar')).toContainText('sur cet appareil seulement')
    status = 204
    await as(['MC.PA', 'SAP.DE', 'NVDA', 'TSLA'], [{ name: 'MATIN', items }])
    await expect(button(page)).toBeVisible()
    if (!isPhone()) {
      sent.length = 0
      await command('LYT SAVE SOIR')
      await expect.poll(() => sent.length).toBe(1)
      expect((sent[0] as { layouts: { name: string }[] }).layouts.map((l) => l.name)).toEqual(['MATIN', 'SOIR'])
      await command('LYT DEL MATIN')
      await expect.poll(() => sent.length).toBe(2)
      expect((sent[1] as { layouts: { name: string }[] }).layouts.map((l) => l.name)).toEqual(['SOIR'])
    }

    // Une autre personne, sur le même appareil, ne reçoit pas la liste de la première.
    sent.length = 0
    await expect.poll(() => stored('openterm.synced.watchlist')).toBe(1)
    await expect.poll(() => stored('openterm.synced.layouts')).toBe(1)
    await as(null, null)
    await expect.poll(async () => (await list())[0]).toBe('AAPL')
    expect((await stored('openterm.layout')).saved).toEqual({})
    expect(sent).toEqual([])
  })

  test("un appareil déjà utilisé ajoute ses titres au compte", async ({ page }) => {
    const sent: unknown[] = []
    await page.route('**/api/me/preferences', (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill({ status: 204 })
    })
    await page.evaluate(() => localStorage.setItem('openterm.watchlist', '["AAPL","OR.PA"]'))
    await signedInAs(page, { ...ADA, preferences: { lang: 'fr', watchlist: ['MC.PA'], layouts: [] } })
    await expect.poll(() => sent).toEqual([{ watchlist: ['MC.PA', 'OR.PA'] }])

    // Base de données en panne : rien n'est envoyé, le compte ne peut pas être écrasé.
    await signedInAs(page, { ...ADA, preferences: null })
    await expect(button(page)).toBeVisible()
    await page.locator('.cmdbar input').fill('ADD TSLA')
    await page.locator('.cmdbar input').press('Enter')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('openterm.synced.watchlist'))).toBeNull()
    expect(sent).toHaveLength(1)
  })

  test('le format des dates se choisit dans le profil et suit le compte', async ({ page }) => {
    const sent: unknown[] = []
    await page.route('**/api/me/preferences', (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill({ status: 204 })
    })
    await signedInAs(page, ADA)
    await openScreen(page, 'F8')
    await loaded(page, 'YCRV')
    const dates = panel(page, 'YCRV').getByText(/^\d{4}-\d{2}-\d{2}$/).first()
    await expect(dates).toHaveCount(0)
    await openProfile(page)
    const choice = (name: string) => page.getByRole('group', { name: 'Format des dates' }).getByRole('button', { name })
    await expect(choice('Selon la langue')).toHaveAttribute('aria-pressed', 'true')
    await choice('2026-12-24').click()
    await expect(choice('2026-12-24')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => sent).toEqual([{ dates: 'ymd' }])
    await expectFits(page)
    await page.keyboard.press('Escape')
    await expect(dates).toBeVisible() // tout de suite, sans recharger

    await signedInAs(page, { ...ADA, preferences: { lang: 'fr', dates: 'mdy' } }) // le compte décide
    await openProfile(page)
    await expect(choice('12/24/2026')).toHaveAttribute('aria-pressed', 'true')
    expect(sent).toHaveLength(1)
  })

  const PASSWORD_ACCOUNT = { ...ADA, password: true, editable: true, confirmed: true }

  test('changer le nom, sans que la frappe parte vers la ligne de commande', async ({ page }) => {
    const sent: unknown[] = []
    await page.route('**/api/me/name', (route) => {
      sent.push(route.request().method(), route.request().postDataJSON())
      return route.fulfill({ status: 204 })
    })
    await signedInAs(page, PASSWORD_ACCOUNT)
    await openProfile(page)
    const change = page.getByRole('button', { name: 'Modifier le nom' })
    await change.click()
    await page.keyboard.press('Escape') // annule, sans quitter le profil
    await expect(page.getByLabel('Nom', { exact: true })).toHaveCount(0)
    await expect(title(page)).toBeVisible()
    await change.click()
    await page.getByLabel('Nom', { exact: true }).pressSequentially('Ada Lovelace')
    await expect(page.locator('.cmdbar input')).toHaveValue('')
    await expectFits(page)
    await page.keyboard.press('Enter')
    await expect(page.locator('.page dl').first()).toContainText('Ada Lovelace')
    expect(sent).toEqual(['PUT', { name: 'Ada Lovelace' }])
    await button(page).click()
    await expect(menu(page)).toContainText('Ada Lovelace')
  })

  test('le lien de mot de passe est annoncé seulement quand Auth0 a accepté', async ({ page }) => {
    let status = 503
    await page.route('**/api/me/password', (route) => route.fulfill(
      status === 204 ? { status } : { status, json: { detail: { code: 'password_link_failed' } } }))
    await signedInAs(page, { ...PASSWORD_ACCOUNT, editable: false }) // aperçu : pas de Management API
    await openProfile(page)
    await expect(page.getByRole('button', { name: 'Modifier le nom' })).toHaveCount(0)
    const link = page.getByRole('button', { name: 'Recevoir un lien pour le changer' })
    await link.click()
    await expect(page.locator('.page')).toContainText("le lien n'a pas pu être envoyé")
    await expect(page.locator('.page')).not.toContainText('Demande envoyée')
    status = 204
    await link.click()
    await expect(page.locator('.page')).toContainText('Demande envoyée. Le lien arrive par e-mail à ada@example.com')
  })

  test('un compte Google ne propose aucun de ces changements', async ({ page }) => {
    await signedInAs(page, { ...ADA, name: 'Ada', password: false, editable: false, confirmed: true, deletable: true })
    await openProfile(page)
    await expect(page.locator('.page')).toContainText('se changent chez Google')
    for (const name of ['Modifier le nom', 'Recevoir un lien pour le changer'])
      await expect(page.getByRole('button', { name })).toHaveCount(0)
    await expect(remove(page)).toBeVisible() // mais il peut être supprimé
  })

  test('ajouter, recadrer puis retirer une photo', async ({ page }) => {
    const sent: { method: string; type?: string; body: Buffer | null }[] = []
    let status = 503
    await page.route('**/api/me/picture*', (route) => {
      const asked = route.request()
      if (asked.method() === 'GET') return route.fulfill({ contentType: 'image/jpeg', body: sent.at(-1)!.body! })
      sent.push({ method: asked.method(), type: asked.headers()['content-type'], body: asked.postDataBuffer() })
      if (status !== 200) return route.fulfill({ status, json: { detail: { code: 'picture_not_changed' } } })
      return route.fulfill({ json: asked.method() === 'PUT'
        ? { picture: '/api/me/picture?v=1', own_picture: true } : { picture: null, own_picture: false } })
    })
    // Une photo deux fois plus large que haute : rouge à gauche, bleue à droite.
    const photo = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 400
      const context = canvas.getContext('2d')!
      context.fillStyle = '#f00'
      context.fillRect(0, 0, 400, 400)
      context.fillStyle = '#00f'
      context.fillRect(400, 0, 400, 400)
      return canvas.toDataURL('image/png').split(',')[1]
    }), 'base64')
    const choose = async (buffer: Buffer) => {
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: /^(Ajouter une|Changer la) photo$/ }).click()
      await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer })
    }
    const section = page.locator('.page section').first()
    const frame = page.getByRole('group', { name: /Recadrer/ })
    const save = section.getByRole('button', { name: 'Enregistrer' })

    await signedInAs(page, { ...PASSWORD_ACCOUNT, own_picture: false })
    await openProfile(page)
    await choose(Buffer.from('pas une image'))
    await expect(section).toContainText('cette image ne peut pas être lue')

    await choose(photo)
    await expect(frame).toBeFocused()
    await page.keyboard.press('Escape') // annule, sans quitter le profil
    await expect(frame).toHaveCount(0)
    await expect(title(page)).toBeVisible()

    await choose(photo)
    await expectFits(page)
    const box = (await frame.boundingBox())!
    await page.mouse.move(box.x + 60, box.y + 60)
    await page.mouse.down()
    await page.mouse.move(box.x + 230, box.y + 60, { steps: 4 }) // montre la gauche : tout est rouge
    await page.mouse.up()
    await save.click()
    await expect(section).toContainText("n'a pas pu être enregistrée")
    status = 200
    await save.click() // le recadrage est resté
    await expect(section).toContainText('Photo enregistrée.')
    expect(sent.map(({ method, type }) => [method, type])).toEqual([['PUT', 'image/jpeg'], ['PUT', 'image/jpeg']])
    const right = await page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob())
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')!
      canvas.width = canvas.height = 512
      context.drawImage(image, 0, 0)
      return [image.width, image.height, ...context.getImageData(500, 256, 1, 1).data]
    }, sent[1].body!.toString('base64'))
    expect(right.slice(0, 2)).toEqual([512, 512])
    expect(right[2]).toBeGreaterThan(240)
    expect(right[4]).toBeLessThan(15)
    for (const place of ['.page header', '.account-btn'])
      await expect(page.locator(`${place} .avatar img`)).toHaveAttribute('src', '/api/me/picture?v=1')

    await section.getByRole('button', { name: 'Retirer la photo' }).click()
    await expect(section).toContainText('Photo retirée.')
    await expect(page.locator('.avatar img')).toHaveCount(0)

    await signedInAs(page, { ...PASSWORD_ACCOUNT, own_picture: null }) // base en panne
    await openProfile(page)
    await expect(page.getByRole('button', { name: /photo/ })).toHaveCount(0)
  })

  test("n'apparaît pas sans comptes", async ({ page }) => {
    await page.goto('/#profile')
    const me = page.waitForResponse('**/api/me')
    await page.reload()
    expect(await (await me).json()).toEqual({ user: null })
    await expect(page.locator('.big').first()).toBeVisible()
    await expect(button(page)).toHaveCount(0)
    await expect(title(page)).toHaveCount(0)
    if (isPhone()) await page.locator('.tabs button').last().tap()
    await page.locator('.langs button', { hasText: 'EN' }).click() // la langue reste à sa place
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  })
})

test('ordinateur et tablette gardent la grille de panneaux', async ({ page }) => {
  test.skip(isPhone(), 'grands écrans')
  for (const code of ['GP', ...PANELS]) await expect(panel(page, code)).toBeVisible()
  await expect(page.locator('.tabs')).toHaveCount(0)
  await expectFits(page)
})
