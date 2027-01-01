import { expect, test, type Page } from '@playwright/test'

/** Clés d'accès simulées par Chromium, avec ou sans chiffrement (PRF). */
async function open(page: Page, hasPrf: boolean, section = 'asked') {
  const browser = await page.context().newCDPSession(page)
  await browser.send('WebAuthn.enable')
  await browser.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true, hasPrf,
    },
  })
  await page.goto('/passkey-test.html')
  return page.locator(`#${section}`)
}

test('chiffre, recharge la page, déchiffre, et donne toujours le même code', async ({ page }) => {
  const sent: string[] = []
  page.on('request', (request) => { if (request.method() !== 'GET' || request.url().includes('/api/')) sent.push(request.url()) })
  const section = await open(page, true)
  await expect(section.getByRole('button', { name: 'Encrypt' })).toBeDisabled()
  await section.getByRole('button', { name: 'Create' }).click()
  await expect(section.getByRole('status')).toContainText('Passkey created')
  await section.getByRole('button', { name: '2. Encrypt' }).click()
  await expect(section.getByRole('status')).toContainText('Encrypted')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Example SA')
  await section.getByRole('button', { name: 'Reload and decrypt' }).click()
  await section.getByRole('button', { name: '3. Decrypt' }).click()
  await expect(section.getByRole('status')).toContainText('It works')
  await expect(page.locator('#report')).toContainText('decrypted: yes, after reloading the page')

  const code = page.locator('#other')
  await code.getByRole('button').click()
  await expect(code.getByRole('status')).toHaveText(/^Code: [0-9a-f]{10}$/)
  const first = await code.getByRole('status').textContent()
  await page.reload()
  await code.getByRole('button').click()
  await expect(code.getByRole('status')).toHaveText(first!)
  expect(sent).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

// La clé simulée ne donne un secret que si on l'a demandé à la création. Les vraies peuvent faire autrement : c'est l'essai 2.
for (const [section, hasPrf] of [['asked', false], ['plain', true]] as const) {
  test(`${section} : dit clairement quand la clé d’accès ne sait pas chiffrer`, async ({ page }) => {
    const box = await open(page, hasPrf, section)
    await box.getByRole('button', { name: 'Create' }).click()
    await box.getByRole('button', { name: '2. Encrypt' }).click()
    await expect(box.getByRole('status')).toContainText('gives no secret')
    await expect(page.locator('#report')).toContainText('encrypted: NO')
    await expect(box.getByRole('button', { name: 'decrypt' })).toBeDisabled()
  })
}
