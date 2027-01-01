import { expect, it } from 'vitest'
import { isInOrder, nextStart, toCheck, withEnds, type Point, type Stay } from './residence'

const MOVED: Stay[] = [{ country: 'FR', from: '2026-01-01' }, { country: 'US', from: '2026-07-01' }]
const POINTS: Point[] = [
  { id: 'foreign_accounts', countries: ['FR', 'US'], accounts: ['pea', 'isa'], symbols: [] },
  { id: 'foreign_fund', countries: ['US'], accounts: [], symbols: ['VUSA'] },
]
const ACCOUNTS = [{ id: 'pea', name: 'PEA', country: 'FR' }, { id: 'isa', name: 'ISA', country: 'GB' }]

it('un séjour finit la veille du suivant, et le dernier avec l’année', () => {
  expect(withEnds(MOVED, 2026).map(({ to, days }) => [to, days])).toEqual([['2026-06-30', 181], ['2026-12-31', 184]])
})

it('les séjours se suivent dans l’année', () => {
  expect([0, 1].map((i) => isInOrder(MOVED, 2026, i))).toEqual([true, true])
  for (const from of ['', '2026-01-01', '2025-12-31', '2027-01-01']) {
    expect(isInOrder([MOVED[0], { country: 'US', from }], 2026, 1)).toBe(false)
  }
  expect(nextStart(MOVED, 2026)).toBe('2026-10-01')
  expect(nextStart([MOVED[0], { country: 'US', from: '2026-12-31' }], 2026)).toBeNull()
})

it('les pays où l’on a vécu, et la citoyenneté américaine, choisissent les points', () => {
  const shown = (stays: Stay[], us: 'yes' | 'no' | 'unknown') =>
    toCheck(POINTS, ACCOUNTS, stays, us).map((p) => [p.id, p.countries.join(), p.accounts.join()])
  const france = MOVED.slice(0, 1)
  expect(shown(MOVED, 'no')).toEqual([['foreign_accounts', 'FR,US', 'pea,isa'], ['foreign_fund', 'US', '']])
  expect(shown(france, 'no')).toEqual([['foreign_accounts', 'FR', 'isa']])
  expect(shown(france, 'unknown')).toEqual(shown(MOVED, 'no'))
  expect(shown([{ country: 'GB', from: '2026-01-01' }], 'no')).toEqual([])
})
