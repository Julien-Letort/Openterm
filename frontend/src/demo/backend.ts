/**
 * Serveur fictif de la démo (#75). Il répond comme un serveur, mais dans le navigateur : la démo n'appelle ni l'API, ni
 * une source de cours, et n'a rien à envoyer. Les écrans reçoivent leurs données de lui ; les vrais modules (#55, #56,
 * #57, #74) leur en donneront de vraies.
 *
 * Il renvoie des codes et des clés de traduction, jamais une phrase.
 */
import { lastSession, rank, sessions, TIME, upTo } from './calendar'
import * as data from './data'
import type { Ticker } from './data'
import { canUndo, fileLines, importedEvents, type Settled } from './import'
import { currencyOf, ledger as readLedger, moved, withAdded, type EnteredPrice, type Event, type Ledger } from './ledger'
import { breakdown, cents, performance, portfolio, risk, start, type Period, type Portfolio } from './portfolio'
import { closes, isSymbol, rates } from './prices'
import { test } from './strategy'

const INDEX = '^STOXX50E'

export type Currency = 'EUR' | 'USD' | 'GBP'
export interface Shown {
  /** Comptes affichés ; tous si absent. */
  accounts?: string[]
}

const last = (symbol: string) => closes(symbol)!.at(-1)!
const quote = (symbol: Ticker) => {
  const [before, price] = closes(symbol)!.slice(-2)
  return { symbol, name: data.SECURITIES[symbol].name, currency: data.SECURITIES[symbol].currency, price,
    changePct: (price / before - 1) * 100 }
}

/** Effet d'une idée d'achat ou de vente, aux cours du jour et avant les frais. */
export function effect(now: Portfolio, idea: Pick<data.Idea, 'symbol' | 'side' | 'account' | 'entry' | 'quantity' | 'stop' | 'target'>) {
  const { currency } = data.SECURITIES[idea.symbol]
  const rate = rates(currency!).at(-1)!
  const sign = idea.side === 'buy' ? 1 : -1
  const added = sign * idea.quantity * last(idea.symbol) * rate
  const paid = sign * idea.quantity * idea.entry
  const value = now.value + added - paid * rate
  const held = now.positions.filter((p) => p.symbol === idea.symbol)
  const weight = (amount: number, whole: number) => (amount / whole) * 100
  const before = held.reduce((sum, p) => sum + (p.value ?? 0), 0)
  const shares = breakdown(now).type.find((s) => s.code === 'stock')?.value ?? 0
  const cash = now.positions.find((p) => p.account === idea.account && p.type === 'cash' && p.currency === currency)?.quantity ?? 0
  const outcome = (price?: number) =>
    price === undefined ? null : cents(sign * (price - idea.entry) * idea.quantity * rate)
  const [atStop, atTarget] = [outcome(idea.stop), outcome(idea.target)]
  const rivals = now.positions.filter((p) => p.type !== 'cash' && p.symbol !== idea.symbol && (p.value ?? 0) > before + added)
  return {
    amount: cents(Math.abs(paid)), currency: currency!,
    /** En euros. */
    atStop, atTarget, atStopPct: atStop === null ? null : weight(atStop, now.value),
    ratio: atStop && atTarget !== null ? atTarget / -atStop : null,
    weight: [weight(before, now.value), weight(before + added, value)],
    shares: [weight(shares, now.value), weight(shares + (data.typeOf(idea.symbol) === 'stock' ? added : 0), value)],
    cash: [cash, cents(cash - paid)], rank: rivals.length + 1,
  }
}

/** Année à déclarer : celle qui se termine dans le mois, sinon la dernière terminée. */
export const taxYear = (today: string) => Number(today.slice(0, 4)) - (today.slice(5, 7) === '12' ? 0 : 1)

/** Idées et ordres d'exemple, avant ce que le visiteur y change. */
export function startingTrades(now: Date = new Date()): data.Trading {
  const days = sessions(lastSession(now))
  const day = (designDay?: string) => (designDay ? days[rank(designDay)] : null)
  return {
    ideas: data.IDEAS.map((idea) => ({ ...idea, closed: day(idea.closed) })),
    orders: data.ORDERS.map((order) => ({ ...order, placed: day(order.placed), done: day(order.done),
      fills: order.fills.map((f) => ({ ...f, day: day(f.day)!, event: f.event ? moved({ id: f.event }, days).id : null })) })),
  }
}

