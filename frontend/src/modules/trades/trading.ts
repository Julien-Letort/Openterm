/** Idées et ordres suivis. Un ordre est passé chez le courtier : ici on note ce qui s'y passe, rien n'est envoyé. */
import { review, type Book, type Entry, type Problem } from '../portfolio/transaction'

export type Side = 'buy' | 'sell'
export interface Idea {
  id: string
  symbol: string
  side: Side
  account: string
  status: 'waiting' | 'in_progress' | 'filled' | 'expired'
  reason?: string
  wrongIf?: string
  /** Ce que l'on en a appris, une fois close. */
  lesson?: string
  entry: number
  stop?: number
  target?: number
  quantity: number
  closed: string | null
}
export interface Fill {
  day: string
  quantity: number
  price: number
  fees?: number
  /** L'opération du portefeuille ; null tant qu'elle n'y est pas. */
  event: string | null
}
export const ORDER_TYPES = ['limit', 'market', 'stop'] as const
export interface Order {
  id: string
  idea?: string
  symbol: string
  side: Side
  account: string
  quantity: number
  type: (typeof ORDER_TYPES)[number]
  /** Prix limite, ou prix qui déclenche un ordre stop. null au prix du marché. */
  limit: number | null
  status: 'waiting' | 'partly_filled' | 'filled' | 'expired' | 'cancelled'
  placed: string | null
  done: string | null
  fills: Fill[]
}
export interface Trading {
  ideas: Idea[]
  orders: Order[]
}
/** Ce qu'une idée changerait. En euros, sauf l'argent, dans la monnaie du titre. */
export interface Effect {
  amount: number
  currency: string
  atStop: number | null
  atTarget: number | null
  atStopPct: number | null
  ratio: number | null
  weight: number[]
  shares: number[]
  cash: number[]
  rank: number
}
export interface OrderRow extends Order {
  currency: string
  filled: number
  averagePrice: number | null
  price: number | null
  distancePct: number | null
}
export interface IdeaRow extends Idea {
  currency: string
  price: number
  sinceEntryPct: number | null
  effect: Effect | null
  order: OrderRow | null
  realised: number | null
}

const exact = (value: number) => Number(value.toFixed(8))
export const filledOf = (order: Order) => exact(order.fills.reduce((sum, f) => sum + f.quantity, 0))
export const leftOf = (order: Order) => exact(order.quantity - filledOf(order))
export const toAdd = (order: Order) => order.fills.filter((f) => !f.event)
export const isOpen = ({ status }: Order) => status === 'waiting' || status === 'partly_filled'
/** À suivre : encore ouvert, ou exécuté sans être dans le portefeuille. */
export const isFollowed = (order: Order) => isOpen(order) || toAdd(order).length > 0

export function withFill(order: Order, fill: Fill): Order {
  const next = { ...order, fills: [...order.fills, fill] }
  const all = leftOf(next) <= 0
  return { ...next, status: all ? 'filled' : 'partly_filled', done: all ? fill.day : null }
}

/** Écart avec le prix prévu, dans la monnaie du titre : positif s'il est à l'avantage de la personne. */
export const differenceOf = ({ side, limit, averagePrice, filled }: OrderRow) =>
  limit === null || averagePrice === null ? null : (averagePrice - limit) * filled * (side === 'sell' ? 1 : -1)

const draft = (order: Order, asset: string, day: string, quantity: number, price: number, fees: number) => ({
  kind: order.side, account: order.account, asset, day, quantity, price, fees, currency: '', amount: null, tax: null, to: '',
  received: null, each: null, value: null,
})

export interface Recorded {
  entries: Entry[]
  /** Versement ajouté avant un achat, dans la monnaie du titre : 0 si le compte avait de quoi le payer. */
  deposit: number
  /** Pourquoi c'est impossible : le compte ne contient pas assez de titres à vendre. */
  problem: { code: Problem; n: number } | null
}

