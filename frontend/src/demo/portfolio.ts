/**
 * Calculs de la démo : positions, gains, performance et risque, tirés des opérations et des cours. Aucun chiffre n'est
 * recopié d'un écran à l'autre, et les écrans pourront tout recalculer dans le navigateur quand un visiteur ajoute une
 * opération.
 *
 * Ce ne sont que des exemples : ils sont calculés avec des nombres à virgule, ce que le vrai journal s'interdit.
 */
import { upTo, yearsBefore } from './calendar'
import { COUNTRIES } from './data'
import { currencyOf, type EnteredPrice, type Ledger, type Movement } from './ledger'
import { closes, rates } from './prices'

export const cents = (value: number) => Math.round((value + Math.sign(value) * 1e-9) * 100) / 100
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const total = (values: number[]) => cents(sum(values))

export type Period = '1M' | '6M' | 'YTD' | '1Y' | '3Y' | '5Y' | 'ALL'

export interface Position {
  account: string
  asset: string
  symbol: string
  name: string
  type: string
  /** Monnaie du cours. */
  currency: string
  country: string | null
  quantity: number
  /** Prix moyen pondéré dans la monnaie du cours, sans les frais. */
  averageCost: number
  /** Tout ce qui suit est null pour un titre sans cours, et en euros sauf `price`. */
  price: number | null
  dayPct: number | null
  value: number | null
  dayChange: number | null
  weight: number | null
  unrealised: number | null
  /** Part du gain due au cours, au taux de l'achat, et part due au taux de change. */
  priceEffect: number | null
  currencyEffect: number | null
  /** Le cours vient du visiteur. */
  entered?: EnteredPrice
}
export interface Result {
  asset: string
  realised: number
  dividends: number
}
export interface Flow {
  day: string
  amount: number
}
export interface Portfolio {
  positions: Position[]
  results: Result[]
  value: number
  dayChange: number
  dayPct: number
  /** Titres sans cours, absents du total. */
  leftOut: string[]
  unrealised: number
  priceEffect: number
  currencyEffect: number
  realised: number
  dividends: number
  interest: number
  fees: number
  /** Somme des cinq lignes précédentes, avant l'impôt retenu, indiqué à part. */
  gain: number
  taxWithheld: number
  /** Versé moins retiré. Un virement entre deux comptes compte si un seul est affiché. */
  paidIn: number
}

const money = (movements: Movement[], role: string) => movements.filter((m) => m.role === role && currencyOf(m.asset))
const TRADES = ['buy', 'sell']
const EXTERNAL = ['deposit', 'withdrawal', 'transfer']

/**
 * Cours d'un titre à chaque séance. Un prix saisi vaut depuis sa date, et se divise avec le titre ; avant, il n'y en a pas.
 * null si le titre n'a aucun cours.
 */
export function pricesOf(ledger: Ledger, days: string[], asset: string): (number | null)[] | null {
  const quoted = closes(ledger.instruments.find((i) => i.id === asset)!.symbol)
  const entered = ledger.prices?.[asset]
  if (quoted || !entered) return quoted
  const splits = ledger.events.filter((e) => e.split && e.movements[0].asset === asset && e.when.slice(0, 10) > entered.day)
  return days.map((day) => day < entered.day ? null
    : splits.reduce((price, e) => (e.when.slice(0, 10) <= day ? price * e.split!.old / e.split!.new : price), entered.price))
}

