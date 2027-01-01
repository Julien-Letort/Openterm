import { useRef, useState } from 'react'
import { num, percent, price as shownPrice } from '../../format'
import { t, type Key } from '../../i18n'
import { Entered } from '../portfolio/Entered'
import { Box } from '../portfolio/parts'
import { accountFor, type Book } from '../portfolio/transaction'
import { proposed, quantity, typed } from '../portfolio/values'
import { ideaLink } from './links'
import { BackTo, EffectLines } from './parts'
import { planErrors, sizeFor, type Effect, type Idea, type Side } from './trading'

export type IdeaDraft = Omit<Idea, 'id' | 'status' | 'closed' | 'lesson'>
interface Props {
  book: Book
  /** Idée à modifier. */
  idea?: Idea
  symbol?: string
  /** Valeur du portefeuille, en euros. */
  value: number
  effectOf: (draft: IdeaDraft) => Effect
  onSave: (draft: IdeaDraft) => void
  phone: boolean
}
const text = (value: number | undefined) => (value === undefined ? '' : proposed(value))

/** Une idée : pourquoi, à quel prix, et combien on accepte de perdre. */
export function IdeaForm({ book, idea, symbol: asked, value, effectOf, onSave, phone }: Props) {
  const [side, setSide] = useState<Side>(idea?.side ?? 'buy')
  const [symbol, setSymbol] = useState(idea?.symbol ?? asked ?? '')
  const [texts, setTexts] = useState({ entry: text(idea?.entry), stop: text(idea?.stop), target: text(idea?.target), risk: '' })
  const [chosenQuantity, setQuantity] = useState<string | null>(idea ? quantity(idea.quantity) : null)
  const [chosenAccount, setAccount] = useState<string | null>(idea?.account ?? null)
  const [reason, setReason] = useState(idea?.reason ?? '')
  const [wrongIf, setWrongIf] = useState(idea?.wrongIf ?? '')
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  const priced = book.securities.filter((s) => book.price(s.asset, book.last) !== null)
  const securities = side === 'buy' ? priced : priced.filter((s) => book.accounts.some((a) => book.held(a.id, s.asset, book.last).then > 0))
  const security = securities.find((s) => s.symbol === symbol)
  const account = chosenAccount ?? accountFor(book, side, security?.asset ?? '', null)
  const accountName = book.accounts.find((a) => a.id === account)!.name
  const held = security ? book.held(account, security.asset, book.last).then : 0
  const rate = security ? book.rate(security.currency, book.last) : 1
  const [entry, stop, target, risk] = [texts.entry, texts.stop, texts.target, texts.risk].map(typed)
  const size = side === 'buy' ? sizeFor(risk, entry, stop, rate) : null
  const quantityText = chosenQuantity ?? (size === null ? '' : quantity(size))
  const plan = { side, entry, stop: side === 'buy' ? stop : null, target: side === 'buy' ? target : null, quantity: typed(quantityText) }
  const errors = planErrors(plan, held)
  const valid = security && !Object.keys(errors).length
  const draft: IdeaDraft | null = valid ? {
    symbol, side, account, entry: entry!, quantity: plan.quantity!, stop: plan.stop ?? undefined, target: plan.target ?? undefined,
    reason: reason.trim() || undefined, wrongIf: wrongIf.trim() || undefined } : null

  const error = (field: keyof typeof errors) => {
    const code = errors[field]
    if (!code || (code === 'required' && !submitted)) return undefined
    const key: Key = code === 'stop' || code === 'target' ? `trades.error.${code}` : `add.error.${code}`
    return t(key, { n: quantity(held), account: accountName })
  }
  const number = (field: keyof typeof texts, name: string, hint?: string) => (
    <Entered name={name} hint={hint} error={field === 'risk' ? undefined : error(field)}>
      {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={texts[field]} onChange={(e) => setTexts({ ...texts, [field]: e.target.value })} />}
    </Entered>
  )
  const area = (name: string, content: string, set: (text: string) => void) => (
    <Entered name={name} wide>{(props) => <textarea {...props} rows={2} maxLength={300} value={content} onChange={(e) => set(e.target.value)} />}</Entered>
  )
  const now = security ? book.price(security.asset, book.last) : null
  const back = ideaLink(idea?.id)
  return (
    <>
      <BackTo title={t(idea ? 'trades.edit_idea' : 'trades.new_idea')} link={back} name={t('view.ideas')} phone={phone} />
      <p className="note own">{t('trades.own_idea')}</p>
      <div className="add-grid">
        <Box code="IDEA" title={t('trades.your_plan')}>
          <form ref={form} noValidate onSubmit={(e) => {
            e.preventDefault()
            setSubmitted(true)
            if (draft) onSave(draft)
            else requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
          }}>
            <div className="kinds" role="group" aria-label={t('trades.col.side')}>
              {(['buy', 'sell'] as const).map((s) => (
                <button key={s} type="button" className={`action ${s === side ? 'main' : ''}`} aria-pressed={s === side}
                  onClick={() => { setSide(s); setAccount(null) }}>{t(`transaction.${s}`)}</button>
              ))}
            </div>
            <div className="entries">
              <Entered name={t('portfolio.security')} wide error={!security && submitted ? t('add.error.required') : undefined}
                hint={now !== null && `${t('idea.now')} ${shownPrice(now)} ${security!.currency}`}>
                {(props) => (
                  <select {...props} value={security?.symbol ?? ''} onChange={(e) => { setSymbol(e.target.value); setAccount(null) }}>
                    {!security && <option value="" disabled>{t('add.choose')}</option>}
                    {securities.map((s) => <option key={s.asset} value={s.symbol}>{s.symbol} · {s.name}</option>)}
                  </select>
                )}
              </Entered>
              {area(t('trades.why'), reason, setReason)}
              {area(t('trades.what_wrong'), wrongIf, setWrongIf)}
              {number('entry', t('idea.entry'))}
              {side === 'buy' && number('stop', t('idea.stop'), t('trades.stop_hint'))}
              {side === 'buy' && number('target', t('idea.target'))}
              {side === 'buy' && number('risk', t('trades.risk'), risk && risk > 0 ? t('trades.of_portfolio', { pct: percent((risk / value) * 100) }) : undefined)}
              <Entered name={t('portfolio.quantity')} error={error('quantity')}
                hint={side === 'sell' ? security && t('add.held', { n: quantity(held) })
                  : chosenQuantity === null && size !== null && t('trades.size', { risk: num(risk, 0), each: num((entry! - stop!) * rate) })}>
                {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={quantityText} onChange={(e) => setQuantity(e.target.value || null)} />}
              </Entered>
              <Entered name={t('scope.account')}>
                {(props) => (
                  <select {...props} value={account} onChange={(e) => setAccount(e.target.value)}>
                    {book.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </Entered>
            </div>
            <div className="add-actions">
              <button className="action main">{t('trades.save_idea')}</button>
              <a className="action" href={back}>{t('add.cancel')}</a>
            </div>
          </form>
        </Box>
        <Box code="EFF" title={t('trades.if_you_do')} className="effect">
          {draft ? <EffectLines effect={effectOf(draft)} name={symbol} account={accountName} /> : <p className="note">{t('trades.fill_idea')}</p>}
        </Box>
      </div>
    </>
  )
}