/**
 * Opérations du portefeuille pour ces exécutions. Le courtier a exécuté l'achat : si l'argent manque, c'est qu'un
 * versement n'a pas été noté. On l'ajoute, et l'écran le dit.
 */
export function entriesOf(order: Order, fills: Fill[], book: Book): Recorded {
  const { asset, currency } = book.securities.find((s) => s.symbol === order.symbol)!
  const total = exact(fills.reduce((sum, f) => sum + f.quantity, 0))
  const first = fills.map((f) => f.day).sort()[0]
  const fees = fills.reduce((sum, f) => sum + (f.fees ?? 0), 0)
  const paid = fills.reduce((sum, f) => sum + f.quantity * f.price, 0)
  const cash = `cash:${currency}`
  // Ensemble d'abord : chaque achat peut être possible, et pas tous.
  const needed = Math.ceil(fills.reduce((sum, f) => sum + Math.round(f.quantity * f.price * 100), 0) + fees * 100 - 1e-6) / 100
  const has = Math.min(book.held(order.account, cash, first).then, book.held(order.account, cash, first).least)
  const deposit = order.side === 'buy' && needed > has ? Math.round((needed - has) * 100) / 100 : 0
  const funded: Book = { ...book, held: (account, what, day) => {
    const held = book.held(account, what, day)
    return account === order.account && what === cash ? { ...held, then: held.then + deposit, least: held.least + deposit } : held
  } }
  const all = fills.map((f) => draft(order, asset, f.day, f.quantity, f.price, f.fees ?? 0))
  for (const one of [draft(order, asset, first, total, paid / total, fees), ...all]) {
    const wrong = Object.values(review(one, funded).errors)[0]
    if (wrong) return { entries: [], deposit: 0, problem: { code: wrong.code, n: wrong.n ?? 0 } }
  }
  const entries = all.map((one) => review(one, funded).result!.entry)
  if (!deposit) return { entries, deposit, problem: null }
  const before = review({ ...draft(order, '', first, 0, 0, 0), kind: 'deposit', currency, amount: deposit }, book)
  return { entries: [before.result!.entry, ...entries], deposit, problem: null }
}

export interface Plan {
  side: Side
  entry: number | null
  stop: number | null
  target: number | null
  quantity: number | null
}
export type PlanProblem = 'required' | 'number' | 'stop' | 'target' | 'held'
/** Ce qui ne va pas dans une idée. `held` : ce que le compte contient, pour une vente. */
export function planErrors(plan: Plan, held: number): Partial<Record<'entry' | 'stop' | 'target' | 'quantity', PlanProblem>> {
  const errors: ReturnType<typeof planErrors> = {}
  for (const field of ['entry', 'quantity'] as const) {
    const value = plan[field]
    if (value === null) errors[field] = 'required'
    else if (!(value > 0 && value < 1e12)) errors[field] = 'number'
  }
  // Une vente sort d'une position : ni stop, ni objectif.
  if (plan.side === 'sell') {
    if (!errors.quantity && plan.quantity! > held) errors.quantity = 'held'
    return errors
  }
  for (const field of ['stop', 'target'] as const) {
    const value = plan[field]
    if (value === null) continue
    if (!(value > 0 && value < 1e12)) errors[field] = 'number'
    else if (!errors.entry && (field === 'stop' ? value >= plan.entry! : value <= plan.entry!)) errors[field] = field
  }
  return errors
}

/** Nombre entier de titres dont la perte, au stop, ne dépasse pas ce que l'on accepte. null si on ne peut pas le dire. */
export function sizeFor(risk: number | null, entry: number | null, stop: number | null, rate: number): number | null {
  if (!risk || !entry || !stop || !(risk > 0) || !(entry > stop)) return null
  return Math.floor(risk / ((entry - stop) * rate) + 1e-9) || null
}

/** Périodes du graphique d'une idée. */
export const PERIODS = ['1M', '6M', '1Y'] as const
export type IdeaPeriod = (typeof PERIODS)[number]