/** `accounts` : comptes affichés, tous par défaut. */
export function portfolio(ledger: Ledger, days: string[], accounts?: string[]): Portfolio {
  const shown = (m: Movement) => !accounts || accounts.includes(m.account)
  const held = new Map<string, { quantity: number; cost: number; costEur: number }>()
  const cash = new Map<string, { day: string; quantity: number }>()
  const results = new Map<string, Result>()
  let [interest, fees, taxWithheld, paidIn, currencyRealised] = [0, 0, 0, 0, 0]

  const at = (key: string) => held.get(key) ?? held.set(key, { quantity: 0, cost: 0, costEur: 0 }).get(key)!
  const of = (asset: string) =>
    results.get(asset) ?? results.set(asset, { asset, realised: 0, dividends: 0 }).get(asset)!
  /** Les devises d'une même journée se compensent : acheter des dollars pour payer un titre n'est pas un placement. */
  const settle = (key: string) => {
    const open = cash.get(key)
    cash.delete(key)
    if (!open || Math.abs(open.quantity) < 1e-9) return
    const lot = at(key)
    const rate = rates(key.slice(-3))[upTo(days, open.day)]
    if (open.quantity > 0) {
      lot.cost += open.quantity
      lot.costEur += cents(open.quantity * rate)
    } else {
      const part = -open.quantity / lot.quantity
      currencyRealised += -open.quantity * rate - lot.costEur * part
      lot.cost *= 1 - part
      lot.costEur *= 1 - part
    }
    lot.quantity += open.quantity
  }

  for (const event of ledger.events) {
    const movements = event.movements.filter(shown)
    if (!movements.length) continue
    const day = event.when.slice(0, 10)
    // Un jour sans séance a les cours de la précédente.
    const index = upTo(days, day)
    const rateOf = (m: Movement) => (event.rate && currencyOf(m.asset) !== 'EUR' ? event.rate : rates(currencyOf(m.asset)!)[index])
    const euros = (m: Movement) => cents(Number(m.quantity) * rateOf(m))
    for (const m of movements.filter((m) => currencyOf(m.asset))) {
      const key = `${m.account} ${m.asset}`
      if (cash.get(key)?.day !== day) settle(key)
      cash.set(key, { day, quantity: (cash.get(key)?.quantity ?? 0) + Number(m.quantity) })
    }
    fees += sum(money(movements, 'fee').map(euros))
    taxWithheld += sum(money(movements, 'tax').map(euros))
    // L'argent reçu entre en caisse au taux du jour : l'écart avec un taux saisi est un effet de change.
    if (event.rate) {
      currencyRealised += sum(movements.filter((m) => currencyOf(m.asset))
        .map((m) => cents(Number(m.quantity) * rates(currencyOf(m.asset)!)[index]) - euros(m)))
    }
    const main = money(movements, 'main')
    const received = sum(main.map(euros))
    if (EXTERNAL.includes(event.kind)) paidIn += received
    if (event.kind === 'interest') interest += received
    // Écart entre le taux obtenu et celui du jour.
    if (event.kind === 'exchange') currencyRealised += received
    if (event.kind === 'dividend') of(event.about!).dividends += received
    if (event.kind === 'split') {
      // Ni gain ni perte : le même prix payé, pour un autre nombre de titres.
      for (const m of movements) at(`${m.account} ${m.asset}`).quantity += Number(m.quantity)
    }
    if (event.kind === 'swap') {
      // Une vente puis un achat, à la valeur du jour.
      const [given, got] = [...movements].sort((a, b) => Number(a.quantity) - Number(b.quantity))
      const worth = event.value!
      const [from, to] = [at(`${given.account} ${given.asset}`), at(`${got.account} ${got.asset}`)]
      const part = -Number(given.quantity) / from.quantity
      of(given.asset).realised += worth - from.costEur * part
      from.cost *= 1 - part
      from.costEur *= 1 - part
      from.quantity += Number(given.quantity)
      to.cost += worth / rates(ledger.instruments.find((i) => i.id === got.asset)!.currency)[index]
      to.costEur += worth
      to.quantity += Number(got.quantity)
    }
    if (!TRADES.includes(event.kind)) continue
    const security = movements.find((m) => m.role === 'main' && !currencyOf(m.asset))!
    const lot = at(`${security.account} ${security.asset}`)
    const quantity = Number(security.quantity)
    if (quantity > 0) {
      lot.cost -= Number(main[0].quantity)
      lot.costEur -= received
    } else {
      const part = -quantity / lot.quantity
      of(security.asset).realised += received - lot.costEur * part
      lot.cost *= 1 - part
      lot.costEur *= 1 - part
    }
    lot.quantity += quantity
  }
  for (const key of [...cash.keys()]) settle(key)

  const positions = [...held].filter(([, lot]) => Math.abs(lot.quantity) > 1e-9).map(([key, lot]): Position => {
    const [account, asset] = key.split(' ')
    const currency = currencyOf(asset)
    const instrument = ledger.instruments.find((i) => i.id === asset)
    const quoted = currency ?? instrument!.currency
    const prices = currency ? days.map(() => 1) : pricesOf(ledger, days, asset)
    const price = prices?.at(-1) ?? null
    const position = {
      account, asset, symbol: currency ?? instrument!.symbol, name: currency ?? instrument!.name,
      type: currency ? 'cash' : instrument!.type, currency: quoted,
      country: currency ? null : (COUNTRIES[instrument!.symbol] ?? null),
      quantity: lot.quantity, averageCost: lot.cost / lot.quantity,
    }
    if (price === null) {
      return { ...position, price: null, dayPct: null, value: null, dayChange: null, weight: null, unrealised: null,
        priceEffect: null, currencyEffect: null }
    }
    const rate = rates(quoted)
    const entered = currency || closes(instrument!.symbol) ? undefined : ledger.prices![asset]
    // Un prix saisi ne bouge pas d'un jour à l'autre.
    const before = entered ? price : prices!.at(-2)!
    const value = cents(lot.quantity * price * rate.at(-1)!)
    const unrealised = cents(value - lot.costEur)
    const priceEffect = cents((lot.quantity * price - lot.cost) * (lot.costEur / lot.cost))
    return { ...position, price, dayPct: currency || entered ? null : (price / before - 1) * 100, value,
      dayChange: cents(value - cents(lot.quantity * before * rate.at(-2)!)), weight: null, unrealised, priceEffect,
      currencyEffect: cents(unrealised - priceEffect), ...(entered ? { entered } : {}) }
  })
  const value = total(positions.map((p) => p.value ?? 0))
  for (const p of positions) if (p.value !== null) p.weight = value ? (p.value / value) * 100 : 0
  // Les titres par valeur, puis ceux sans cours, puis l'argent.
  const place = (p: Position) => (p.type === 'cash' ? 2 : p.value === null ? 1 : 0)
  positions.sort((a, b) => place(a) - place(b) || (b.value ?? 0) - (a.value ?? 0))

  const add = (pick: (p: Position) => number | null) => total(positions.map((p) => pick(p) ?? 0))
  const rows = [...results.values()].map((r) => ({ ...r, realised: cents(r.realised), dividends: cents(r.dividends) }))
  const figures = {
    unrealised: add((p) => p.unrealised), realised: cents(total(rows.map((r) => r.realised)) + currencyRealised),
    dividends: total(rows.map((r) => r.dividends)), interest: cents(interest), fees: cents(fees),
  }
  const dayChange = add((p) => p.dayChange)
  return {
    positions, results: rows, value, dayChange, dayPct: value - dayChange ? (dayChange / (value - dayChange)) * 100 : 0,
    leftOut: positions.filter((p) => p.value === null).map((p) => p.symbol),
    ...figures, priceEffect: add((p) => p.priceEffect), currencyEffect: add((p) => p.currencyEffect),
    gain: total(Object.values(figures)), taxWithheld: cents(taxWithheld), paidIn: cents(paidIn),
  }
}

