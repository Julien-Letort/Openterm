import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { day as date, num } from '../../format'
import { t, type Key } from '../../i18n'
import { Entered } from '../portfolio/Entered'
import { Box } from '../portfolio/parts'
import { accountFor, type Book } from '../portfolio/transaction'
import { proposed, quantity, typed } from '../portfolio/values'
import { atPrice, ideaLink, orderLink, orderText, sideName } from './links'
import { BackTo, type AccountName } from './parts'
import { entriesOf, leftOf, ORDER_TYPES, toAdd, withFill, type Fill, type Idea, type Order, type OrderRow, type Side } from './trading'

const positive = (value: number | null) => value !== null && value > 0 && value < 1e12
const numberError = (value: number | null, submitted: boolean) =>
  positive(value) || (value === null && !submitted) ? undefined : t(value === null ? 'add.error.required' : 'add.error.number')

/** Envoie, ou montre le premier champ à corriger. */
function useSubmit() {
  const form = useRef<HTMLFormElement>(null)
  const [submitted, setSubmitted] = useState(false)
  const submit = (save: (() => void) | null) => (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    if (save) save()
    else requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
  }
  return { form, submitted, submit }
}
const Lines = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="lines">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
)

export type NewOrder = Omit<Order, 'id'>

/** Un ordre déjà passé chez le courtier, seul ou pour une idée. */
export function OrderForm({ book, idea, onSave, phone }: { book: Book; idea?: Idea; onSave: (order: NewOrder) => void; phone: boolean }) {
  const [side, setSide] = useState<Side>(idea?.side ?? 'buy')
  const [symbol, setSymbol] = useState(idea?.symbol ?? '')
  const [chosenAccount, setAccount] = useState<string | null>(idea?.account ?? null)
  const [type, setType] = useState<Order['type']>('limit')
  const [texts, setTexts] = useState({ quantity: idea ? quantity(idea.quantity) : '', price: idea ? proposed(idea.entry) : '' })
  const [placed, setPlaced] = useState(book.last)
  const { form, submitted, submit } = useSubmit()

  const priced = book.securities.filter((s) => book.price(s.asset, book.last) !== null)
  const securities = side === 'buy' ? priced : priced.filter((s) => book.accounts.some((a) => book.held(a.id, s.asset, book.last).then > 0))
  const security = securities.find((s) => s.symbol === symbol)
  const account = chosenAccount ?? accountFor(book, side, security?.asset ?? '', null)
  const accountName = book.accounts.find((a) => a.id === account)!.name
  const [n, limit] = [typed(texts.quantity), typed(texts.price)]
  const held = security ? book.held(account, security.asset, book.last).then : 0
  const wrongDay = placed < book.first || placed > book.last
  const tooMany = side === 'sell' && security && positive(n) && n! > held
  const currency = security?.currency ?? ''
  const valid = security && positive(n) && !tooMany && (type === 'market' || positive(limit)) && !wrongDay
  const at = type === 'market' ? security && book.price(security.asset, book.last) : limit
  const cash = security ? book.held(account, `cash:${currency}`, book.last).then : 0
  const sign = side === 'buy' ? 1 : -1
  const back = idea ? ideaLink(idea.id) : orderLink()
  return (
    <>
      <BackTo title={t('trades.order_title')} link={back} name={t(idea ? 'view.ideas' : 'view.orders')} phone={phone} />
      <p className="note own">{t('trades.only_follow')}</p>
      <div className="add-grid">
        <Box code="ORD" title={idea ? `${sideName(side)} ${symbol} · ${t('trades.from_idea')} · ${accountName}` : t('trades.your_order')}>
          <form ref={form} noValidate onSubmit={submit(valid ? () => onSave({
            idea: idea?.id, symbol, side, account, quantity: n!, type, limit: type === 'market' ? null : limit!, status: 'waiting', placed, done: null, fills: [],
          }) : null)}>
            {!idea && (
              <div className="kinds" role="group" aria-label={t('trades.col.side')}>
                {(['buy', 'sell'] as const).map((s) => (
                  <button key={s} type="button" className={`action ${s === side ? 'main' : ''}`} aria-pressed={s === side}
                    onClick={() => { setSide(s); setAccount(null) }}>{sideName(s)}</button>
                ))}
              </div>
            )}
            <div className="kinds" role="group" aria-label={t('trades.order_type')}>
              {ORDER_TYPES.map((o) => (
                <button key={o} type="button" className={`action ${o === type ? 'main' : ''}`} aria-pressed={o === type} onClick={() => setType(o)}>
                  {t(`trades.type.${o}`)}
                </button>
              ))}
            </div>
            <div className="entries">
              {!idea && <>
                <Entered name={t('portfolio.security')} error={!security && submitted ? t('add.error.required') : undefined}>
                  {(props) => (
                    <select {...props} value={security?.symbol ?? ''} onChange={(e) => { setSymbol(e.target.value); setAccount(null) }}>
                      {!security && <option value="" disabled>{t('add.choose')}</option>}
                      {securities.map((s) => <option key={s.asset} value={s.symbol}>{s.symbol} · {s.name}</option>)}
                    </select>
                  )}
                </Entered>
                <Entered name={t('scope.account')}>
                  {(props) => (
                    <select {...props} value={account} onChange={(e) => setAccount(e.target.value)}>
                      {book.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  )}
                </Entered>
              </>}
              <Entered name={t('portfolio.quantity')} error={tooMany ? t('add.error.held', { n: quantity(held), account: accountName }) : numberError(n, submitted)}>
                {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={texts.quantity} onChange={(e) => setTexts({ ...texts, quantity: e.target.value })} />}
              </Entered>
              {type !== 'market' && (
                <Entered name={t(type === 'limit' ? 'trades.limit_price' : 'trades.stop_price', { currency })} error={numberError(limit, submitted)}>
                  {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={texts.price} onChange={(e) => setTexts({ ...texts, price: e.target.value })} />}
                </Entered>
              )}
              <Entered name={t('trades.placed_day')} error={wrongDay ? t('add.error.date', { first: date(book.first), last: date(book.last) }) : undefined}>
                {(props) => <input {...props} type="date" min={book.first} max={book.last} value={placed} onChange={(e) => setPlaced(e.target.value)} />}
              </Entered>
            </div>
            <div className="add-actions">
              <button className="action main">{t('trades.save_order')}</button>
              <a className="action" href={back}>{t('add.cancel')}</a>
            </div>
          </form>
        </Box>
        <Box code="EFF" title={t('trades.if_filled')} className="effect">
          {valid ? (
            <>
              <Lines rows={[
                [t('trades.amount'), `${type === 'market' ? '≈ ' : ''}${num(n! * at!)} ${currency}`],
                [t('trades.cash_left', { account: accountName }), `${num(cash - sign * n! * at!)} ${currency}`],
                [t('trades.would_hold'), `${quantity(Number((held + sign * n!).toFixed(8)))} ${symbol}`],
              ]} />
              {cash - sign * n! * at! < 0 && <p className="notice"><b aria-hidden="true">!</b>{t('trades.no_cash')}</p>}
            </>
          ) : <p className="note">{t('trades.fill_order')}</p>}
        </Box>
        <Box code="NEXT" title={t('trades.then')}><p className="note">{t('trades.then_text')}</p></Box>
      </div>
    </>
  )
}

interface FillProps {
  book: Book
  order: OrderRow
  accountName: AccountName
  /** `add` : mettre aussi dans le portefeuille tout ce qui n'y est pas encore. */
  onSave: (fill: Fill, add: boolean) => void
  phone: boolean
}

/** Ce que le courtier dit avoir acheté ou vendu. */
export function FillForm({ book, order, accountName, onSave, phone }: FillProps) {
  const left = leftOf(order)
  const first = order.placed ?? book.first
  const [texts, setTexts] = useState({ quantity: quantity(left), price: order.limit === null ? '' : proposed(order.limit), fees: '' })
  const [day, setDay] = useState(book.last)
  const [add, setAdd] = useState(true)
  const { form, submitted, submit } = useSubmit()
  const [n, price, fees] = [typed(texts.quantity), typed(texts.price), typed(texts.fees) ?? 0]
  const errors: Partial<Record<keyof typeof texts | 'day', string>> = {
    quantity: numberError(n, submitted) ?? (positive(n) && n! > left ? t('trades.error.left', { n: quantity(left) }) : undefined),
    price: numberError(price, submitted),
    fees: fees >= 0 && fees < 1e12 ? undefined : t('add.error.number_or_zero'),
    day: day < first || day > book.last ? t('add.error.date', { first: date(first), last: date(book.last) }) : undefined,
  }
  const complete = positive(n) && positive(price) && !Object.values(errors).some(Boolean)
  const fill: Fill = { day, quantity: n ?? 0, price: price ?? 0, fees, event: null }
  const next = complete ? withFill(order, fill) : null
  const waiting = next ? toAdd(next) : []
  const earlier = toAdd(order).reduce((sum, f) => sum + f.quantity, 0)
  const total = waiting.reduce((sum, f) => sum + f.quantity, 0)
  const { problem, deposit } = next ? entriesOf(order, waiting, book) : { problem: null, deposit: 0 }
  const { currency } = order
  const asset = book.securities.find((s) => s.symbol === order.symbol)!.asset
  const now = book.held(order.account, asset, book.last).then
  const number = (field: keyof typeof texts, name: string, hint?: string) => (
    <Entered name={name} error={errors[field]} hint={hint}>
      {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={texts[field]} onChange={(e) => setTexts({ ...texts, [field]: e.target.value })} />}
    </Entered>
  )
  const done = next && next.fills.reduce((sum, f) => sum + f.quantity, 0)
  const paid = next && next.fills.reduce((sum, f) => sum + f.quantity * f.price, 0)
  const back = orderLink(order.id)
  return (
    <>
      <BackTo title={t('trades.record_fill')} link={back} name={t('view.orders')} phone={phone} />
      <p className="note own">{t('trades.fill_what')}</p>
      <div className="add-grid">
        <Box code="FILL" title={`${order.symbol} · ${orderText(order, currency)}`}>
          <Lines rows={[
            ...order.fills.map((f) => [`${date(f.day)} · ${t('order.filled')}`, atPrice(f.quantity, f.price, currency)] as [string, string]),
            [t('trades.still_waiting'), atPrice(left, order.limit, currency)],
          ]} />
          <form ref={form} noValidate onSubmit={submit(next && !(add && problem) ? () => onSave(fill, add) : null)}>
            <div className="entries">
              {number('quantity', t('trades.quantity_filled'), n === left ? t('trades.all_left') : undefined)}
              {number('price', t('holding.price_in', { currency }))}
              <Entered name={t('holding.date')} error={errors.day}>
                {(props) => <input {...props} type="date" min={first} max={book.last} value={day} onChange={(e) => setDay(e.target.value)} />}
              </Entered>
              {number('fees', t('add.fees', { currency }))}
            </div>
            <label className="tick">
              <input type="checkbox" checked={add} onChange={(e) => setAdd(e.target.checked)} />
              <span>{t('trades.add_now', { n: quantity(total || (n ?? 0) + earlier) })}
                {earlier > 0 && <small>{t('trades.includes', { n: quantity(earlier) })}</small>}</span>
            </label>
            {add && problem && (
              <p className="notice"><b aria-hidden="true">!</b><span>{t(`add.error.${problem.code}` as Key, {
                n: problem.code.startsWith('cash') ? num(problem.n) : quantity(problem.n), currency, account: accountName(order.account) })}</span></p>
            )}
            {add && deposit > 0 && <p className="notice info">{t('trades.deposit', { amount: `${num(deposit)} ${currency}`, account: accountName(order.account) })}</p>}
            <div className="add-actions">
              <button className="action main">{t('trades.save_fill')}</button>
              <a className="action" href={back}>{t('add.cancel')}</a>
            </div>
          </form>
        </Box>
        <Box code="EFF" title={t('add.effect')} className="effect">
          {next ? <Lines rows={[
            [t('trades.col.order'), `${t('trades.n_of', { n: quantity(done!), all: quantity(order.quantity) })}`],
            [t('trades.average'), `${num(paid! / done!, 3)} ${currency}`],
            [t('trades.total'), `${num(paid)} ${currency}`],
            ...(add && !problem ? [[t('add.held_in', { symbol: order.symbol, account: accountName(order.account) }),
              `${quantity(now)} → ${quantity(Number((now + (order.side === 'buy' ? 1 : -1) * total).toFixed(8)))}`] as [string, string]] : []),
          ]} /> : <p className="note">{t('trades.fill_order')}</p>}
        </Box>
      </div>
    </>
  )
}
