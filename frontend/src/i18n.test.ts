import { afterEach, describe, expect, it } from 'vitest'
import { setDateFormat } from './dates'
import { httpError, errorText } from './errors'
import { compact, dateTime, day, pct, percent, price, signed } from './format'
import { CATALOGS, pickLang, plural, securityName, setLang, t, tenor, type Lang } from './i18n'
import { PRESETS, resolveName, type LayoutState, type PresetName } from './layout'

const LANGS = Object.keys(CATALOGS) as Lang[]
const holes = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort()
/** Intl utilise des espaces insécables : on les ramène à des espaces ordinaires. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

afterEach(() => {
  setLang('fr')
  setDateFormat('auto')
})

describe.each(LANGS)('fichier de langue « %s »', (lang) => {
  it('a les mêmes clés que le français', () => {
    expect(Object.keys(CATALOGS[lang]).sort()).toEqual(Object.keys(CATALOGS.fr).sort())
  })
  it("n'a aucun texte vide", () => {
    expect(Object.entries(CATALOGS[lang]).filter(([, text]) => !text.trim())).toEqual([])
  })
  it('garde les paramètres de chaque texte', () => {
    for (const [key, text] of Object.entries(CATALOGS.fr)) {
      expect([key, holes(CATALOGS[lang][key as keyof typeof CATALOGS.fr])]).toEqual([key, holes(text)])
    }
  })
  it('désigne chaque modèle de disposition par son nom affiché', () => {
    setLang(lang)
    const state: LayoutState = { name: 'STANDARD', items: [], saved: {}, locked: false }
    for (const name of Object.keys(PRESETS) as PresetName[]) expect(resolveName(state, t(`preset.${name}`))).toBe(name)
  })
})

it('garde la disposition enregistrée qui porte le nom d’un modèle', () => {
  const state: LayoutState = { name: 'CHART', items: [], saved: { CHART: [] }, locked: false }
  expect(resolveName(state, 'CHART')).toBe('CHART')
})

it.each([
  ['en', ['fr-FR'], 'en'],
  [null, ['fr-CA', 'en'], 'fr'],
  [null, ['de-DE', 'fr'], 'fr'],
  [null, ['es-MX', 'en'], 'es'],
  [null, ['de-DE'], 'en'],
  ['xx', ['fr'], 'fr'],
  [null, [], 'en'],
])('langue enregistrée %s, navigateur %j : %s', (saved, browser, expected) => {
  expect(pickLang(saved, browser)).toBe(expected)
})

it.each([
  ['fr', { price: '6 050,12', pct: '+1,23 %', percent: '0,01 %', compact: '1,23 Md', day: '24 déc. 2026', tenor: '2A - 10A', gold: 'Or' }],
  ['en', { price: '6,050.12', pct: '+1.23%', percent: '0.01%', compact: '1.23B', day: 'Dec 24, 2026', tenor: '2Y - 10Y', gold: 'Gold' }],
  ['es', { price: '6.050,12', pct: '+1,23 %', percent: '0,01 %', compact: '1,23 mil M', day: '24 dic 2026', tenor: '2A - 10A', gold: 'Oro' }],
] as const)('nombres, dates et noms (%s)', (lang, expected) => {
  setLang(lang)
  expect(plain(price(6050.123))).toBe(expected.price)
  expect(plain(pct(1.234))).toBe(expected.pct)
  expect(plain(percent(0.01))).toBe(expected.percent)
  expect(plain(compact(1.23e9))).toBe(expected.compact)
  expect(day('2026-12-24')).toBe(expected.day)
  expect(tenor('2Y - 10Y')).toBe(expected.tenor)
  expect(securityName('GC=F', 'GC=F')).toBe(expected.gold)
  expect(securityName('AAPL', 'Apple Inc')).toBe('Apple Inc')
  // Une valeur qui s'arrondit à zéro n'a pas de signe.
  expect(signed(-0.001)).not.toMatch(/[+-]/)
})

it.each([
  ['dmy', '05/12/2026', '05/12/26', '05/12/2026 09:07'],
  ['mdy', '12/05/2026', '12/05/26', '12/05/2026 09:07'],
  ['ymd', '2026-12-05', '2026-12-05', '2026-12-05 09:07'],
] as const)('format de date « %s », dans toutes les langues', (format, full, short, withTime) => {
  setDateFormat(format)
  for (const lang of LANGS) {
    setLang(lang)
    expect(day('2026-12-05')).toBe(full)
    expect(day('2026-12-05', '2-digit')).toBe(short)
    expect(dateTime(new Date(2026, 11, 5, 9, 7).getTime() / 1000)).toBe(withTime)
  }
})

it('accorde le nombre de titres', () => {
  expect([0, 1, 2].map((n) => plural('watch.count', n).split(' ·')[0])).toEqual(['0 titre', '1 titre', '2 titres'])
  setLang('en')
  expect([0, 1, 2].map((n) => plural('watch.count', n).split(' ·')[0])).toEqual(['0 securities', '1 security', '2 securities'])
  setLang('es')
  expect([0, 1, 2].map((n) => plural('watch.count', n).split(' ·')[0])).toEqual(['0 valores', '1 valor', '2 valores'])
})

describe('erreurs du serveur', () => {
  const live = (reason: unknown) => httpError(502, { detail: { code: 'live_unavailable', params: {}, reason } })
  it('traduit la cause connue et garde le message brut d’une bibliothèque', () => {
    setLang('en')
    expect(errorText(live({ code: 'no_data', params: { symbol: 'AAPL' } }))).toBe('live source unavailable: no data for AAPL')
    expect(errorText(live('Too Many Requests'))).toBe('live source unavailable: Too Many Requests')
  })
  it('résiste à une réponse inattendue', () => {
    expect(errorText(httpError(422, { detail: [{ msg: 'x' }] }))).toBe('réponse inattendue du serveur (422)')
    expect(errorText(httpError(404, null))).toBe('réponse inattendue du serveur (404)')
  })
})
