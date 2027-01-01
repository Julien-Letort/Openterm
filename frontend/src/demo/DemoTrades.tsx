import { useEffect, useState } from 'react'
import { num } from '../format'
import { label, t, type Key } from '../i18n'
import type { Book, Entry } from '../modules/portfolio/transaction'
import { quantity } from '../modules/portfolio/values'
import type { Route, ViewId } from '../modules/routes'
import { IdeaForm, type IdeaDraft } from '../modules/trades/IdeaForm'
import { ClosedIdeas, Ideas } from '../modules/trades/Ideas'
import { orderText, sideName } from '../modules/trades/links'
import { FillForm, OrderForm } from '../modules/trades/OrderForms'
import { Orders } from '../modules/trades/Orders'
import { entriesOf, toAdd, withFill, type Fill, type IdeaPeriod, type IdeaRow, type Order, type OrderRow, type Trading } from '../modules/trades/trading'
import '../modules/trades/trades.css'
import type { Demo } from './backend'
import type { Ticker } from './data'

interface Props {
  demo: Demo
  book: Book
  view: ViewId
  open?: string
  trading: Trading
  onChange: (trading: Trading) => void
  /** Met des opérations dans le portefeuille ; rend leurs identifiants. */
  onRecord: (entries: Entry[]) => string[]
  /** Va à un écran et y confirme ce qui a été fait. */
  onDone: (then: Route, text: string) => void
  phone: boolean
}
type Loaded = { trades: { open: IdeaRow[]; closed: IdeaRow[]; orders: OrderRow[] }; value: number }

/** « fill-vusa » : l'action, puis ce sur quoi elle porte. */
const asked = (open = ''): [string, string?] => {
  const [, action, of] = /^(new|edit|fill)(?:-(.+))?$/.exec(open) ?? []
  return action ? [action, of] : [open]
}

/** Trades, avec les données d'exemple. Un ordre n'est jamais envoyé : on note ce qui est fait chez le courtier. */
export function DemoTrades({ demo, book, view, open, trading, onChange, onRecord, onDone, phone }: Props) {
  const [data, setData] = useState<Loaded | null>(null)
  const [period, setPeriod] = useState<IdeaPeriod>('6M')
  const [history, setHistory] = useState<{ symbol: string; days: string[]; closes: number[] } | null>(null)
  useEffect(() => {
    let current = true
    void Promise.all([demo.trades(), demo.holdings()]).then(([trades, { value }]) => {
      if (!current) return
      // Les textes d'exemple sont des clés ; ceux du visiteur restent tels quels.
      const said = (text?: string) => text && label(text, text)
      const read = (ideas: IdeaRow[]) => ideas.map((i) => ({ ...i, reason: said(i.reason), wrongIf: said(i.wrongIf), lesson: said(i.lesson) }))
      setData({ trades: { ...trades, open: read(trades.open), closed: read(trades.closed) }, value })
    })
    return () => { current = false }
  }, [demo])
  const [action, of] = asked(open)
  const idea = data?.trades.open.find((i) => i.id === (of ?? action))
  const symbol = view === 'ideas' && !phone ? (idea ?? data?.trades.open[0])?.symbol : undefined
  useEffect(() => {
    if (!symbol) return
    let current = true
    void demo.history(symbol as Ticker, period).then((h) => current && setHistory(h))
    return () => { current = false }
  }, [demo, symbol, period])
  if (!data) return null

  const { trades, value } = data
  const accountName = (id: string) => book.accounts.find((a) => a.id === id)!.name
  const names = Object.fromEntries(book.securities.map((s) => [s.symbol, s.name]))
  const put = (order: Order) => ({ ...trading, orders: trading.orders.map((o) => (o.id === order.id ? order : o)) })
  const plain = (row: OrderRow) => trading.orders.find((o) => o.id === row.id)!
  const to = (view: 'ideas' | 'orders', asset?: string): Route => ({ module: 'trades', view, asset })

  /** Met dans le portefeuille ce qui a été exécuté et n'y est pas. */
  const added = (order: Order): Order => {
    const fills = toAdd(order)
    const { entries } = entriesOf(order, fills, book)
    // Un versement peut précéder les exécutions.
    const ids = onRecord(entries).slice(-fills.length)
    return { ...order, fills: order.fills.map((f) => (f.event ? f : { ...f, event: ids[fills.indexOf(f)] })) }
  }

  if (view === 'orders') {
    const order = trades.orders.find((o) => o.id === (of ?? action))
    if (action === 'new') {
      return <OrderForm key={open} book={book} idea={trades.open.find((i) => i.id === of && !i.order)} phone={phone} onSave={(next) => {
        const id = `order-${trading.orders.length + 1}`
        onChange({ ...trading, orders: [{ ...next, id }, ...trading.orders] })
        onDone(to('orders', id), t('trades.order_saved', { order: orderText(next, '').trim(), symbol: next.symbol }))
      }} />
    }
    if (action === 'fill' && order && (order.status === 'waiting' || order.status === 'partly_filled')) {
      return <FillForm key={open} book={book} order={order} accountName={accountName} phone={phone} onSave={(fill: Fill, add) => {
        const next = withFill(plain(order), fill)
        onChange(put(add ? added(next) : next))
        onDone(to('orders', order.id), t(add ? 'trades.fill_added' : 'trades.fill_saved', { symbol: order.symbol }))
      }} />
    }
    return <Orders orders={trades.orders} accountName={accountName} chosen={order} phone={phone}
      check={(o) => {
        const { problem, deposit } = entriesOf(o, toAdd(o), book)
        const account = accountName(o.account)
        if (problem) return { blocked: true, text: t(`add.error.${problem.code}` as Key, { account, n: quantity(problem.n) }) }
        return deposit ? { blocked: false, text: t('trades.deposit', { amount: `${num(deposit)} ${o.currency}`, account }) } : null
      }}
      onAdd={(o) => { onChange(put(added(plain(o)))); onDone(to('orders', o.id), t('trades.added', { symbol: o.symbol })) }}
      onCancel={(o) => { onChange(put({ ...plain(o), status: 'cancelled', done: book.last })); onDone(to('orders', o.id), t('trades.cancelled', { symbol: o.symbol })) }} />
  }

  const edited = action === 'edit' && idea?.status === 'waiting' && !idea.order ? idea : undefined
  if (action === 'new' || edited) {
    const save = (draft: IdeaDraft) => {
      const id = edited?.id ?? `idea-${trading.ideas.length + 1}`
      onChange({ ...trading, ideas: edited ? trading.ideas.map((i) => (i.id === id ? { ...i, ...draft } : i))
        : [{ ...draft, id, status: 'waiting', closed: null }, ...trading.ideas] })
      onDone(to('ideas', id), t('trades.idea_saved', { idea: `${sideName(draft.side)} ${draft.symbol}` }))
    }
    return <IdeaForm key={open} book={book} idea={edited} symbol={of} value={value} phone={phone} onSave={save}
      effectOf={(draft) => demo.effectOf({ ...draft, symbol: draft.symbol as Ticker })} />
  }
  const shown = { ...trades, names, accountName, chosen: idea, history, period, onPeriod: setPeriod, phone,
    onLesson: (id: string, lesson: string) => onChange({ ...trading, ideas: trading.ideas.map((i) => (i.id === id ? { ...i, lesson } : i)) }) }
  return action === 'closed' ? <ClosedIdeas {...shown} /> : <Ideas {...shown} />
}
