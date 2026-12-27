import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOOLS, distance, indexOf, loadDrawings, readDrawings, saveDrawings, timeOf, toSeconds, type Drawing } from './drawings'

const days = ['2026-03-05', '2026-03-06', '2026-03-09', '2026-03-10', '2026-03-11'].map(toSeconds) // jeudi à mercredi
const HOUR = 3600
const intraday = [0, 1, 2, 3].map((i) => toSeconds('2026-03-09') + 14 * HOUR + i * HOUR)

describe('dates et positions', () => {
  it('retrouve chaque bougie, et l’inverse', () => {
    for (const times of [days, intraday]) {
      times.forEach((t, i) => {
        expect(indexOf(times, t)).toBe(i)
        expect(timeOf(times, i)).toBe(t)
      })
      for (const i of [-3, 4, 9]) expect(indexOf(times, timeOf(times, i))).toBeCloseTo(i, 6)
    }
  })
  it('place un point intrajournalier sur la bougie de son jour', () => {
    expect(indexOf(days, toSeconds('2026-03-09') + 15 * HOUR)).toBe(2)
  })
  it('place une date sans séance entre ses voisines', () => {
    const i = indexOf(days, toSeconds('2026-03-07'))
    expect(i).toBeGreaterThan(1)
    expect(i).toBeLessThan(2)
  })
  it('résiste à un graphique vide ou d’une seule bougie', () => {
    expect(indexOf([], 5)).toBe(0)
    expect(indexOf([days[0]], days[0])).toBe(0)
    expect(Number.isFinite(timeOf([days[0]], 3))).toBe(true)
  })
})

it('distance à un segment', () => {
  expect(distance(5, 3, [0, 0, 10, 0])).toBe(3)
  expect(distance(13, 4, [0, 0, 10, 0])).toBe(5)
  expect(distance(3, 4, [0, 0, 0, 0])).toBe(5)
})

describe('enregistrement', () => {
  afterEach(() => vi.unstubAllGlobals())
  const line: Drawing = { id: 1, tool: 'trend', color: '#ffa028', points: [{ t: 1, price: 2 }, { t: 3, price: 4 }] }
  const storage = () => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) })
    return data
  }
  it('garde les dessins de chaque titre à part', () => {
    storage()
    saveDrawings('AAPL', [line])
    saveDrawings('MC.PA', [{ ...line, id: 1, tool: 'text', points: [line.points[0]], text: 'note' }])
    expect(loadDrawings('AAPL')).toEqual([line])
    expect(loadDrawings('MC.PA')[0].text).toBe('note')
    saveDrawings('AAPL', [])
    expect(loadDrawings('AAPL')).toEqual([])
    expect(loadDrawings('MC.PA')).toHaveLength(1)
    expect(loadDrawings('toString')).toEqual([])
  })
  it('résiste à un stockage corrompu ou indisponible', () => {
    storage().set('openterm.drawings', '{')
    expect(loadDrawings('AAPL')).toEqual([])
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error() }, setItem: () => { throw new Error() } })
    expect(() => saveDrawings('AAPL', [line])).not.toThrow()
  })
  it('écarte les dessins inutilisables', () => {
    expect(readDrawings('x')).toEqual([])
    expect(readDrawings([null, { tool: 'x', points: [] }, { ...line, points: [line.points[0]] },
      { ...line, points: [{ t: 1, price: null }, line.points[1]] }, line])).toEqual([line])
    expect(TOOLS.length).toBe(7)
  })
})
