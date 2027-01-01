import { useRef, useState } from 'react'
import { day as date, num, percent, price as shown } from '../../format'
import { t } from '../../i18n'
import { href, route } from '../routes'
import { Entered } from './Entered'
import { Box } from './parts'
import type { Entered as Price, Position } from './types'
import { proposed, quantity, typed } from './values'

type Total = { value: number; positions: Position[] }
interface Props {
  /** Ce titre, compte par compte. */
  positions: Position[]
  accountName: (id: string) => string
  /** Dates possibles. */
  first: string
  last: string
  now: Total
  /** Le portefeuille avec ce prix. */
  preview: (price: Price) => Total
  onSave: (price: Price) => void
  phone: boolean
}

/** Saisir le prix d'un titre que rien ne cote. */
export function EnterPrice({ positions, accountName, first, last, now, preview, onSave, phone }: Props) {
  const [{ asset, symbol, name, currency, entered }] = positions
  const [text, setText] = useState(entered ? proposed(entered.price) : '')
  const [day, setDay] = useState(entered?.day ?? last)
  const [source, setSource] = useState(entered?.source ?? '')
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const value = typed(text)
  const wrong = value === null ? 'required' : value > 0 && value < 1e12 ? null : 'number'
  const wrongDay = day < first || day > last
  const price = wrong || wrongDay ? null : { price: value!, day, source: source.trim() || undefined }
  const after = price && preview(price)
  const own = after?.positions.filter((p) => p.asset === asset) ?? []
  const sum = (pick: (p: Position) => number | null) => own.reduce((total, p) => total + (pick(p) ?? 0), 0)
  const back = href({ ...route('portfolio'), asset })
  const rows = after && [
    [t('price.value_of', { symbol }), `${num(sum((p) => p.value))} EUR`],
    [t('portfolio.value'), `${num(now.value)} → ${num(after.value)} EUR`],
    [t('trades.weight_of', { name: symbol }), percent(sum((p) => p.weight), 1)],
  ]
  return (
    <>
      <div className="holding-head">
        {phone && <a className="back" href={back} aria-label={symbol}>←</a>}
        <h2>{t('price.title')}</h2>
        {!phone && <a className="back" href={back}>← {symbol}</a>}
      </div>
      <p className="note">{t('price.no_source')}</p>
      <div className="add-grid">
        <Box code="PRC" title={`${symbol} · ${name}`}>
          <form ref={form} noValidate onSubmit={(e) => {
            e.preventDefault()
            setSubmitted(true)
            if (price) onSave(price)
            else requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
          }}>
            <dl className="lines">
              {positions.map((p) => <div key={p.account}><dt>{t('price.held')}</dt><dd>{t('price.held_in', { n: quantity(p.quantity), account: accountName(p.account) })}</dd></div>)}
            </dl>
            <div className="entries">
              <Entered name={t('price.of_one', { currency })} error={wrong && (submitted || wrong !== 'required') ? t(`add.error.${wrong}`) : undefined}
                hint={entered && t('price.before', { price: `${shown(entered.price)} ${currency}` })}>
                {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />}
              </Entered>
              <Entered name={t('price.day')} error={wrongDay ? t('add.error.date', { first: date(first), last: date(last) }) : undefined}>
                {(props) => <input {...props} type="date" min={first} max={last} value={day} onChange={(e) => setDay(e.target.value)} />}
              </Entered>
              <Entered name={t('price.source')} wide>
                {(props) => <input {...props} autoComplete="off" maxLength={80} value={source} onChange={(e) => setSource(e.target.value)} />}
              </Entered>
            </div>
            <div className="add-actions">
              <button className="action main">{t('price.save')}</button>
              <a className="action" href={back}>{t('add.cancel')}</a>
            </div>
          </form>
        </Box>
        <Box code="EFF" title={t('add.effect')} className="effect">
          {rows ? <dl className="lines">{rows.map(([what, result]) => <div key={what}><dt>{what}</dt><dd>{result}</dd></div>)}</dl>
            : <p className="note">{t('add.fill')}</p>}
        </Box>
        <Box code="NOTE" title={t('price.good_to_know')}><p className="notice info">{t('price.note')}</p></Box>
      </div>
    </>
  )
}