export type Slice = { code: string; value: number; weight: number }

/** Parts du total, de la plus grande à la plus petite. Un titre sans cours n'y est pas. */
export function breakdown({ positions, value }: Portfolio): Record<'type' | 'currency' | 'country' | 'account', Slice[]> {
  const by = (code: (p: Position) => string) => {
    const slices = new Map<string, number>()
    for (const p of positions) if (p.value !== null) slices.set(code(p), (slices.get(code(p)) ?? 0) + p.value)
    return [...slices].map(([key, amount]) => ({ code: key, value: cents(amount), weight: (amount / value) * 100 }))
      .sort((a, b) => b.value - a.value)
  }
  return {
    type: by((p) => p.type), currency: by((p) => p.currency), account: by((p) => p.account),
    country: by((p) => p.country ?? (p.type === 'crypto' ? 'none' : p.type === 'etf' ? 'fund' : p.type)),
  }
}

/** Rang de la séance d'où part une période. */
export function start(days: string[], period: Period): number {
  const today = days.at(-1)!
  if (period === 'ALL') return 0
  if (period === 'YTD') return upTo(days, `${Number(today.slice(0, 4)) - 1}-12-31`)
  if (period.endsWith('Y')) return upTo(days, yearsBefore(today, Number(period[0])))
  const month = new Date(`${today.slice(0, 7)}-01`)
  month.setUTCMonth(month.getUTCMonth() - Number(period[0]))
  // Le 31 devient le dernier jour d'un mois plus court : « 2026-06-31 » se compare bien au texte des autres dates.
  return upTo(days, month.toISOString().slice(0, 8) + today.slice(8))
}

