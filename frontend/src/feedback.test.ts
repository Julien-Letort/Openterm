import { expect, test } from 'vitest'
import { onTrial } from './feedback'

test('Ybug n’est à l’essai que sur les aperçus et en développement, jamais en production', () => {
  for (const host of ['localhost', 'openterm-pr-83-ojdlsfb4wa-ew.a.run.app']) expect(onTrial(host), host).toBe(true)
  for (const host of ['tradingdata.fr', 'www.tradingdata.fr', 'openterm-ojdlsfb4wa-ew.a.run.app', 'openterm-pr-83.example.com',
    'openterm-pr-83-x.run.app.example.com']) expect(onTrial(host), host).toBe(false)
})
