import { expect, test } from 'vitest'
import { takesFeedback } from './feedback'

test('la démo prend les avis sur le site, les aperçus et en développement, pas sur une copie', () => {
  for (const host of ['tradingdata.fr', 'localhost', 'openterm-pr-83-ojdlsfb4wa-ew.a.run.app']) expect(takesFeedback(host), host).toBe(true)
  for (const host of ['tradingdata.fr.example.com', 'example.com', 'openterm-ojdlsfb4wa-ew.a.run.app', 'openterm-pr-83.example.com',
    'openterm-pr-83-x.run.app.example.com']) expect(takesFeedback(host), host).toBe(false)
})

test('seule la démo ouvre Ybug : le terminal montre de vrais portefeuilles', () => {
  const files = import.meta.glob<string>('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
  const users = Object.keys(files).filter((file) => !file.includes('.test.') && /from '[./]+\/feedback'/.test(files[file]))
  expect(users).toEqual(['./demo/DemoApp.tsx'])
})