export interface Performance {
  days: string[]
  value: number[]
  paidIn: number[]
  /** Base 100 au début de la période. */
  portfolio: number[]
  index: number[]
  timeWeighted: number
  moneyWeighted: number
  indexPct: number
}

/**
 * Valeur et performance au fil du temps, à côté d'un indice. Un titre sans cours compte comme de l'argent sorti.
 * `currency` : monnaie de la valeur et des versements, au taux de chaque jour. Les pourcentages restent calculés en euros.
 */
export function performance(ledger: Ledger, days: string[], period: Period, index: string, accounts?: string[],
  currency = 'EUR'): Performance {
  const quantities = new Map<string, number>()
  const [value, paidIn, flows]: number[][] = [[], [], []]
  const events = new Map<string, Ledger['events']>()
  for (const event of ledger.events) {
    const day = days[upTo(days, event.when.slice(0, 10))]
    events.set(day, [...(events.get(day) ?? []), event])
  }
  const shown = rates(currency)
  const instruments = new Map(ledger.instruments.map((i) => [i.id, i]))
  const prices = new Map(ledger.instruments.map((i) => [i.id, pricesOf(ledger, days, i.id)]))
  const worth = (asset: string, quantity: number, i: number) => {
    const currency = currencyOf(asset) ?? instruments.get(asset)!.currency
    const price = currencyOf(asset) ? 1 : (prices.get(asset)?.[i] ?? 0)
    return quantity * price * rates(currency)[i]
  }
  days.forEach((day, i) => {
    let [flow, paid] = [0, paidIn.at(-1) ?? 0]
    // Un titre qui reçoit son premier prix entre dans le total : ce n'est pas un gain.
    for (const [asset, quantity] of quantities) {
      const all = prices.get(asset)
      if (i && all && all[i] !== null && all[i - 1] === null) flow += worth(asset, quantity, i)
    }
    for (const event of events.get(day) ?? []) {
      const movements = event.movements.filter((m) => !accounts || accounts.includes(m.account))
      for (const m of movements) quantities.set(m.asset, (quantities.get(m.asset) ?? 0) + Number(m.quantity))
      const main = sum(money(movements, 'main').map((m) => cents(worth(m.asset, Number(m.quantity), i))))
      if (EXTERNAL.includes(event.kind)) {
        flow += main
        paid += main / shown[i]
      } else if (movements.some((m) => !currencyOf(m.asset) && (prices.get(m.asset)?.[i] ?? null) === null)) flow += main
    }
    value.push(cents(sum([...quantities].map(([asset, quantity]) => worth(asset, quantity, i)))))
    paidIn.push(cents(paid))
    flows.push(flow)
  })
  const first = Math.max(start(days, period), value.findIndex((v) => v > 0), 0)
  const line = [100]
  // Un compte vidé n'a plus de performance : la courbe reste où elle est.
  for (let i = first + 1; i < days.length; i++) line.push(line.at(-1)! * (value[i - 1] > 0 ? (value[i] - flows[i]) / value[i - 1] : 1))
  const reference = closes(index)!.slice(first)
  const last = days.length - 1
  return {
    days: days.slice(first), value: value.map((v, i) => cents(v / shown[i])).slice(first), paidIn: paidIn.slice(first), portfolio: line,
    index: reference.map((close) => (close / reference[0]) * 100),
    timeWeighted: line.at(-1)! - 100, indexPct: (reference.at(-1)! / reference[0] - 1) * 100,
    moneyWeighted: moneyWeighted(value[first], value[last], flows.slice(first + 1), last - first),
  }
}

