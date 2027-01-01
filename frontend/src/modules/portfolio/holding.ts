import { gains, type Gain } from './gains'
import type { Entered, Portfolio, Position } from './types'

export interface Held {
  symbol: string
  name: string
  currency: string
  quantity: number
  averageCost: number
  /** null, comme ce qui en dépend, sans cours. */
  price: number | null
  dayPct: number | null
  value: number | null
  weight: number | null
  /** Place par la valeur, l'argent mis à part, et nombre de titres qui ont un cours. */
  rank: number | null
  count: number
  gain: Gain | null
  entered?: Entered
}

/** Un titre, tous comptes affichés réunis ; null s'ils ne le contiennent pas. */
export function holding(portfolio: Portfolio, asset: string): Held | null {
  const securities = new Map<string, Position[]>()
  for (const p of portfolio.positions) {
    if (p.type !== 'cash') securities.set(p.asset, [...(securities.get(p.asset) ?? []), p])
  }
  const lots = securities.get(asset)
  if (!lots) return null
  const sum = (of: Position[], pick: (p: Position) => number) => of.reduce((total, p) => total + pick(p), 0)
  const quantity = sum(lots, (p) => p.quantity)
  const values = [...securities.values()].filter((of) => of[0].value !== null).map((of) => sum(of, (p) => p.value!))
  const [{ symbol, name, currency, price, dayPct, entered }] = lots
  const known = lots[0].value !== null
  const value = known ? sum(lots, (p) => p.value!) : null
  return {
    symbol, name, currency, price, dayPct, quantity, value, entered,
    averageCost: sum(lots, (p) => p.averageCost * p.quantity) / quantity,
    weight: known ? sum(lots, (p) => p.weight!) : null,
    rank: value === null ? null : values.filter((v) => v > value).length + 1, count: values.length,
    gain: known ? (gains(portfolio).find((g) => g.asset === asset) ?? null) : null,
  }
}