/** Ce que le visiteur a saisi en plus des opérations. */
export interface Entered {
  prices?: Ledger['prices']
  accounts?: Ledger['accounts']
  /** Le fichier d'exemple est importé, avec ces choix. */
  imported?: Settled
}

/** `added`, `trading` et `entered` : ce que le visiteur a ajouté ou changé, oublié quand il recharge la page. */
export function createDemo(now: Date = new Date(), added: Event[] = [], trading: data.Trading = startingTrades(now),
  entered: Entered = {}) {
  const days = sessions(lastSession(now))
  const today = days.at(-1)!
  const original = readLedger(days)
  const newAccounts = entered.accounts ?? []
  const others = [...data.MORE, data.UNKNOWN]
  const ledgerOf = (events: Event[]): Ledger => ({ ...withAdded(original, [...events, ...added], others), prices: entered.prices,
    accounts: [...original.accounts, ...newAccounts] })
  const imported = entered.imported ? importedEvents(original, days, entered.imported) : []
  const ledger = ledgerOf(imported)
  const whole = portfolio(ledger, days)
  const rateMissing = moved({ id: data.RATE_MISSING }, days).id

  /** Euros pour une unité, à la date d'une opération, et si ce taux a dû être saisi à la main. */
  const rateOf = (e: Event, currency: string) => (currency !== 'EUR' && e.rate) || rates(currency)[upTo(days, e.when.slice(0, 10))]

  const orders = trading.orders.map((order) => {
    const filled = Number(order.fills.reduce((sum, fill) => sum + fill.quantity, 0).toFixed(8))
    const price = last(order.symbol)
    const open = order.status === 'waiting' || order.status === 'partly_filled'
    return {
      ...order, currency: data.SECURITIES[order.symbol].currency!, filled,
      averagePrice: filled ? order.fills.reduce((sum, fill) => sum + fill.quantity * fill.price, 0) / filled : null,
      /** Pour un ordre à suivre : écart entre le cours et la limite, en % du cours. */
      price: open ? price : null, distancePct: open && order.limit !== null ? (Math.abs(order.limit - price) / price) * 100 : null,
    }
  })
  /** Gain d'une vente : connu si elle est la seule du titre. */
  const realisedBy = (order: (typeof orders)[number] | null) => {
    const asset = [...ledger.instruments, ...data.MORE].find((i) => i.symbol === order?.symbol)?.id
    const sales = ledger.events.filter((e) => e.kind === 'sell' && e.movements.some((m) => m.asset === asset))
    const own = sales.length > 0 && sales.every((e) => order!.fills.some((f) => f.event === e.id))
    return own ? whole.results.find((r) => r.asset === asset)!.realised : null
  }

  return {
    /** À afficher sur chaque écran : « Données d'exemple ». */
    example: true as const,
    /** Dernière séance, et heure de Paris des cours. */
    day: today,
    time: TIME,
    person: data.PERSON,
    days,
    /** Indice de référence de performance() et de risk(). */
    index: data.SECURITIES[INDEX].name,

    /** Même forme que /api/ledger. */
    ledger: async () => ledger,

    /** Euros pour une unité. Seuls les totaux sont convertis : un cours reste dans sa monnaie. */
    rates: async (): Promise<Record<Currency, number>> => ({ EUR: 1, USD: rates('USD').at(-1)!, GBP: rates('GBP').at(-1)! }),

    /** `watched` : symboles suivis, dans l'ordre choisi par le visiteur. */
    markets: async (watched: string[] = data.WATCHLIST) => ({
      groups: data.MARKETS.map(({ code, symbols }) => ({ code, rows: symbols.map(quote) })),
      watchlist: watched.filter(isSymbol).map((symbol) => ({ ...quote(symbol), held: whole.positions.some((p) => p.symbol === symbol) })),
      news: data.NEWS.map((item) => ({ ...item, held: item.about.some((s) => whole.positions.some((p) => p.symbol === s)) })),
    }),

    history: async (symbol: Ticker, period: Period) => {
      const first = start(days, period)
      return { ...quote(symbol), days: days.slice(first), closes: closes(symbol)!.slice(first) }
    },

    holdings: async ({ accounts }: Shown = {}) => {
      const shown = accounts ? portfolio(ledger, days, accounts) : whole
      return { ...shown, breakdown: breakdown(shown) }
    },

    /** Le portefeuille si ce titre avait ce prix. Répond tout de suite : il sert à chaque frappe. */
    priced: (asset: string, price: EnteredPrice) => portfolio({ ...ledger, prices: { ...ledger.prices, [asset]: price } }, days),

    accounts: async () =>
      ledger.accounts.map((account) => ({ ...account, value: portfolio(ledger, days, [account.id]).value })),

    performance: async (period: Period, { accounts, currency }: Shown & { currency?: Currency } = {}) =>
      performance(ledger, days, period, INDEX, accounts, currency),

    risk: async (period: '6M' | '1Y' | '3Y', { accounts }: Shown = {}) =>
      risk(accounts ? portfolio(ledger, days, accounts) : whole, days, period, INDEX),

    /** Opérations sur un titre, de la plus récente à la plus ancienne, sans les frais ni l'impôt. */
    transactions: async (asset: string, { accounts }: Shown = {}) =>
      ledger.events.filter((e) => (e.about === asset || e.movements.some((m) => m.asset === asset))
        && (!accounts || e.movements.some((m) => accounts.includes(m.account)))).map((e) => {
        const cash = e.movements.find((m) => m.role === 'main' && currencyOf(m.asset))
        const moves = e.movements.find((m) => m.asset === asset)
        const currency = cash ? currencyOf(cash.asset)! : ledger.instruments.find((i) => i.id === asset)!.currency
        const [quantity, rate] = [moves ? Number(moves.quantity) : null, rateOf(e, currency)]
        // Un échange de cryptos vaut ce que l'on a saisi ; une division ne vaut rien.
        const amountEur = cash ? cents(Number(cash.quantity) * rate) : e.value ? -Math.sign(quantity!) * e.value : null
        const amount = cash ? Number(cash.quantity) : amountEur === null ? null : cents(amountEur / rate)
        return { id: e.id, day: e.when.slice(0, 10), kind: e.kind, account: (cash ?? moves)!.account, quantity, currency, amount, rate,
          price: quantity && amount ? Math.abs(amount / quantity) : null, amountEur,
          rateMissing: e.id === rateMissing }
      }).reverse(),

    /** Ce qu'il faut pour saisir une opération. Répond tout de suite : il sert à chaque frappe. */
    book: () => {
      const at = (asset: string) => [...ledger.instruments, ...data.MORE].find((i) => i.id === asset)!
      return {
        first: days[0], last: today, currencies: ['EUR', 'USD', 'GBP'], accounts: ledger.accounts,
        securities: [...new Map([...ledger.instruments, ...data.MORE].map((i) => [i.id, i])).values()]
          .map(({ id, symbol, name, currency, type }) => ({ asset: id, symbol, name, currency, type })),
        // Les cours d'exemple ne contiennent aucune division : en ajouter une multiplierait la valeur du titre.
        splittable: ledger.instruments.filter((i) => !closes(i.symbol)).map((i) => i.id),
        price: (asset: string, day: string) => closes(at(asset).symbol)?.[upTo(days, day)] ?? null,
        rate: (currency: string, day: string) => rates(currency)[upTo(days, day)],
        /** Quantité à la fin d'un jour, et la plus petite depuis : on ne peut pas retirer davantage. */
        held: (account: string, asset: string, day: string) => {
          const ends = new Map<string, number>([[day, 0]])
          let [quantity, factor] = [0, 1]
          for (const e of ledger.events) {
            const when = e.when.slice(0, 10)
            if (e.split && when > day && e.movements[0].account === account && e.movements[0].asset === asset) {
              factor *= e.split.new / e.split.old
            }
            for (const m of e.movements) if (m.account === account && m.asset === asset) quantity += Number(m.quantity)
            ends.set(when <= day ? day : when, Number((quantity / factor).toFixed(8)))
          }
          return { then: ends.get(day)!, least: Math.min(...ends.values()), factor }
        },
        /** Dernières opérations sur des titres, de la plus récente à la plus ancienne. */
        recent: (account: string) => ledger.events.flatMap((e) => {
          const moves = e.movements.find((m) => m.account === account && !currencyOf(m.asset))
          const asset = moves?.asset ?? (e.movements.some((m) => m.account === account) ? e.about : null)
          return asset ? [{ id: e.id, day: e.when.slice(0, 10), kind: e.kind, symbol: at(asset).symbol,
            quantity: moves ? Math.abs(Number(moves.quantity)) : null }] : []
        }).slice(-3).reverse(),
      }
    },

    trades: async () => {
      const ideas = trading.ideas.map((idea) => {
        const price = last(idea.symbol)
        // Un ordre annulé sans exécution laisse l'idée en attente.
        const order = orders.find((o) => o.idea === idea.id && (o.status !== 'cancelled' || o.filled)) ?? null
        const over = idea.status === 'waiting' && order && order.status !== 'waiting' && order.status !== 'partly_filled' && order.filled
        const status = !over ? idea.status : idea.side === 'sell' ? 'filled' as const : 'in_progress' as const
        const entry = (over && order!.averagePrice) || idea.entry
        return { ...idea, status, closed: over && idea.side === 'sell' ? order!.done : idea.closed,
          currency: data.SECURITIES[idea.symbol].currency!, price,
          sinceEntryPct: status === 'in_progress' ? (price / entry - 1) * 100 : null,
          /** Une idée déjà exécutée ne change plus rien : ses titres sont dans le portefeuille. */
          effect: status === 'waiting' && !order?.filled ? effect(whole, idea) : null,
          order, realised: status === 'filled' ? realisedBy(order) : null }
      })
      return { open: ideas.filter((i) => !i.closed), closed: ideas.filter((i) => i.closed), orders }
    },

    /** Ce qu'une idée changerait. Répond tout de suite : il sert à chaque frappe. */
    effectOf: (idea: Parameters<typeof effect>[1]) => effect(whole, idea),

    strategies: async (all: data.Strategy[] = data.STRATEGIES) => (
      all.map((strategy) => ({ ...strategy, test: strategy.tested ? test(strategy, days) : null }))),

    tax: async () => {
      const year = taxYear(today)
      const count = (...kinds: string[]) => ledger.events.filter((e) => kinds.includes(e.kind)).length
      return {
        year, usPerson: data.TAX.usPerson,
        residence: data.TAX.residence.map(({ country, from, to }) => ({ country, from: `${year}-${from}`, to: `${year}-${to}` })),
        points: data.TAX.points.map((point) => {
          // Un compte de plus est à vérifier, même si les autres l'ont été.
          const more = newAccounts.filter((a) => point.id === 'foreign_accounts' || point.id === a.type).map((a) => a.id)
          return { ...point, symbols: [...(point.symbols ?? [])], accounts: [...point.accounts, ...more], done: point.done && !more.length }
        }),
        accounts: ledger.accounts.map(({ id, name, country }) => ({ id, name, country })),
        /** Lignes de chaque fichier : tout l'historique, dont un conseiller a besoin pour les prix d'achat. */
        files: { transactions: ledger.events.length, sales: count('sell'), income: count('dividend', 'interest'),
          accounts: ledger.accounts.length },
        ratesMissing: [{ id: rateMissing, asset: ledger.events.find((e) => e.id === rateMissing)!.about! }],
      }
    },

    /** Lignes d'un fichier pour un comptable : des codes, que l'écran traduit. Le montant d'un revenu est avant impôt. */
    taxFile: (file: 'transactions' | 'sales' | 'income' | 'accounts'): Record<string, string | number | null>[] => {
      if (file === 'accounts') return ledger.accounts.map(({ name, type, country, currency }) => ({ account: name, type, country, currency }))
      const symbol = (asset: string) => currencyOf(asset) ?? ledger.instruments.find((i) => i.id === asset)!.symbol
      const account = (id: string) => ledger.accounts.find((a) => a.id === id)!.name
      const kinds = { transactions: null, sales: ['sell'], income: ['dividend', 'interest'] }[file]
      return ledger.events.filter((e) => !kinds || kinds.includes(e.kind)).map((e) => {
        const main = e.movements.filter((m) => m.role === 'main')
        const [out, into] = [main.find((m) => Number(m.quantity) < 0), main.find((m) => Number(m.quantity) > 0)]
        const cost = (role: string) => e.movements.find((m) => m.role === role)
        const cash = main.find((m) => currencyOf(m.asset)) ?? e.movements.find((m) => currencyOf(m.asset))
        const currency = cash ? currencyOf(cash.asset)! : null
        const rate = currency ? rateOf(e, currency) : null
        const [amount, quantity] = [cash && Number(cash.quantity), out && Math.abs(Number(out.quantity))]
        const rated = { currency, eur_rate: rate, rate_source: e.id === rateMissing || e.rate ? 'missing' : null }
        const costs = {
          fee: cost('fee') ? Math.abs(Number(cost('fee')!.quantity)) : null, fee_currency: cost('fee') ? currencyOf(cost('fee')!.asset) : null,
          tax: cost('tax') ? Math.abs(Number(cost('tax')!.quantity)) : null, tax_currency: cost('tax') ? currencyOf(cost('tax')!.asset) : null,
        }
        const day = e.when.slice(0, 10)
        if (file === 'sales') {
          return { day, account: account(out!.account), security: symbol(out!.asset), quantity: quantity!, price: amount! / quantity!,
            amount: amount!, ...rated, amount_eur: cents(amount! * rate!), fee: costs.fee, fee_currency: costs.fee_currency }
        }
        const security = e.about ? symbol(e.about) : null
        if (file === 'income') {
          return { day, kind: e.kind, account: account(into!.account), security, amount: amount!, ...rated, amount_eur: cents(amount! * rate!),
            tax: costs.tax, tax_currency: costs.tax_currency }
        }
        return { day, kind: e.kind, account: account((out ?? into ?? e.movements[0]).account),
          given: out ? symbol(out.asset) : null, given_quantity: quantity ?? null,
          received: into ? symbol(into.asset) : null, received_quantity: into ? Number(into.quantity) : null,
          to_account: out && into && into.account !== out.account ? account(into.account) : null, security, ...rated, ...costs }
      })
    },

    /** Le fichier d'exemple, avec ce que ces choix en feraient. Répond tout de suite. */
    importFile: (settled: Settled = entered.imported ?? {}) => {
      const lines = fileLines(original, days, settled)
      const symbol = (asset: string) => [...original.instruments, ...others].find((i) => i.id === asset)!.symbol
      const count = (status: string) => lines.filter((l) => l.status === status).length
      const after = entered.imported ? ledger : ledgerOf(importedEvents(original, days, settled))
      return {
        name: 'example-ibkr.csv', account: data.FILE.account, unknown: data.UNKNOWN.id,
        lines: lines.map(({ line, event, missing, status }) => {
          const main = event.movements.filter((m) => m.role === 'main' && m.account === data.FILE.account)
          const security = main.find((m) => !currencyOf(m.asset))
          const cash = main.filter((m) => currencyOf(m.asset)).sort((a, b) => Number(b.quantity) - Number(a.quantity))[0]
          const asset = security?.asset ?? event.about
          const [quantity, amount] = [security ? Math.abs(Number(security.quantity)) : null, cash ? Math.abs(Number(cash.quantity)) : null]
          return { line, missing, status, day: event.when.slice(0, 10), kind: event.kind, symbol: asset ? symbol(asset) : null, quantity,
            price: quantity && amount ? amount / quantity : null, amount, currency: cash ? currencyOf(cash.asset)! : null }
        }),
        counts: { all: lines.length, new: count('new'), alreadyThere: count('already_there'), toCheck: count('to_check'), leftOut: count('left_out') },
        /** Ce que le compte contient ensuite, à comparer au relevé. */
        after: portfolio(after, days, [data.FILE.account]).positions.map(({ symbol, type, quantity }) => ({ symbol, type, quantity })),
        canUndo: canUndo(ledger.events, imported),
      }
    },
  }
}
export type Demo = ReturnType<typeof createDemo>