/** Taux sur la période qui, appliqué au départ et à chaque versement, donne la valeur finale. Trouvé par dichotomie. */
function moneyWeighted(from: number, to: number, flows: number[], length: number): number {
  let [low, high] = [-0.99, 10]
  for (let n = 0; n < 100; n++) {
    const rate = (low + high) / 2
    const end = from * (1 + rate) + sum(flows.map((flow, i) => flow * (1 + rate) ** ((length - i - 1) / length)))
    if (end < to) low = rate
    else high = rate
  }
  return low * 100
}

export interface Risk {
  /** Nombre de variations quotidiennes utilisées. */
  days: number
  volatility: number
  worstFall: number
  worstDay: string
  beta: number
  largest: Slice[]
  currency: Slice[]
  country: Slice[]
  /** Baisse depuis le plus haut précédent, en %. */
  falls: { day: string; pct: number }[]
  correlation: { symbols: string[]; values: number[][] }
  shocks: { code: 'shares' | 'crypto' | 'dollar'; pct: number; change: number; changePct: number }[]
}

const returns = (values: number[]) => values.slice(1).map((v, i) => (values[i] ? v / values[i] - 1 : 0))
const mean = (values: number[]) => sum(values) / values.length
export function covariance(a: number[], b: number[]): number {
  const [ma, mb] = [mean(a), mean(b)]
  return sum(a.map((x, i) => (x - ma) * (b[i] - mb))) / (a.length - 1)
}
export const correlation = (a: number[], b: number[]) => covariance(a, b) / Math.sqrt(covariance(a, a) * covariance(b, b))

/** Baisses depuis le plus haut précédent, en %. */
export function falls(values: number[]): number[] {
  let top = -Infinity
  return values.map((v) => {
    top = Math.max(top, v)
    return top ? (v / top - 1) * 100 : 0
  })
}

/**
 * Risque des positions d'aujourd'hui, comme si on les avait gardées toute la période. Un prix saisi n'a pas d'historique :
 * son titre n'y est pas, comme ceux sans cours.
 */
export function risk(all: Portfolio, days: string[], period: Period, index: string): Risk {
  const first = start(days, period)
  const kept = all.positions.filter((p) => p.value !== null && !p.entered)
  const value = total(kept.map((p) => p.value!))
  const priced = kept.map((p) => ({ ...p, weight: value ? (p.value! / value) * 100 : 0 }))
  const now = { ...all, positions: priced, value }
  const inEuros = (p: Position) => {
    const [prices, rate] = [p.type === 'cash' ? null : closes(p.symbol)!, rates(p.currency)]
    return days.map((_, i) => p.quantity * (prices?.[i] ?? 1) * rate[i]).slice(first)
  }
  const each = priced.map(inEuros)
  const whole = days.slice(first).map((_, i) => sum(each.map((values) => values[i])))
  const [own, reference] = [returns(whole), returns(closes(index)!.slice(first))]
  const fallen = falls(whole)
  const worst = fallen.indexOf(Math.min(...fallen))
  const securities = priced.filter((p) => p.type !== 'cash')
  const moves = securities.map((p) => returns(each[priced.indexOf(p)]))
  const shock = (code: Risk['shocks'][number]['code'], pct: number, hit: (p: Position) => boolean) => {
    const change = cents((sum(priced.filter(hit).map((p) => p.value!)) * pct) / 100)
    return { code, pct, change, changePct: now.value ? (change / now.value) * 100 : 0 }
  }
  const { currency, country } = breakdown(now)
  return {
    days: own.length, volatility: Math.sqrt(covariance(own, own) * 252) * 100,
    worstFall: fallen[worst], worstDay: days[first + worst], beta: covariance(own, reference) / covariance(reference, reference),
    largest: securities.map((p) => ({ code: p.symbol, value: p.value!, weight: p.weight! })), currency, country,
    falls: fallen.map((pct, i) => ({ day: days[first + i], pct })),
    correlation: { symbols: securities.map((p) => p.symbol), values: moves.map((a) => moves.map((b) => correlation(a, b))) },
    shocks: [
      shock('shares', -20, (p) => p.type === 'stock' || p.type === 'etf'), shock('crypto', -50, (p) => p.type === 'crypto'),
      shock('dollar', -10, (p) => p.currency === 'USD'),
    ],
  }
}
