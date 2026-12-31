import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { compact } from './format'
import { setLang } from './i18n'

beforeEach(() => setLang('en'))
afterEach(() => setLang('fr'))

describe('compact', () => {
  it.each([
    [999.996, '1.00K'],
    [999_999, '1.00M'],
    [999_999_999, '1.00B'],
    [-999_999_999, '-1.00B'],
    [999_999_000_000, '1.00T'],
  ])("passe à l'unité suivante quand l'arrondi l'atteint : %d → %s", (value, text) => {
    expect(compact(value)).toBe(text)
  })

  it.each([
    [0, '0.00'],
    [999.99, '999.99'],
    [1_000, '1.00K'],
    [999_994, '999.99K'],
    [1.5e12, '1.50T'],
    [1e15, '1,000.00T'],
    [null, '—'],
    [undefined, '—'],
    [NaN, '—'],
  ])('ne change pas les autres valeurs : %s → %s', (value, text) => {
    expect(compact(value)).toBe(text)
  })

  it("utilise l'unité de chaque langue", () => {
    setLang('fr')
    expect(compact(999_999_999)).toBe('1,00\u00a0Md')
    setLang('es')
    expect(compact(999_999_999)).toBe('1,00\u00a0mil\u00a0M')
  })
})
