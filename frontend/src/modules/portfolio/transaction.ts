/** Saisie d'une opération : ce qui manque ou ne va pas, puis les mouvements à écrire dans le journal et leur effet. */

export const KINDS = ['buy', 'sell', 'dividend', 'interest', 'fee', 'deposit', 'withdrawal', 'transfer', 'exchange', 'split', 'swap'] as const
export type Kind = (typeof KINDS)[number]
/** Opérations sur un titre ; les autres ne touchent que l'argent d'un compte. */
export const ON_SECURITY: readonly Kind[] = ['buy', 'sell', 'dividend', 'split', 'swap']

/** Ce que la saisie a besoin de savoir du journal et des cours. Dates AAAA-MM-JJ. */
export interface Book {
  first: string
  last: string
  accounts: { id: string; name: string; currency: string }[]
  currencies: string[]
  securities: { asset: string; symbol: string; name: string; currency: string; type: string }[]
  /** Titres que l'on peut diviser ; `splitNote` explique pourquoi il en manque. Tous par défaut. */
  splittable?: string[]
  splitNote?: string
  price: (asset: string, day: string) => number | null
  /** Euros pour une unité. */
  rate: (currency: string, day: string) => number
  /**
   * Quantité à la fin d'un jour, et la plus petite depuis, en titres de ce jour-là. L'argent est « cash:EUR ».
   * `factor` : ce qu'un titre de ce jour-là est devenu depuis, après les divisions.
   */
  held: (account: string, asset: string, day: string) => { then: number; least: number; factor: number }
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
  /** L'autre côté : compte d'un virement, monnaie d'un change, crypto d'un échange. */
  to: string
  /** Somme ou quantité reçue ; pour une division, titres reçus pour `each` anciens. */
  received: number | null
  each: number | null
  /** Valeur d'un échange de cryptos, en euros. */
  value: number | null
}
export type Field = 'asset' | 'day' | 'quantity' | 'price' | 'fees' | 'amount' | 'tax' | 'received' | 'each' | 'value'
export type Problem = 'required' | 'number' | 'number_or_zero' | 'date' | 'held' | 'held_later' | 'cash' | 'cash_later' | 'tax' | 'split' | 'split_later'
export interface Entry {
  kind: Kind
  when: string
  movements: { account: string; asset: string; quantity: string; role: string }[]
  about: string | null
  split?: { new: number; old: number }
  value?: number
}
export interface Review {
  currency: string
  errors: Partial<Record<Field, { code: Problem; n?: number }>>
  /** null tant qu'il y a une erreur. */
  result: {
    entry: Entry
    /** Argent reçu ou payé dans `currency`, et sa valeur en euros au taux de la date. */
    total: number
    totalEur: number
    rate: number
    /** Avant l'impôt retenu, en euros. */
    grossEur: number
    /** Ce que chaque compte contient aujourd'hui, avant et après. */
    changes: { account: string; asset: string; before: number; after: number }[]
  } | null
}

/** Au-delà, une faute de frappe. */
const MAX = 1e12
const cents = (value: number) => Math.round((value + Math.sign(value) * 1e-9) * 100) / 100
const exact = (value: number) => Number(value.toFixed(8))

