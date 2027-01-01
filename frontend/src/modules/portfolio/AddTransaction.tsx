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
type Texts = Record<'quantity' | 'fees' | 'amount' | 'tax', string>

const EMPTY: Texts = { quantity: '', fees: '', amount: '', tax: '' }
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
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  const onSecurity = ON_SECURITY.includes(kind)
  const trade = kind === 'buy' || kind === 'sell'
  // On ne vend, et on ne reçoit de dividendes, que de ce que l'on détient.
  const securities = kind === 'buy' ? book.securities
    : book.securities.filter((s) => book.accounts.some((a) => book.held(a.id, s.asset, book.last).then > 0))
  const security = onSecurity ? securities.find((s) => s.asset === asset) : undefined
  const accountId = chosenAccount ?? accountFor(book, kind, security?.asset ?? '', shown)
  const account = book.accounts.find((a) => a.id === accountId)!
  const close = security && day ? book.price(security.asset, day) : null
  const price = chosenPrice ?? (close === null ? '' : proposed(close))
  const { currency, errors, result } = review({
    kind, account: accountId, asset: security?.asset ?? '', currency: chosenCurrency ?? account.currency, day, price: typed(price),
    quantity: typed(texts.quantity), fees: typed(texts.fees), amount: typed(texts.amount), tax: typed(texts.tax),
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

  const save = (another: boolean) => {
    setSubmitted(true)
    if (!result) {
      // Après l'affichage des erreurs.
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
      return
    }
    const what = [t(`transaction.${kind}`), trade && quantity(typed(texts.quantity)!), security ? security.symbol : `${texts.amount} ${currency}`]
    const gone = result.held && !book.accounts.some((a) => a.id !== accountId && book.held(a.id, asset, book.last).then > 0) && !result.held[1]
    const then = another ? { ...HOLDINGS, add: initial } : security && !gone ? { ...HOLDINGS, asset: security.asset } : HOLDINGS
    onSave(result.entry, then, t('add.saved', { what: what.filter(Boolean).join(' ') }))
    setTexts(EMPTY)
    setPrice(null)
    setSubmitted(false)
  }

  const number = (field: keyof Texts, name: string, hint?: string) => (
    <Entered name={name} error={error(field)} hint={hint}>
      {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={texts[field]}
        onChange={(e) => setTexts({ ...texts, [field]: e.target.value })} />}
    </Entered>
  )
  const back = href(initial.asset ? { ...HOLDINGS, asset: initial.asset } : HOLDINGS)
  const backName = initial.asset ? book.securities.find((s) => s.asset === initial.asset)?.symbol : undefined
  const backLink = phone ? <a className="back" href={back} aria-label={backName ?? t('holding.back')}>←</a>
    : <a className="back" href={back}>← {backName ?? t('holding.back')}</a>
  const recent = book.recent(accountId)
  const lines: [name: string, value: string][] = !result ? [] : [
    ...(kind === 'deposit' || kind === 'withdrawal' ? []
      : [[t(result.total < 0 ? 'add.paid' : 'add.received'), `${num(Math.abs(result.total))} ${currency}`] as [string, string]]),
    ...(currency === 'EUR' ? [] : [[t('add.in_euros', { rate: num(result.rate, 4) }), `${num(Math.abs(result.totalEur))} EUR`] as [string, string]]),
    ...(kind === 'dividend' ? [[t('add.dividends'), `${signed(result.grossEur)} EUR`] as [string, string]] : []),
    [t('add.cash_in', { account: account.name, currency }), result.cash.map((v) => num(v)).join(' → ')],
    ...(result.held ? [[t('add.held_in', { symbol: security!.symbol, account: account.name }), result.held.map(quantity).join(' → ')] as [string, string]] : []),
  ]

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
              {KINDS.map((k) => (
                <button key={k} type="button" className={`action ${k === kind ? 'main' : ''}`} aria-pressed={k === kind}
                  onClick={() => { setKind(k); setAccount(null); setSubmitted(false) }}>
                  {t(`transaction.${k}`)}
                </button>
              ))}
            </div>
            <div className="entries">
              {onSecurity && (
                <Entered name={t('portfolio.security')} error={error('asset')} wide>
                  {(props) => (
                    <select {...props} value={security?.asset ?? ''}
                      onChange={(e) => { setAsset(e.target.value); setAccount(null); setPrice(null) }}>
                      <option value="" disabled>{t('add.choose')}</option>
                      {securities.map((s) => <option key={s.asset} value={s.asset}>{s.symbol} · {s.name}</option>)}
                    </select>
                  )}
                </Entered>
              )}
              <Entered name={t('scope.account')}>
                {(props) => (
                  <select {...props} value={accountId} onChange={(e) => { setAccount(e.target.value); setCurrency(null) }}>
                    {book.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </Entered>
              {!onSecurity && (
                <Entered name={t('add.currency')}>
                  {(props) => (
                    <select {...props} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                      {book.currencies.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  )}
                </Entered>
              )}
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
              {!onSecurity && number('amount', t('add.amount', { currency }))}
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
