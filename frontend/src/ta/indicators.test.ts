import { describe, expect, it } from 'vitest'
import { atr, bollinger, ema, heikinAshi, macd, rsi, sma, stochastic, vwap, type Bar, type Values } from './indicators'

// Ouverture, plus haut, plus bas, clôture. Valeurs attendues calculées à part, avec pandas.
const ROWS = [
  [100.0, 101.75, 99.22, 100.0], [100.0, 100.63, 98.69, 99.49], [99.49, 101.9, 99.28, 100.51],
  [100.51, 101.7, 98.79, 100.06], [100.06, 101.22, 99.31, 99.43], [99.43, 100.34, 97.45, 97.58],
  [97.58, 99.26, 96.74, 97.16], [97.16, 101.21, 96.84, 99.32], [99.32, 101.11, 98.64, 100.16],
  [100.16, 103.57, 100.05, 102.24], [102.24, 102.87, 102.24, 102.75], [102.75, 104.96, 102.45, 103.56],
  [103.56, 105.23, 103.36, 103.94], [103.94, 105.93, 99.75, 100.48], [100.48, 103.84, 100.43, 102.2],
  [102.2, 103.81, 100.45, 103.24], [103.24, 105.04, 102.01, 104.27], [104.27, 105.61, 100.44, 100.74],
  [100.74, 100.79, 96.73, 97.23], [97.23, 98.15, 94.81, 95.5], [95.5, 95.84, 93.88, 94.61],
  [94.61, 95.42, 94.36, 95.19], [95.19, 95.31, 93.4, 95.1], [95.1, 97.63, 93.11, 96.09],
  [96.09, 96.35, 93.93, 94.86], [94.86, 95.95, 93.89, 95.45], [95.45, 96.98, 95.28, 96.2],
  [96.2, 97.94, 94.73, 94.93], [94.93, 98.35, 94.24, 98.19], [98.19, 100.18, 97.66, 99.28],
  [99.28, 102.76, 97.62, 101.66], [101.66, 103.43, 100.08, 100.4], [100.4, 102.04, 98.87, 98.92],
  [98.92, 100.65, 96.34, 98.24], [98.24, 98.8, 96.97, 98.03], [98.03, 100.1, 97.74, 99.27],
  [99.27, 100.48, 98.18, 99.76], [99.76, 101.53, 98.82, 98.87], [98.87, 100.79, 95.92, 96.98],
  [96.98, 97.28, 94.01, 95.97], [95.97, 98.66, 94.24, 98.31], [98.31, 98.77, 95.33, 96.72],
  [96.72, 97.66, 96.2, 97.19], [97.19, 98.99, 96.46, 98.02], [98.02, 99.2, 94.77, 95.1],
  [95.1, 95.72, 93.56, 95.19], [95.19, 97.69, 94.12, 97.68], [97.68, 98.52, 92.18, 93.74],
  [93.74, 94.48, 92.48, 93.14], [93.14, 94.27, 92.49, 92.94], [92.94, 94.85, 89.8, 91.42],
  [91.42, 93.71, 89.45, 92.33], [92.33, 93.36, 90.5, 92.21], [92.21, 93.45, 87.9, 89.51],
  [89.51, 92.34, 87.87, 90.99], [90.99, 92.32, 89.51, 92.21], [92.21, 95.75, 91.76, 93.95],
  [93.95, 98.22, 92.91, 96.66], [96.66, 99.11, 95.95, 97.36], [97.36, 99.19, 97.3, 97.59],
]
const bars: Bar[] = ROWS.map(([open, high, low, close]) => ({ open, high, low, close, volume: 1000 }))
const close = bars.map((b) => b.close)
const last = (v: Values) => v.at(-1)
const flat: Bar[] = Array.from({ length: 60 }, () => ({ open: 10, high: 10, low: 10, close: 10, volume: 5 }))

describe('valeurs de référence', () => {
  it.each([
    ['moyenne simple', sma(close, 20), 94.613],
    ['moyenne exponentielle', ema(close, 20), 94.941364],
    ['Bollinger', bollinger(close, 20, 2).upper, 99.889825],
    ['RSI', rsi(close, 14), 56.553798],
    ['MACD', macd(close, 12, 26, 9).line, -0.575054],
    ['MACD, signal', macd(close, 12, 26, 9).signal, -1.264602],
    ['stochastique %K', stochastic(bars, 14, 3, 3).k, 82.62599],
    ['stochastique %D', stochastic(bars, 14, 3, 3).d, 70.34477],
    ['ATR', atr(bars, 14), 3.493245],
  ] as [string, Values, number][])('%s', (_, values, expected) => {
    expect(values).toHaveLength(bars.length)
    expect(last(values)).toBeCloseTo(expected, 5)
  })
})

