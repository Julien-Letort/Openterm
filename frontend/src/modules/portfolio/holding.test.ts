import { expect, it } from 'vitest'
import { createDemo } from '../../demo/backend'
import { holding } from './holding'

const demo = createDemo(new Date('2026-12-31T18:00:00Z'))

it('montre les chiffres de la maquette', async () => {
  const nvda = holding(await demo.holdings(), 'nvda')!
  expect(nvda).toMatchObject({ symbol: 'NVDA', quantity: 60, price: 142.9, value: 7_883.41, rank: 4, count: 7 })
  expect([nvda.averageCost, nvda.weight]).toEqual([expect.closeTo(88.4, 2), expect.closeTo(12.35, 1)])
  expect(nvda.gain).toMatchObject({ price: 3_041.1, currency: -90.41, realised: 1_240.5, dividends: 2.1, total: 4_193.29 })
})

it('un titre sans cours n’a ni valeur ni gain, mais garde son coût', async () => {
  expect(holding(await demo.holdings(), 'alneo')).toMatchObject(
    { quantity: 250, averageCost: 4, price: null, value: null, weight: null, rank: null, gain: null })
})

it('réunit les comptes', async () => {
  const portfolio = await demo.holdings()
  const mine = portfolio.positions.find((p) => p.asset === 'nvda')!
  const twice = { ...portfolio, positions: [...portfolio.positions, { ...mine, account: 'pea', quantity: 30, averageCost: 100 }] }
  expect(holding(twice, 'nvda')).toMatchObject({ quantity: 90, value: 2 * mine.value!, weight: 2 * mine.weight!, rank: 1, count: 7 })
  expect(holding(twice, 'nvda')!.averageCost).toBeCloseTo((60 * mine.averageCost + 30 * 100) / 90, 9)
})

it('titre absent des comptes affichés, inconnu, ou argent', async () => {
  const pea = await demo.holdings({ accounts: ['pea'] })
  for (const asset of ['nvda', 'inconnu', 'cash:EUR']) expect(holding(pea, asset)).toBeNull()
})
