/** Essai d'une règle simple sur les cours simulés, comparée à un achat gardé toute la période. */
import { cents, falls, start } from './portfolio'
import { closes, opens } from './prices'
import type { Strategy } from './data'

const CAPITAL = 10_000 // euros : seulement pour que les frais fixes comptent

export interface Outcome {
  pct: number
  worstFall: number
  /** Part moyenne investie. */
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

/** L'ordre suit le signal de la veille et passe à l'ouverture. Les moyennes se comptent en séances. */
export function test({ rule, symbol, average, short, fee, years }: Strategy, days: string[]): Test {
  const [close, open, first] = [closes(symbol)!, opens(symbol), start(days, `${years}Y`)]
  if (rule !== 'monthly' && first < average) throw new Error('pas assez de séances avant la période')
  const mean = (i: number, n: number) => close.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n
  const above = (i: number) => (rule === 'averages_cross' ? mean(i, short) : close[i]) > mean(i, average)
  const opening = (i: number) => i === first || days[i].slice(0, 7) !== days[i - 1].slice(0, 7)
  const months = days.filter((_, i) => i >= first && opening(i)).length

  /** `spend` : ce que l'on met dans le titre ce jour-là, frais compris ; -1 pour tout vendre. */
  const run = (spend: (i: number, holding: boolean) => number): [Outcome, number[]] => {
    let [cash, shares, orders, invested] = [CAPITAL, 0, 0, 0]
    const values: number[] = []
    for (let i = first; i < days.length; i++) {
      const put = Math.min(spend(i, shares > 0), cash)
      if (put < 0) [cash, shares, orders] = [cash + shares * open[i] - fee, 0, orders + 1]
      else if (put > fee) [cash, shares, orders] = [cash - put, shares + (put - fee) / open[i], orders + 1]
      const value = cash + shares * close[i]
      invested += (shares * close[i]) / value
      values.push(value)
    }
    const line = values.map((v) => (v / CAPITAL) * 100)
    return [{ pct: line.at(-1)! - 100, worstFall: Math.min(...falls([CAPITAL, ...values])),
      investedPct: (invested / values.length) * 100, orders, fees: cents(orders * fee) }, line]
  }
  const [strategy, own] = run((i, holding) => {
    if (rule === 'monthly') return opening(i) ? CAPITAL / months : 0
    return above(i - 1) === holding ? 0 : holding ? -1 : CAPITAL * 1e6
  })
  const [holding, held] = run((i) => (i === first ? CAPITAL : 0))
  return { days: days.slice(first), strategy, holding, lines: { strategy: own, holding: held } }
}
