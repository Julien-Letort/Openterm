/** Essai d'une règle simple sur les cours simulés : acheter au-dessus de la moyenne, vendre en dessous. */
import { cents, falls, start } from './portfolio'
import { closes, opens } from './prices'
import type { Ticker } from './data'

const CAPITAL = 10_000 // euros : seulement pour que les frais fixes comptent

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
  /** Base 100 au début. */
  lines: { strategy: number[]; holding: number[] }
}

/** L'ordre suit le signal de la veille et passe à l'ouverture. `average` : nombre de séances de la moyenne. */
export function aboveAverage(symbol: Ticker, days: string[], average: number, fee: number, years: 1 | 3 | 5): Test {
  const [close, open, first] = [closes(symbol)!, opens(symbol), start(days, `${years}Y`)]
  if (first < average) throw new Error('pas assez de séances avant la période')
  const above = (i: number) => close[i] > close.slice(i - average + 1, i + 1).reduce((a, b) => a + b, 0) / average

  const run = (wanted: (i: number) => boolean): [Outcome, number[]] => {
    let [cash, shares, orders, invested] = [CAPITAL, 0, 0, 0]
    const values: number[] = []
    for (let i = first; i < days.length; i++) {
      if (wanted(i) !== shares > 0) {
        if (shares) [cash, shares] = [shares * open[i] - fee, 0]
        else [cash, shares] = [0, (cash - fee) / open[i]]
        orders++
      }
      if (shares) invested++
      values.push(cash + shares * close[i])
    }
    const line = values.map((v) => (v / CAPITAL) * 100)
    return [{ pct: line.at(-1)! - 100, worstFall: Math.min(...falls([CAPITAL, ...values])),
      investedPct: (invested / values.length) * 100, orders, fees: cents(orders * fee) }, line]
  }
  const [strategy, own] = run((i) => above(i - 1))
  const [holding, held] = run(() => true)
  return { days: days.slice(first), strategy, holding, lines: { strategy: own, holding: held } }
}
