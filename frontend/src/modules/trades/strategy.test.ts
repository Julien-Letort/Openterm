import { expect, it } from 'vitest'
import { sameRules, type Strategy } from './strategy'

it('seuls les réglages que la règle utilise demandent un nouvel essai', () => {
  const one: Strategy = { id: 'a', rule: 'above_average', symbol: 'MC.PA', average: 200, short: 50, fee: 5, years: 5, tested: true }
  expect(sameRules(one, { ...one, name: 'Autre', short: 20 })).toBe(true)
  expect(sameRules(one, { ...one, average: 100 })).toBe(false)
  expect(sameRules({ ...one, rule: 'averages_cross' }, { ...one, rule: 'averages_cross', short: 20 })).toBe(false)
  expect(sameRules({ ...one, rule: 'monthly' }, { ...one, rule: 'monthly', average: 100 })).toBe(true)
  expect(sameRules(one, { ...one, fee: 0 })).toBe(false)
})
