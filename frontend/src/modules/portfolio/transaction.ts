/** Saisie d'une opération : ce qui manque ou ne va pas, puis les mouvements à écrire dans le journal et leur effet. */

export const KINDS = ['buy', 'sell', 'dividend', 'interest', 'fee', 'deposit', 'withdrawal'] as const
export type Kind = (typeof KINDS)[number]
/** Opérations sur un titre ; les autres ne touchent que l'argent d'un compte. */
export const ON_SECURITY: readonly Kind[] = ['buy', 'sell', 'dividend']

/** Ce que la saisie a besoin de savoir du journal et des cours. Dates AAAA-MM-JJ. */
export interface Book {
  first: string
  last: string
  accounts: { id: string; name: string; currency: string }[]
  currencies: string[]
  securities: { asset: string; symbol: string; name: string; currency: string }[]
  price: (asset: string, day: string) => number | null
  /** Euros pour une unité. */
  rate: (currency: string, day: string) => number
  /** Quantité à la fin d'un jour, et la plus petite depuis. L'argent est « cash:EUR ». */
  held: (account: string, asset: string, day: string) => { then: number; least: number }
  recent: (account: string) => { id: string; day: string; kind: string; symbol: string; quantity: number | null }[]
}
/** Nombres tapés : null pour un champ vide, NaN pour un texte illisible. */
export interface Draft {
  kind: Kind
  account: string
  asset: string
  /** Pour l'argent seul ; un titre impose la sienne. */
  currency: string
  day: string
  quantity: number | null
  price: number | null
  fees: number | null
  amount: number | null
  tax: number | null
}
export type Field = 'asset' | 'day' | 'quantity' | 'price' | 'fees' | 'amount' | 'tax'
export type Problem = 'required' | 'number' | 'number_or_zero' | 'date' | 'held' | 'held_later' | 'cash' | 'cash_later' | 'tax'
export interface Entry {
  kind: Kind
  when: string
  movements: { account: string; asset: string; quantity: string; role: string }[]
  about: string | null
}
export interface Review {
  currency: string
  errors: Partial<Record<Field, { code: Problem; n?: number }>>
  /** null tant qu'il y a une erreur. */
  result: {
    entry: Entry
    /** Argent reçu ou payé, et sa valeur en euros au taux de la date. */
    total: number
    totalEur: number
    rate: number
    /** Avant l'impôt retenu, en euros. */
    grossEur: number
    cash: [before: number, after: number]
    held: [before: number, after: number] | null
  } | null
}

/** Au-delà, une faute de frappe. */
const MAX = 1e12
const cents = (value: number) => Math.round((value + Math.sign(value) * 1e-9) * 100) / 100
const exact = (value: number) => Number(value.toFixed(8))

export function review(draft: Draft, book: Book): Review {
  const { kind, account, asset, day } = draft
  const errors: Review['errors'] = {}
  const security = ON_SECURITY.includes(kind) ? book.securities.find((s) => s.asset === asset) : undefined
  const currency = security?.currency ?? draft.currency
  const above = (field: 'quantity' | 'price' | 'amount') => {
    const value = draft[field]
    if (value === null) errors[field] = { code: 'required' }
    else if (!(value > 0 && value < MAX)) errors[field] = { code: 'number' }
    return value ?? 0
  }
  const optional = (field: 'fees' | 'tax') => {
    const value = draft[field] ?? 0
    if (!(value >= 0 && value < MAX)) errors[field] = { code: 'number_or_zero' }
    return cents(value)
  }

  if (ON_SECURITY.includes(kind) && !security) errors.asset = { code: 'required' }
  if (!day) errors.day = { code: 'required' }
  else if (day < book.first || day > book.last) errors.day = { code: 'date' }

  const trade = kind === 'buy' || kind === 'sell'
  const quantity = trade ? exact(above('quantity')) : 0
  const gross = cents(trade ? quantity * above('price') : above('amount'))
  const amount = trade ? 'quantity' : 'amount'
  // Arrondi à zéro : une quantité ou une somme trop petite pour compter.
  if (!errors[amount] && !errors.price && !gross) errors[amount] = { code: 'number' }
  const fees = trade ? optional('fees') : 0
  const tax = kind === 'dividend' ? optional('tax') : 0
  if (!errors.tax && !errors.amount && tax > gross) errors.tax = { code: 'tax' }

  const main = ['buy', 'fee', 'withdrawal'].includes(kind) ? -gross : gross
  const total = cents(main - fees - tax)
  const cash = `cash:${currency}`
  if (!errors.day && !errors.asset) {
    const own = trade ? book.held(account, asset, day) : null
    if (kind === 'sell' && !errors.quantity && quantity > own!.least) {
      errors.quantity = quantity > own!.then ? { code: 'held', n: own!.then } : { code: 'held_later', n: own!.least }
    }
    const money = book.held(account, cash, day)
    if (!Object.keys(errors).length && total < 0 && cents(money.least + total) < 0) {
      errors[amount] = money.then + total < -0.005 ? { code: 'cash', n: money.then } : { code: 'cash_later', n: Math.max(money.least, 0) }
    }
  }
  if (Object.keys(errors).length) return { currency, errors, result: null }

  const rate = book.rate(currency, day)
  const before = (what: string) => book.held(account, what, book.last).then
  const move = (what: string, value: string, role: string) => ({ account, asset: what, quantity: value, role })
  const signed = kind === 'sell' ? -quantity : quantity
  return {
    currency, errors,
    result: {
      entry: {
        kind, when: `${day}T20:00:00Z`, about: kind === 'dividend' ? asset : null,
        movements: [
          ...(trade ? [move(asset, signed.toFixed(8).replace(/\.?0+$/, ''), 'main')] : []),
          move(cash, main.toFixed(2), kind === 'fee' ? 'fee' : 'main'),
          ...(fees ? [move(cash, (-fees).toFixed(2), 'fee')] : []),
          ...(tax ? [move(cash, (-tax).toFixed(2), 'tax')] : []),
        ],
      },
      total, totalEur: cents(total * rate), rate, grossEur: cents(gross * rate),
      cash: [cents(before(cash)), cents(before(cash) + total)],
      held: trade ? [before(asset), exact(before(asset) + signed)] : null,
    },
  }
}

/** Compte proposé : celui qui est affiché s'il convient, sinon celui qui a le plus du titre, ou de quoi le payer. */
export function accountFor(book: Book, kind: Kind, asset: string, shown: string | null): string {
  const fallback = shown ?? book.accounts[0].id
  const security = book.securities.find((s) => s.asset === asset)
  if (!ON_SECURITY.includes(kind) || !security) return fallback
  for (const what of [asset, `cash:${security.currency}`]) {
    const has = book.accounts.map((a) => ({ id: a.id, n: book.held(a.id, what, book.last).then })).filter((a) => a.n > 0)
    if (has.length) return has.find((a) => a.id === shown)?.id ?? has.sort((a, b) => b.n - a.n)[0].id
  }
  return fallback
}
