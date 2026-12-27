// Retakes the screenshots of the homepage, frontend/public/home-*.webp, in each language.
//
//     node docs/home-screens.mjs URL [PASSWORD]
//
// URL is a running copy of the app with TERMINAL_DATA=mock: never publish Yahoo's data. Needs Playwright.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const { chromium } = createRequire(import.meta.url)('playwright')
const [url, password] = process.argv.slice(2)
const OUT = new URL('../frontend/public/', import.meta.url)
const LOCALES = { fr: 'fr-FR', en: 'en-US', es: 'es-ES' }
// Name, command, size of the window, and the panel to keep (the whole window without one).
const SHOTS = [
  ['terminal', 'MC.PA GP 6M', { width: 1440, height: 810 }],
  ['compare', 'AAPL MSFT 7203.T ^FCHI COMP 1Y', { width: 1500, height: 860 }, 'COMP'],
  ['options', 'AAPL OMON', { width: 1440, height: 800 }, 'OMON'],
  ['curve', 'YCRV', { width: 1340, height: 860 }, 'YCRV'],
  ['economy', 'ECO', { width: 1340, height: 778 }, 'ECO'],
]

const browser = await chromium.launch()
const converter = await browser.newPage()
/** Playwright only writes PNG and JPEG: the browser converts to WebP, at most 1600 px wide. */
const webp = (png) =>
  converter.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const scale = Math.min(1, 1600 / image.width)
    const canvas = Object.assign(document.createElement('canvas'), {
      width: Math.round(image.width * scale), height: Math.round(image.height * scale),
    })
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { data: canvas.toDataURL('image/webp', 0.8).split(',')[1], size: `${canvas.width} × ${canvas.height}` }
  }, png.toString('base64'))

await Promise.all(Object.entries(LOCALES).map(async ([lang, locale]) => {
  const context = await browser.newContext({
    locale, deviceScaleFactor: 2, timezoneId: 'Europe/Paris',
    ...(password && { httpCredentials: { username: 'openterm', password } }),
  })
  for (const [name, command, viewport, code] of SHOTS) {
    const page = await context.newPage()
    await page.setViewportSize(viewport)
    await page.goto(url)
    await page.locator('.cmdbar input').fill(command)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(3000) // data, then the chart
    const target = code ? page.locator('.panel', { has: page.locator('.panel-code', { hasText: code }) }) : page
    const { data, size } = await webp(await target.screenshot())
    const file = `home-${name}.${lang}.webp`
    writeFileSync(new URL(file, OUT), Buffer.from(data, 'base64'))
    console.log(file, size, `${Math.round((data.length * 0.75) / 1024)} KB`)
    await page.close()
  }
}))
await browser.close()