export function review(draft: Draft, book: Book): Review {
  const { kind, account, asset, day, to } = draft
  const errors: Review['errors'] = {}
  const security = ON_SECURITY.includes(kind) ? book.securities.find((s) => s.asset === asset) : undefined
  const currency = security?.currency ?? draft.currency
  const above = (field: Field) => {
    const value = draft[field as 'quantity']
    if (value === null) errors[field] = { code: 'required' }
    else if (!(value > 0 && value < MAX)) errors[field] = { code: 'number' }
    return value ?? 0
  }
  const optional = (field: 'fees' | 'tax') => {
    const value = draft[field] ?? 0
    if (!(value >= 0 && value < MAX)) errors[field] = { code: 'number_or_zero' }
    return cents(value)
  }
  /** Arrondi à zéro : une quantité ou une somme trop petite pour compter. */
  const counts = (field: Field, value: number) => {
    if (!errors[field] && !value) errors[field] = { code: 'number' }
    return value
  }
  const money = (field: Field) => counts(field, cents(above(field)))

  if (ON_SECURITY.includes(kind) && !security) errors.asset = { code: 'required' }
  if (!day) errors.day = { code: 'required' }
  else if (day < book.first || day > book.last) errors.day = { code: 'date' }
  const dated = !errors.day && !errors.asset

  const cash = `cash:${currency}`
  const moves: { account: string; asset: string; change: number; role: string }[] = []
  const move = (what: string, change: number, role = 'main', where = account) => {
    if (change) moves.push({ account: where, asset: what, change, role })
  }
  /** Champ à corriger quand le compte ne contient pas assez. */
  let source: Field = 'amount'
  let gross = 0
  let extra: Pick<Entry, 'split' | 'value'> = {}
  switch (kind) {
    case 'buy':
    case 'sell': {
      source = 'quantity'
      const quantity = exact(above('quantity'))
      gross = cents(quantity * above('price'))
      if (!errors.price) counts('quantity', gross)
      const sign = kind === 'buy' ? 1 : -1
      move(asset, sign * quantity)
      move(cash, -sign * gross)
      move(cash, -optional('fees'), 'fee')
      break
    }
    case 'dividend': {
      gross = money('amount')
      const tax = optional('tax')
      if (!errors.tax && !errors.amount && tax > gross) errors.tax = { code: 'tax' }
      move(cash, gross)
      move(cash, -tax, 'tax')
      break
    }
    case 'transfer':
      gross = money('amount')
      move(cash, -gross)
      move(cash, gross, 'main', to)
      break
    case 'exchange':
      gross = money('amount')
      move(cash, -gross)
      move(`cash:${to}`, money('received'))
      break
    case 'split': {
      source = 'received'
      const ratio = { new: above('received'), old: above('each') }
      if (!errors.received && !errors.each && ratio.new === ratio.old) errors.received = { code: 'split' }
      const then = dated ? book.held(account, asset, day).then : 0
      if (dated && !(then > 0)) errors.day = { code: 'held', n: 0 }
      move(asset, exact(then * (ratio.new / ratio.old - 1)))
      extra = { split: ratio }
      break
    }
    case 'swap':
      source = 'quantity'
      move(asset, -counts('quantity', exact(above('quantity'))))
      move(to, counts('received', exact(above('received'))))
      extra = { value: money('value') }
      break
    default:
      gross = money('amount')
      move(cash, kind === 'interest' || kind === 'deposit' ? gross : -gross, kind === 'fee' ? 'fee' : 'main')
  }

  /** Changement de chaque contenu, l'opération entière comprise. */
  const changes = new Map<string, { account: string; asset: string; change: number }>()
  for (const m of moves) {
    const key = `${m.account} ${m.asset}`
    changes.set(key, { account: m.account, asset: m.asset, change: exact((changes.get(key)?.change ?? 0) + m.change) })
  }
  for (const { asset: what, change, ...m } of changes.values()) {
    if (Object.keys(errors).length || change >= 0) continue
    const { then, least } = book.held(m.account, what, day)
    if (exact(least + change) >= 0) continue
    const code = what.startsWith('cash:') ? 'cash' : 'held'
    errors[source] = kind === 'split' ? { code: 'split_later' }
      : exact(then + change) < 0 ? { code, n: then } : { code: `${code}_later`, n: Math.max(least, 0) }
  }
  if (Object.keys(errors).length) return { currency, errors, result: null }

  const rate = book.rate(currency, day)
  const total = changes.get(`${account} ${cash}`)?.change ?? 0
  const written = (m: (typeof moves)[number]) =>
    m.asset.startsWith('cash:') ? m.change.toFixed(2) : m.change.toFixed(8).replace(/\.?0+$/, '')
  return {
    currency, errors,
    result: {
      entry: {
        kind, when: `${day}T20:00:00Z`, about: kind === 'dividend' ? asset : null,
        movements: moves.map((m) => ({ account: m.account, asset: m.asset, quantity: written(m), role: m.role })), ...extra,
      },
      total, totalEur: cents(total * rate), rate, grossEur: cents(gross * rate),
      changes: [...changes.values()].map(({ change, ...m }) => {
        const before = book.held(m.account, m.asset, book.last).then
        return { ...m, before, after: exact(before + change * book.held(m.account, m.asset, day).factor) }
      }),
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
