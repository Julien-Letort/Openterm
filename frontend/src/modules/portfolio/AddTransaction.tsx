import { useId, useRef, useState, type ReactNode } from 'react'
import { day as date, num, signed } from '../../format'
import { label, t } from '../../i18n'
import { href, route, type Route } from '../routes'
import { Box } from './parts'
import { accountFor, KINDS, ON_SECURITY, review, type Book, type Entry, type Field, type Kind } from './transaction'
import { proposed, quantity, typed } from './values'

interface Props {
  book: Book
  initial: { kind: Kind; asset?: string }
  /** Compte affiché, proposé d'abord. */
  account: string | null
  /** `then` : où aller ensuite. `text` : ce qui a été enregistré. */
  onSave: (entry: Entry, then: Route, text: string) => void
  phone: boolean
}
type Texts = Record<'quantity' | 'fees' | 'amount' | 'tax' | 'each', string>

const EMPTY: Texts = { quantity: '', fees: '', amount: '', tax: '', each: '1' }
/** Les plus courantes, seules visibles d'abord sur un téléphone. */
const COMMON: readonly Kind[] = ['buy', 'sell', 'dividend', 'deposit', 'withdrawal']
const HOLDINGS = route('portfolio')

/** Un champ, son nom, et dessous une aide ou ce qui ne va pas. */
function Entered({ name, hint, error, wide, children }: {
  name: string; hint?: ReactNode; error?: string; wide?: boolean
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  const note = error ?? hint
  return (
    <div className={`entry ${wide ? 'wide' : ''}`}>
      <label htmlFor={id}>{name}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined })}
      {note && <small id={`${id}-note`} className={error ? 'wrong' : ''}>{error && <span aria-hidden="true">⚠ </span>}{note}</small>}
    </div>
  )
}

