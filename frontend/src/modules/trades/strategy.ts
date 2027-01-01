import { t } from '../../i18n'
import type { Book } from '../portfolio/transaction'
import { href } from '../routes'

/** Une règle simple, essayée sur les cours passés. */
export const RULES = ['above_average', 'averages_cross', 'monthly'] as const
export const AVERAGES = [20, 50, 100, 200]
export const YEARS = [1, 3, 5] as const
/** Au-delà, les frais d'un achat mensuel dépasseraient son montant. */
export const MOST_FEE = 100

export type Security = Book['securities'][number]
export interface Strategy {
  id: string
  name?: string
  rule: (typeof RULES)[number]
  symbol: string
  average: number
  short: number
  fee: number
  years: (typeof YEARS)[number]
  tested: boolean
}
export interface Outcome {
  pct: number
  worstFall: number
  investedPct: number
  orders: number
  fees: number
}
export interface Test {
  days: string[]
  strategy: Outcome
  holding: Outcome
  lines: { strategy: number[]; holding: number[] }
}
export interface Tested extends Strategy {
  test: Test | null
}

export const strategyLink = (asset?: string) => href({ module: 'trades', view: 'strategies', asset })
export const strategyName = ({ name, rule, average }: Pick<Strategy, 'name' | 'rule' | 'average'>) => name || t(`strategy.name.${rule}`, { n: average })
/** La règle en mots : quand acheter, quand vendre, et sinon. */
export const inWords = ({ rule, average, short }: Pick<Strategy, 'rule' | 'average' | 'short'>): [string, string][] => (
  (['buy', 'sell', 'else'] as const).map((when) => [t(`strategy.when.${when}`), t(`strategy.${rule}.${when}`, { n: average, short })]))
export const sameRules = (a: Strategy, b: Strategy) =>
  (['rule', 'symbol', 'fee', 'years'] as const).every((k) => a[k] === b[k]) && (a.rule === 'monthly' || a.average === b.average)
  && (a.rule !== 'averages_cross' || a.short === b.short)
