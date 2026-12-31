/** Cours simulés de la démo, toujours les mêmes : aucun réseau, aucun hasard d'une visite à l'autre. */
import { rank, SESSIONS } from './calendar'
import { RATES, SECURITIES, type Security, type Ticker } from './data'

/** Suite de nombres entre 0 et 1, fixée par `text` (mulberry32). */
function random(text: string): () => number {
  let seed = 2_166_136_261
  for (const c of text) seed = Math.imul(seed ^ c.charCodeAt(0), 16_777_619)
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Tirage choisi pour que la volatilité, la pire baisse et le bêta soient proches de ceux de la maquette. */
const DRAW = 1226

function shocks(name: string): number[] {
  const next = random(`${name} ${DRAW}`)
  return Array.from({ length: SESSIONS }, () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()))
}
const MARKET = shocks('market')
const TECH = shocks('tech')

/** Une marche au hasard, redressée entre deux cours fixés pour passer exactement par chacun. */
function path(name: string, { last, previous, fixed, moves: [daily, market, tech] }: Security, digits: number): number[] {
  const own = shocks(name)
  const rest = Math.sqrt(1 - market ** 2 - tech ** 2)
  const walk: number[] = []
  for (let i = 0; i < SESSIONS; i++) {
    walk.push((walk[i - 1] ?? 0) + daily * (market * MARKET[i] + tech * TECH[i] + rest * own[i]))
  }
  const points = [...Object.entries(fixed).map(([day, value]) => [rank(day), value] as const),
    [SESSIONS - 2, previous] as const, [SESSIONS - 1, last] as const].sort((a, b) => a[0] - b[0])
  const gaps = points.map(([i, value]) => Math.log(value) - walk[i])
  const values: number[] = []
  let next = 0
  for (let i = 0; i < SESSIONS; i++) {
    while (points[next][0] < i) next++
    const [at, value] = points[next]
    if (at === i) {
      values.push(value)
      continue
    }
    const before = Math.max(next - 1, 0)
    const share = before === next ? 0 : (i - points[before][0]) / (at - points[before][0])
    values.push(Number(Math.exp(walk[i] + gaps[before] + (gaps[next] - gaps[before]) * share).toFixed(digits)))
  }
  return values
}

const cache = new Map<string, number[]>()
function cached(name: string, compute: () => number[]): number[] {
  if (!cache.has(name)) cache.set(name, compute())
  return cache.get(name)!
}

export const isSymbol = (text: string): text is Ticker => Object.hasOwn(SECURITIES, text)

/** Clôtures, de la plus ancienne à la plus récente ; null pour un titre sans cours. */
export function closes(symbol: string): number[] | null {
  if (!isSymbol(symbol)) return null
  const security: Security = SECURITIES[symbol]
  return cached(symbol, () => path(symbol, security, security.last < 10 ? 4 : 2))
}

/** Ouvertures : quelque part entre la clôture de la veille et celle du jour. */
export function opens(symbol: Ticker): number[] {
  return cached(`open ${symbol}`, () => {
    const all = closes(symbol)!
    const next = random(`open ${symbol}`)
    return all.map((close, i) => Number(((all[i - 1] ?? close) + (close - (all[i - 1] ?? close)) * 0.6 * next()).toFixed(2)))
  })
}

/** Euros pour une unité de `currency`, à chaque séance. */
export function rates(currency: string): number[] {
  if (currency === 'EUR') return cached('EUR', () => Array(SESSIONS).fill(1))
  if (currency !== 'USD' && currency !== 'GBP') throw new Error(`monnaie inconnue : ${currency}`)
  return cached(currency, () => path(currency, RATES[currency], 4))
}
