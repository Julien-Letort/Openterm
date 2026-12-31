import { expect, it } from 'vitest'
import { createDemo } from '../../demo/backend'
import { gains } from './gains'

const demo = createDemo(new Date('2026-12-31T18:00:00Z'))

it.each([undefined, 'pea', 'ibkr', 'kraken', 'isa'])('les lignes donnent le total affiché (compte : %s)', async (account) => {
  const portfolio = await demo.holdings({ accounts: account ? [account] : undefined })
  const rows = gains(portfolio)
  const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0)
  expect(sum((r) => r.total)).toBeCloseTo(portfolio.gain, 1)
  expect(sum((r) => r.price)).toBeCloseTo(portfolio.priceEffect, 1)
  expect(sum((r) => r.currency)).toBeCloseTo(portfolio.currencyEffect, 1)
  expect(sum((r) => r.realised)).toBeCloseTo(portfolio.realised, 1)
  expect(sum((r) => r.dividends)).toBeCloseTo(portfolio.dividends, 1)
})

it('montre les chiffres de la maquette, sans le titre dont le gain est inconnu', async () => {
  const rows = gains(await demo.holdings())
  expect(rows.map((r) => [r.symbol || r.kind, r.total])).toEqual([
    ['BTC', 4_944.81], ['NVDA', 4_193.29], ['VUSA', 1_915.85], ['AAPL', 1_802.26], ['ASML.AS', 710.64], ['TTE.PA', 639],
    ['MC.PA', -652.44], ['USD', 61.87], ['interest', 38.15], ['fees', -96.4],
  ])
})
