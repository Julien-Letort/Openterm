import { expect, it } from 'vitest'
import type { Book } from '../portfolio/transaction'
import { differenceOf, entriesOf, isFollowed, leftOf, planErrors, sizeFor, withFill, type Order } from './trading'

const ORDER: Order = { id: 'vusa', symbol: 'VUSA', side: 'buy', account: 'isa', quantity: 10, type: 'limit', limit: 82.5,
  status: 'partly_filled', placed: '2026-12-22', done: null, fills: [{ day: '2026-12-23', quantity: 4, price: 82.48, event: null }] }
const book = (cash: number): Book => ({
  first: '2026-01-01', last: '2026-12-31', accounts: [{ id: 'isa', name: 'ISA', currency: 'GBP' }], currencies: ['GBP'],
  securities: [{ asset: 'vusa', symbol: 'VUSA', name: 'ETF', currency: 'GBP', type: 'etf' }],
  price: () => 84, rate: () => 1.2, recent: () => [],
  held: (_, asset) => ({ then: asset === 'vusa' ? 0 : cash, least: asset === 'vusa' ? 0 : cash, factor: 1 }),
})
const REST = { day: '2026-12-31', quantity: 6, price: 82.5, fees: 1, event: null }

it('une exécution remplit l’ordre, qui reste à suivre tant qu’il n’est pas dans le portefeuille', () => {
  const part = withFill(ORDER, { ...REST, quantity: 1 })
  expect([part.status, leftOf(part), part.done]).toEqual(['partly_filled', 5, null])
  const all = withFill(ORDER, REST)
  expect([all.status, leftOf(all), all.done, isFollowed(all)]).toEqual(['filled', 0, '2026-12-31', true])
  expect(isFollowed({ ...all, fills: all.fills.map((f) => ({ ...f, event: 'x' })) })).toBe(false)
})

it('chaque exécution devient une opération, si le compte peut les payer toutes', () => {
  const { fills } = withFill(ORDER, REST)
  const { entries, problem } = entriesOf(ORDER, fills, book(1_000))
  expect(problem).toBeNull()
  expect(entries.map((e) => [e.kind, e.when.slice(0, 10), ...e.movements.map((m) => m.quantity)]))
    .toEqual([['buy', '2026-12-23', '4', '-329.92'], ['buy', '2026-12-31', '6', '-495.00', '-1.00']])
  // 500 £ paient l'une ou l'autre, pas les deux : il manque un versement.
  const short = entriesOf(ORDER, fills, book(500))
  expect([short.deposit, short.problem, short.entries.map((e) => e.kind)]).toEqual([325.92, null, ['deposit', 'buy', 'buy']])
  expect(short.entries[0].movements).toMatchObject([{ asset: 'cash:GBP', quantity: '325.92' }])
  expect(entriesOf({ ...ORDER, side: 'sell' }, fills, book(0)).problem).toEqual({ code: 'held', n: 0 })
})

it('un écart est positif quand il est à l’avantage de la personne', () => {
  const row = { ...ORDER, currency: 'GBP', price: 84, distancePct: 2, filled: 4, averagePrice: 82 }
  expect(differenceOf(row)).toBe(2)
  expect(differenceOf({ ...row, side: 'sell' })).toBe(-2)
  expect(differenceOf({ ...row, limit: null })).toBeNull()
})

it('le stop est sous l’entrée, l’objectif au-dessus, et on ne vend que ce que l’on a', () => {
  const plan = { side: 'buy' as const, entry: 680, stop: 630, target: 790, quantity: 6 }
  expect(planErrors(plan, 0)).toEqual({})
  expect(planErrors({ ...plan, stop: null, target: null }, 0)).toEqual({})
  expect(planErrors({ ...plan, stop: 680, target: 600 }, 0)).toEqual({ stop: 'stop', target: 'target' })
  expect(planErrors({ ...plan, entry: null, quantity: NaN }, 0)).toEqual({ entry: 'required', quantity: 'number' })
  expect([5, 6].map((held) => planErrors({ ...plan, side: 'sell' }, held).quantity)).toEqual(['held', undefined])
})

it('la quantité suit la perte acceptée', () => {
  expect(sizeFor(300, 680, 630, 1)).toBe(6)
  expect(sizeFor(300, 680, 630, 0.9)).toBe(6)
  expect([sizeFor(20, 680, 630, 1), sizeFor(300, 680, 700, 1), sizeFor(null, 680, 630, 1), sizeFor(NaN, 1, 2, 1)]).toEqual([null, null, null, null])
})