export function AddTransaction({ book, initial, account: shown, onSave, phone }: Props) {
  const [kind, setKind] = useState(initial.kind)
  const [asset, setAsset] = useState(initial.asset ?? '')
  const [day, setDay] = useState(book.last)
  const [texts, setTexts] = useState(EMPTY)
  // null : la valeur proposée, qui suit le titre et la date.
  const [chosenAccount, setAccount] = useState<string | null>(null)
  const [chosenCurrency, setCurrency] = useState<string | null>(null)
  const [chosenPrice, setPrice] = useState<string | null>(null)
  const [chosenTo, setTo] = useState<string | null>(null)
  const [chosenReceived, setReceived] = useState<string | null>(null)
  const [chosenValue, setValue] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  const onSecurity = ON_SECURITY.includes(kind)
  const trade = kind === 'buy' || kind === 'sell'
  const cashOnly = kind === 'transfer' || kind === 'exchange'
  const crypto = book.securities.filter((s) => s.type === 'crypto')
  // On ne vend, on ne donne, et on ne reçoit de dividendes, que de ce que l'on détient.
  const securities = kind === 'buy' ? book.securities
    : (kind === 'swap' ? crypto : book.securities).filter((s) => (kind !== 'split' || !book.splittable || book.splittable.includes(s.asset))
      && book.accounts.some((a) => book.held(a.id, s.asset, book.last).then > 0))
  const security = onSecurity ? (securities.find((s) => s.asset === asset) ?? (securities.length === 1 ? securities[0] : undefined)) : undefined
  const accountId = chosenAccount ?? accountFor(book, kind, security?.asset ?? '', shown)
  const account = book.accounts.find((a) => a.id === accountId)!
  /** Une monnaie que le compte contient, pour ne pas proposer de donner ce qu'il n'a pas. */
  const has = (currency: string) => book.held(accountId, `cash:${currency}`, book.last).then > 0
  const from = chosenCurrency ?? [account.currency, ...book.currencies].find(has) ?? account.currency
  /** L'autre côté ne peut pas être le même que le premier. */
  const others: { id: string; name: string }[] = kind === 'transfer' ? book.accounts.filter((a) => a.id !== accountId)
    : kind === 'exchange' ? book.currencies.filter((c) => c !== from).map((c) => ({ id: c, name: c }))
      : kind === 'swap' ? crypto.filter((s) => s.asset !== security?.asset).map((s) => ({ id: s.asset, name: `${s.symbol} · ${s.name}` })) : []
  const to = others.find((o) => o.id === chosenTo)?.id ?? others[0]?.id ?? ''
  const close = security && day ? book.price(security.asset, day) : null
  const price = chosenPrice ?? (close === null ? '' : proposed(close))
  const gave = typed(kind === 'swap' ? texts.quantity : texts.amount) ?? 0
  const rate = (currency: string) => (day ? book.rate(currency, day) : 0)
  const offer = (value: number) => (value > 0 && Number.isFinite(value) ? proposed(Math.round(value * 100) / 100) : '')
  const received = chosenReceived ?? (kind === 'exchange' ? offer((gave * rate(from)) / rate(to)) : '')
  const value = chosenValue ?? (security && close !== null ? offer(gave * close * rate(security.currency)) : '')
  const { currency, errors, result } = review({
    kind, account: accountId, asset: security?.asset ?? '', currency: from, day, price: typed(price), to,
    quantity: typed(texts.quantity), fees: typed(texts.fees), amount: typed(texts.amount), tax: typed(texts.tax),
    received: typed(received), each: typed(texts.each), value: typed(value),
  }, book)

  // Un champ vide n'est une erreur qu'une fois la saisie envoyée.
  const error = (field: Field) => {
    const found = errors[field]
    if (!found || (found.code === 'required' && !submitted)) return undefined
    const n = found.n ?? 0
    return t(`add.error.${found.code}`, { first: date(book.first), last: date(book.last), account: account.name, currency,
      n: found.code.startsWith('cash') ? num(n) : quantity(n) })
  }
  const wrong = (Object.keys(errors) as Field[]).some(error)

  const choose = (next: Kind) => {
    setKind(next)
    setAccount(null)
    setTo(null)
    setReceived(null)
    setValue(null)
    setMore(false)
    setSubmitted(false)
  }
  const save = (another: boolean) => {
    setSubmitted(true)
    if (!result) {
      // Après l'affichage des erreurs.
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
      return
    }
    const symbolOf = (id: string) => book.securities.find((s) => s.asset === id)?.symbol ?? id
    const what = kind === 'exchange' ? `${texts.amount} ${currency} → ${received} ${to}`
      : kind === 'swap' ? `${texts.quantity} ${security!.symbol} → ${received} ${symbolOf(to)}`
        : kind === 'split' ? security!.symbol
          : trade ? `${quantity(typed(texts.quantity)!)} ${security!.symbol}` : security?.symbol ?? `${texts.amount} ${currency}`
    // Après un échange, on montre ce que l'on a reçu ; un titre entièrement vendu n'a plus d'écran.
    const shownNext = kind === 'swap' ? to : security?.asset
    const left = result.changes.find((c) => c.asset === shownNext)?.after
    const gone = left === 0 && !book.accounts.some((a) => a.id !== accountId && book.held(a.id, shownNext!, book.last).then > 0)
    const then = another ? { ...HOLDINGS, add: initial } : shownNext && !gone ? { ...HOLDINGS, asset: shownNext } : HOLDINGS
    onSave(result.entry, then, t('add.saved', { what: `${t(`transaction.${kind}`)} ${what}` }))
    setTexts(EMPTY)
    setPrice(null)
    setReceived(null)
    setValue(null)
    setSubmitted(false)
  }

  const number = (field: keyof Texts, name: string, hint?: string) => (
    <Entered name={name} error={error(field)} hint={hint}>
      {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={texts[field]}
        onChange={(e) => setTexts({ ...texts, [field]: e.target.value })} />}
    </Entered>
  )
  /** Un champ dont la valeur peut être proposée. */
  const open = (field: 'received' | 'value', name: string, text: string, set: (text: string) => void, hint?: ReactNode) => (
    <Entered name={name} error={error(field)} hint={hint} wide={field === 'value'}>
      {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={text} onChange={(e) => set(e.target.value)} />}
    </Entered>
  )
  const select = (props: object, chosen: string, all: { id: string; name: string }[], set: (id: string) => void) => (
    <select {...props} value={chosen} onChange={(e) => set(e.target.value)}>
      {!chosen && <option value="" disabled>{t('add.choose')}</option>}
      {all.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  )
  const choice = (name: 'add.to_account' | 'add.currency_got' | 'add.crypto_got') => (
    <Entered name={t(name)}>{(props) => select(props, to, others, setTo)}</Entered>
  )
  const money = (name: string) => (
    <Entered name={name}>{(props) => select(props, from, book.currencies.map((c) => ({ id: c, name: c })), setCurrency)}</Entered>
  )
  const back = href(initial.asset ? { ...HOLDINGS, asset: initial.asset } : HOLDINGS)
  const backName = initial.asset ? book.securities.find((s) => s.asset === initial.asset)?.symbol : undefined
  const backLink = phone ? <a className="back" href={back} aria-label={backName ?? t('holding.back')}>←</a>
    : <a className="back" href={back}>← {backName ?? t('holding.back')}</a>
  const recent = book.recent(accountId)
  const lines: [name: string, value: string][] = []
  if (result) {
    const { total, totalEur, grossEur } = result
    if (!cashOnly && !['deposit', 'withdrawal', 'split', 'swap'].includes(kind)) {
      lines.push([t(total < 0 ? 'add.paid' : 'add.received'), `${num(Math.abs(total))} ${currency}`])
    }
    if (currency !== 'EUR' && kind !== 'exchange' && kind !== 'swap') {
      lines.push([t('add.in_euros', { rate: num(result.rate, 4) }), `${num(Math.abs(totalEur))} EUR`])
    }
    if (kind === 'dividend') lines.push([t('add.dividends'), `${signed(grossEur)} EUR`])
    if (kind === 'exchange') {
      // Toujours pour une unité de la monnaie étrangère : « 1 USD = 0,9195 EUR ».
      const [unit, other, n] = currency === 'EUR' ? [to, currency, gave / typed(received)!] : [currency, to, typed(received)! / gave]
      lines.push([t('add.your_rate'), `1 ${unit} = ${num(n, 4)} ${other}`])
    }
    for (const { asset: what, account: where, before, after } of result.changes) {
      const name = book.accounts.find((a) => a.id === where)!.name
      lines.push(what.startsWith('cash:')
        ? [t('add.cash_in', { account: name, currency: what.slice(5) }), `${num(before)} → ${num(after)}`]
        : [t('add.held_in', { symbol: book.securities.find((s) => s.asset === what)!.symbol, account: name }), `${quantity(before)} → ${quantity(after)}`])
    }
    if (kind === 'split') {
      const ratio = typed(received)! / typed(texts.each)!
      lines.push([t('add.average_cost'), t(ratio > 1 ? 'add.divided' : 'add.multiplied', { n: quantity(ratio > 1 ? ratio : 1 / ratio) })],
        [t('add.total_cost'), t('add.unchanged')])
    }
  }
  const kinds = phone && !more ? [...(COMMON.includes(kind) ? [] : [kind]), ...COMMON] : KINDS
  const note = kind === 'split' ? t('add.split_note') : kind === 'swap' ? t('add.swap_note') : null

  return (
    <>
      <div className="holding-head">
        {phone && backLink}
        <h2>{t('add.title')}</h2>
        {!phone && backLink}
      </div>
      <div className="add-grid">
        <Box code="ADD" title={t('add.transaction')}>
          <form ref={form} noValidate onSubmit={(e) => { e.preventDefault(); save(false) }}>
            <div className="kinds" role="group" aria-label={t('holding.type')}>
              {kinds.map((k) => (
                <button key={k} type="button" className={`action ${k === kind ? 'main' : ''}`} aria-pressed={k === kind}
                  onClick={() => choose(k)}>
                  {t(`transaction.${k}`)}
                </button>
              ))}
              {phone && (
                <button type="button" className="action" aria-expanded={more} onClick={() => setMore(!more)}>
                  {t(more ? 'add.fewer' : 'add.more')} <span aria-hidden="true">{more ? '▴' : '▾'}</span>
                </button>
              )}
            </div>
            <div className="entries">
              {onSecurity && kind !== 'swap' && (
                <Entered name={t('portfolio.security')} error={error('asset')} hint={kind === 'split' && book.splitNote} wide>
                  {(props) => select(props, security?.asset ?? '', securities.map((s) => ({ id: s.asset, name: `${s.symbol} · ${s.name}` })),
                    (id) => { setAsset(id); setAccount(null); setPrice(null) })}
                </Entered>
              )}
              <Entered name={t(kind === 'transfer' ? 'add.from_account' : 'scope.account')}>
                {(props) => select(props, accountId, book.accounts, (id) => { setAccount(id); setCurrency(null) })}
              </Entered>
              {kind === 'transfer' && choice('add.to_account')}
              {!onSecurity && kind !== 'exchange' && money(t('add.currency'))}
              <Entered name={t(kind === 'dividend' ? 'add.paid_on' : 'holding.date')} error={error('day')}>
                {(props) => <input {...props} type="date" min={book.first} max={book.last} value={day} onChange={(e) => setDay(e.target.value)} />}
              </Entered>
              {trade && number('quantity', t('add.quantity'))}
              {trade && (
                <Entered name={t('holding.price_in', { currency })} error={error('price')}
                  hint={chosenPrice === null && close !== null && t('add.close')}>
                  {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value)} />}
                </Entered>
              )}
              {trade && number('fees', t('add.fees', { currency }))}
              {kind === 'dividend' && number('amount', t('add.gross', { currency }),
                security && !errors.day ? t('add.held', { n: quantity(book.held(accountId, asset, day).then) }) : undefined)}
              {kind === 'dividend' && number('tax', t('add.tax', { currency }), t('add.tax_note'))}
              {!onSecurity && kind !== 'exchange' && number('amount', t('add.amount', { currency }))}
              {kind === 'exchange' && <>
                {number('amount', t('add.gave'))}
                {money(t('add.currency_gave'))}
                {open('received', t('add.got'), received, setReceived,
                  chosenReceived === null && received && t('add.day_rate'))}
                {choice('add.currency_got')}
              </>}
              {kind === 'split' && <>
                {open('received', t('add.split_new'), received, setReceived)}
                {number('each', t('add.split_old'))}
              </>}
              {kind === 'swap' && <>
                {number('quantity', t('add.gave'))}
                <Entered name={t('add.crypto_gave')} error={error('asset')}
                  hint={security && !errors.day && t('add.held', { n: quantity(book.held(accountId, security.asset, day).then) })}>
                  {(props) => select(props, security?.asset ?? '', securities.map((s) => ({ id: s.asset, name: `${s.symbol} · ${s.name}` })),
                    (id) => { setAsset(id); setAccount(null); setValue(null) })}
                </Entered>
                {open('received', t('add.got'), received, setReceived, t('add.after_fees'))}
                {choice('add.crypto_got')}
                {open('value', t('add.value'), value, setValue, chosenValue === null && value && close !== null
                  && `${texts.quantity.trim()} × ${num(close)} ${currency}${currency === 'EUR' ? '' : ` × ${num(rate(currency), 6)}`}`)}
              </>}
            </div>
            <div className="add-actions">
              <button className="action main">{t('add.save')}</button>
              <button type="button" className="action" onClick={() => save(true)}>{t('add.save_another')}</button>
              <a className="action" href={back}>{t('add.cancel')}</a>
            </div>
          </form>
        </Box>
        <Box code="EFF" title={t('add.effect')} className="effect">
          {result ? (
            <dl className="lines">
              {lines.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
            </dl>
          ) : <p className={wrong ? 'notice' : 'note'}>{wrong && <b aria-hidden="true">!</b>}{t(wrong ? 'add.correct' : 'add.fill')}</p>}
        </Box>
        {note && (
          <Box code="NOTE" title={t('add.good_to_know')}>
            <p className={`notice ${kind === 'split' ? 'info' : ''}`}>{kind === 'swap' && <b aria-hidden="true">!</b>}<span>{note}</span></p>
          </Box>
        )}
        {recent.length > 0 && (
          <Box code="LAST" title={t('add.last', { account: account.name })} className="recent">
            <table className="figures">
              <thead>
                <tr>
                  <th scope="col">{t('holding.date')}</th>
                  <th scope="col">{t('holding.type')}</th>
                  <th scope="col">{t('portfolio.security')}</th>
                  <th scope="col">{t('portfolio.quantity')}</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((tx) => (
                  <tr key={tx.id}>
                    <th scope="row">{date(tx.day)}</th>
                    <td>{label(`transaction.${tx.kind}`, tx.kind)}</td>
                    <td>{tx.symbol}</td>
                    <td>{tx.quantity === null ? '—' : quantity(tx.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Box>
        )}
      </div>
    </>
  )
}
