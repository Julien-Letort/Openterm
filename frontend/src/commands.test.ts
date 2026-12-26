import { describe, expect, it } from 'vitest'
import { parse } from './commands'

describe('ADD et DEL', () => {
  it('accepte les virgules, avec ou sans espaces', () => {
    expect(parse('add aapl,msft, nvda')).toEqual({ kind: 'add', symbols: ['AAPL', 'MSFT', 'NVDA'] })
    expect(parse('DEL AAPL,MSFT')).toEqual({ kind: 'del', symbols: ['AAPL', 'MSFT'] })
  })
  it('ignore les doublons', () => {
    expect(parse('ADD NVDA NVDA')).toEqual({ kind: 'add', symbols: ['NVDA'] })
  })
  it('refuse un symbole invalide', () => {
    expect(parse('ADD AAPL <B>')).toEqual({ kind: 'error', message: { key: 'command.invalid_symbol', params: { symbol: '<B>' } } })
  })
  it('demande au moins un symbole', () => {
    expect(parse('ADD').kind).toBe('error')
    expect(parse('ADD ,').kind).toBe('error')
  })
  it('accepte les symboles de Yahoo', () => {
    const symbols = ['^GSPC', 'EURUSD=X', 'BRK-B', 'MC.PA', '7203.T', 'BTC-USD']
    expect(parse(`ADD ${symbols.join(' ')}`)).toEqual({ kind: 'add', symbols })
  })
})

describe('autres commandes', () => {
  it.each([
    ['AAPL', { kind: 'load', symbol: 'AAPL' }],
    ['aapl us equity go', { kind: 'load', symbol: 'AAPL' }],
    ['AAPL 6M', { kind: 'load', symbol: 'AAPL', period: '6M', panel: 'GP' }],
    ['MC.PA DES', { kind: 'load', symbol: 'MC.PA', panel: 'DES' }],
    ['AAPL MSFT COMP 5Y', { kind: 'compare', symbols: ['AAPL', 'MSFT'], period: '5Y' }],
    ['YCRV EU', { kind: 'view', view: { kind: 'curve', region: 'EU' } }],
    ['ECO FR', { kind: 'view', view: { kind: 'macro', region: 'FR' } }],
    ['MOST BAISSES', { kind: 'view', view: { kind: 'movers', mover: 'LOSERS' } }],
    ['AAPL OMON', { kind: 'symbolView', view: 'options', symbol: 'AAPL' }],
    ['IVOL', { kind: 'symbolView', view: 'ivol', symbol: undefined }],
    ['LYT SAVE MA VUE', { kind: 'layout', action: 'save', name: 'MA VUE' }],
  ])('%s', (input, expected) => {
    expect(parse(input)).toEqual(expected)
  })
  it.each([
    ['AIDE', 'HELP', 'AYUDA'],
    ['MOST HAUSSES', 'MOST GAINERS', 'MOST SUBIDAS'],
    ['MOST BAISSES', 'MOST LOSERS', 'MOST BAJADAS'],
    ['ACTIONS', 'EQUITIES', 'ACCIONES'],
    ['DEVISES', 'CURRENCIES', 'DIVISAS'],
    ['MATIÈRES', 'COMMODITIES', 'MATERIAS PRIMAS'],
    ['TAUX EU', 'RATES EU', 'TIPOS EU'],
    ['VOLATILITÉ', 'VOLATILITY', 'VOLATILIDAD'],
  ])('« %s », « %s » et « %s » font la même chose', (french, english, spanish) => {
    expect(parse(english)).toEqual(parse(french))
    expect(parse(spanish)).toEqual(parse(french))
    expect(['help', 'view']).toContain(parse(french).kind)
  })
  it.each(['AAPL COMP', 'A B C D E F G', 'AAPL MSFT OMON', 'LYT SAVE'])('refuse « %s »', (input) => {
    expect(parse(input).kind).toBe('error')
  })
})