describe('première valeur', () => {
  it.each([
    ['moyenne simple', sma(close, 20), 19],
    ['moyenne exponentielle', ema(close, 20), 19],
    ['RSI', rsi(close, 14), 14],
    ['MACD', macd(close, 12, 26, 9).line, 25],
    ['MACD, signal', macd(close, 12, 26, 9).signal, 33],
    ['stochastique %D', stochastic(bars, 14, 3, 3).d, 17],
    ['ATR', atr(bars, 14), 13],
  ] as [string, Values, number][])('%s', (_, values, first) => {
    expect(values.findIndex((v) => v !== null)).toBe(first)
  })
})

describe('historique trop court ou vide', () => {
  it.each([0, 1, 5])('%i bougies', (n) => {
    const short = bars.slice(0, n)
    const c = close.slice(0, n)
    const m = macd(c, 12, 26, 9)
    for (const v of [sma(c, 20), ema(c, 20), rsi(c, 14), m.line, m.signal, m.histogram, atr(short, 14),
      bollinger(c, 20, 2).lower, stochastic(short, 14, 3, 3).d]) expect(v).toEqual(Array(n).fill(null))
  })
})

describe('cours constant', () => {
  const c = flat.map((b) => b.close)
  it.each([
    ['moyenne simple', sma(c, 20), 10],
    ['moyenne exponentielle', ema(c, 20), 10],
    ['Bollinger', bollinger(c, 20, 2).upper, 10],
    ['RSI', rsi(c, 14), 50],
    ['MACD', macd(c, 12, 26, 9).histogram, 0],
    ['stochastique', stochastic(flat, 14, 3, 3).d, 50],
    ['ATR', atr(flat, 14), 0],
    ['VWAP', vwap(flat, flat.map((_, i) => i === 0)), 10],
  ] as [string, Values, number][])('%s', (_, values, expected) => expect(last(values)).toBeCloseTo(expected, 10))
})

describe('valeur manquante', () => {
  const holed: Values = close.map((v, i) => (i === 30 ? null : v))
  it('reste vide à cet endroit, puis le calcul reprend', () => {
    for (const v of [sma(holed, 5), ema(holed, 5), rsi(holed, 5)]) {
      expect(v[30]).toBeNull()
      expect(Number.isFinite(last(v))).toBe(true)
    }
    expect(sma(holed, 5)[34]).toBeNull()
    expect(sma(holed, 5)[35]).toBeCloseTo(sma(close, 5)[35]!, 10)
  })
  it('ne contamine ni l’ATR ni le VWAP', () => {
    const b = bars.map((x, i) => (i === 30 ? { ...x, high: NaN } : x))
    expect(Number.isFinite(last(atr(b, 5)))).toBe(true)
    expect(Number.isFinite(last(vwap(b, b.map(() => false))))).toBe(true)
  })
})

it('RSI : 100 quand le cours ne fait que monter, 0 quand il ne fait que baisser', () => {
  const up = Array.from({ length: 30 }, (_, i) => i + 1)
  expect(last(rsi(up, 14))).toBe(100)
  expect(last(rsi([...up].reverse(), 14))).toBe(0)
})

it('VWAP : pondéré par les volumes et remis à zéro à chaque séance', () => {
  const at = (p: number, volume: number): Bar => ({ open: p, high: p, low: p, close: p, volume })
  expect(vwap([at(10, 1), at(20, 3), at(30, 2), at(40, 0)], [true, false, true, false])).toEqual([10, 17.5, 30, 30])
  expect(vwap([at(10, 0)], [true])).toEqual([null])
})

it('Heikin-Ashi', () => {
  const [a, b] = heikinAshi([
    { open: 10, high: 14, low: 8, close: 12, volume: 1 },
    { open: 12, high: 13, low: 11, close: 12, volume: 1 },
  ])
  expect(a).toMatchObject({ open: 11, close: 11, high: 14, low: 8 })
  expect(b).toMatchObject({ open: 11, close: 12, high: 13, low: 11 })
})
