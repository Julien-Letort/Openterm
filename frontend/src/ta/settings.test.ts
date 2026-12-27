import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, MAX_STUDIES, addStudy, readSettings, warmupFor, type Study } from './settings'

it('ajoute un indicateur avec ses réglages par défaut et une couleur libre', () => {
  const studies = addStudy(DEFAULT_SETTINGS.studies, 'macd')
  expect(studies[1]).toMatchObject({ id: 2, kind: 'macd', params: [12, 26, 9] })
  expect(studies[1].color).not.toBe(studies[0].color)
})

it('réaffiche un indicateur déjà présent au lieu de le doubler', () => {
  const hidden: Study[] = [{ ...DEFAULT_SETTINGS.studies[0], hidden: true }]
  expect(addStudy(hidden, 'sma', [20])).toEqual([{ ...hidden[0], hidden: false }])
  expect(addStudy(hidden, 'sma', [50])).toHaveLength(2)
})

it('limite les réglages et le nombre d’indicateurs', () => {
  expect(addStudy([], 'sma', [99999])[0].params).toEqual([400])
  expect(addStudy([], 'sma', [0])[0].params).toEqual([1])
  let studies: Study[] = []
  for (let n = 1; n < 40; n++) studies = addStudy(studies, 'sma', [n])
  expect(studies).toHaveLength(MAX_STUDIES)
})

it('charge assez de bougies avant la période affichée', () => {
  expect(warmupFor([])).toBe(250)
  expect(warmupFor(addStudy([], 'sma', [200]))).toBe(250)
  expect(warmupFor(addStudy([], 'sma', [400]))).toBe(500)
  expect(warmupFor(addStudy([], 'ema', [200]))).toBe(1000)
})

it('relit ses propres réglages', () => {
  const settings = { type: 'heikin', scale: 'log', studies: addStudy(DEFAULT_SETTINGS.studies, 'bollinger', [30, 2.5]) } as const
  expect(readSettings(JSON.parse(JSON.stringify(settings)))).toMatchObject(settings)
  expect(readSettings({ ...settings, studies: [] }).studies).toEqual([])
})

it.each([null, 'x', {}, { type: 'x', scale: 3, studies: 'x' }])('réglages illisibles : %j', (raw) => {
  expect(readSettings(raw)).toEqual(DEFAULT_SETTINGS)
})

it('écarte les indicateurs inconnus et corrige les réglages invalides', () => {
  const { studies } = readSettings({
    studies: [null, { kind: 'toString', params: [] }, { kind: 'rsi', params: ['x'], color: 'red' }],
  })
  expect(studies).toHaveLength(1)
  expect(studies[0]).toMatchObject({ kind: 'rsi', params: [14] })
  expect(studies[0].color).toMatch(/^#/)
})
