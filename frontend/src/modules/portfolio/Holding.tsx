import type { ReactNode } from 'react'
import { day, num, pct, percent, price, tone } from '../../format'
import { label, t } from '../../i18n'
import { href, route } from '../routes'
import { COLORS } from './colors'
import { holding, type Held } from './holding'
import { LineChart } from './LineChart'
import { Box, Headline, Name, NoPrice, Signed } from './parts'
import type { Account, Idea, Portfolio, Transaction, Unit } from './types'
import { amount, quantity } from './values'

interface Props {
  portfolio: Portfolio
  asset: string
  /** Clôtures d'un an ; null pour un titre sans cours. */
  history: { days: string[]; closes: number[] } | null
  transactions: Transaction[]
  ideas: Idea[]
  news: { title: string; note: string }[]
  accounts: Account[]
  unit: Unit
  phone: boolean
}

const BACK = href(route('portfolio'))
const kindOf = ({ kind }: Transaction) => label(`transaction.${kind}`, kind)
/** Le type dit si l'on a reçu ou donné, sauf pour une division et un échange. */
const moved = ({ kind, quantity: n }: Transaction) => n === null ? '—'
  : (kind === 'split' || kind === 'swap') ? `${n > 0 ? '+' : '−'}${quantity(Math.abs(n))}` : quantity(Math.abs(n))
/** Un prix de six chiffres ne tient pas au bout d'une courbe avec ses décimales. */
const end = (value: number) => (value < 10_000 ? price(value) : num(value, 0))

function Origin({ gain, sold, unit }: { gain: Held['gain']; sold: number; unit: Unit }) {
  if (!gain) return <p>—</p>
  const lines = [
    { name: t('pnl.price_moved'), value: gain.price },
    // Un titre coté en euros n'a pas d'effet du change, et tous n'ont pas été vendus.
    ...[{ name: t('pnl.currency_moved'), value: gain.currency },
      { name: t('holding.realised_on', { n: quantity(sold) }), value: gain.realised },
      { name: t('pnl.dividends'), value: gain.dividends }].filter((line) => line.value),
  ]
  return (
    <dl className="lines">
      {lines.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd><Signed value={value} unit={unit} /></dd></div>)}
      <div className="strong">
        <dt>{t('holding.total_in', { currency: unit.currency })}</dt><dd><Signed value={gain.total} unit={unit} /></dd>
      </div>
    </dl>
  )
}

/** Où en est le cours entre le stop et l'objectif. */
function IdeaRange({ stop, target, entry, price: now }: Idea) {
  if (stop === undefined || target === undefined) return null
  const at = (value: number) => `${Math.min(Math.max((value - stop) / (target - stop), 0), 1) * 100}%`
  const points = [['stop', stop], ['entry', entry], ['target', target]] as const
  return (
    <div className="idea-range">
      <div className="idea-track" role="img" aria-label={`${t('idea.now')} ${price(now)}`}>
        <i className="idea-entry" style={{ left: at(entry) }} />
        <i className="idea-now" style={{ left: at(now) }} />
      </div>
      <p>{points.map(([code, value]) => <span key={code}>{t(`idea.${code}`)} <b>{price(value)}</b></span>)}</p>
    </div>
  )
}

const IdeaCard = ({ idea }: { idea: Idea }) => (
  <div className="idea">
    <p><span>{idea.reason}</span> <b className="status">{label(`idea.${idea.status}`, idea.status)}</b></p>
    <IdeaRange {...idea} />
  </div>
)

function Transactions({ all, currency, accounts, phone }:
  { all: Transaction[]; currency: string; accounts: Account[]; phone: boolean }) {
  const foreign = currency !== 'EUR'
  // Le compte n'est utile que s'il y en a plusieurs.
  const several = new Set(all.map((tx) => tx.account)).size > 1
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? id
  const notes = (
    <>
      <p className="note">{t('holding.before_fees')}{foreign && !phone && ` ${t('holding.rate_note', { currency })}`}</p>
      {all.filter((tx) => tx.rateMissing).map((tx) => (
        <p key={tx.id} className="note"><b className="no-price" aria-hidden="true">!</b> {t('holding.rate_missing', { day: day(tx.day) })}</p>
      ))}
    </>
  )
  const euros = (tx: Transaction) => tx.amountEur === null ? '—' : <Signed value={tx.amountEur} unit={{ currency: 'EUR', rate: 1 }} />
  if (phone) {
    return (
      <>
        <ul className="holding-list">
          {all.map((tx) => (
            <li key={tx.id} className="list-row">
              <b>{kindOf(tx)} {tx.quantity !== null && moved(tx)}</b>
              <span>{tx.price !== null ? `${price(tx.price)} ${tx.currency}` : foreign && tx.amount !== null && `${num(tx.amount)} ${tx.currency}`}</span>
              <small>{day(tx.day)}{several && ` · ${nameOf(tx.account)}`}</small>
              <small>{tx.rateMissing && <b className="no-price" aria-hidden="true">!</b>} {euros(tx)}{tx.amountEur !== null && ' EUR'}</small>
            </li>
          ))}
        </ul>
        {notes}
      </>
    )
  }
  return (
    <>
      <div className="scroll-x">
        <table className="figures">
          <thead>
            <tr>
              <th scope="col">{t('holding.date')}</th>
              <th scope="col">{t('holding.type')}</th>
              {several && <th scope="col">{t('scope.account')}</th>}
              <th scope="col">{t('portfolio.quantity')}</th>
              <th scope="col">{t('holding.price_in', { currency })}</th>
              {foreign && <th scope="col">{t('holding.rate')}</th>}
              <th scope="col">{t('holding.amount_in', { currency: 'EUR' })}</th>
            </tr>
          </thead>
          <tbody>
            {all.map((tx) => (
              <tr key={tx.id}>
                <th scope="row">{day(tx.day)}</th>
                <td>{kindOf(tx)}</td>
                {several && <td>{nameOf(tx.account)}</td>}
                <td>{moved(tx)}</td>
                <td>{price(tx.price)}</td>
                {foreign && <td>{tx.rateMissing && <b className="no-price" aria-hidden="true">!</b>} {num(tx.rate, 4)}</td>}
                <td>{euros(tx)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {notes}
    </>
  )
}

/** Un titre détenu : sa valeur, d'où vient son gain, et ses opérations. */
export function Holding({ portfolio, asset, history, transactions, ideas, news, accounts, unit, phone }: Props) {
  const held = holding(portfolio, asset)
  const back = <a className="back" href={BACK} aria-label={t('holding.back')}>←{!phone && ` ${t('holding.back')}`}</a>
  if (!held) return <><p>{back}</p><p>{t('holding.absent')}</p></>

  const add = <a className="action main" href={href({ ...route('portfolio'), add: { kind: 'buy', asset } })}>+ {t('add.button')}</a>
  const chartLink = history && (
    <a className="action" href={href({ module: 'markets', view: 'chart', asset: held.symbol })}>{t('holding.open_chart')}</a>
  )
  const { symbol, currency, averageCost, value, dayPct, gain } = held
  const sold = transactions.reduce((sum, tx) => (tx.kind === 'sell' || tx.kind === 'swap' ? sum + Math.max(-(tx.quantity ?? 0), 0) : sum), 0)
  const cost = `${price(averageCost)} ${currency}`
  const size = held.price === null ? `${t('portfolio.quantity')} ${quantity(held.quantity)}` : `${quantity(held.quantity)} × ${price(held.price)} ${currency}`
  const title = <h2><Name of={{ ...held, type: 'security' }} /></h2>
  const noPrice = value === null && (
    <p className="notice"><b aria-hidden="true">!</b><span>{t('holding.no_price', { symbol })}</span></p>
  )
  const chart = history && (
    <LineChart days={history.days} tick={quantity} read={(v) => `${price(v)} ${currency}`} lines={[
      { name: t('holding.price_in', { currency }), color: COLORS[0], values: history.closes, end: end(history.closes.at(-1)!) },
      { name: t('holding.your_cost'), color: '#9a9a9a', values: history.days.map(() => averageCost), dash: true, end: end(averageCost) },
    ]} />
  )
  const origin = <Origin gain={gain} sold={sold} unit={unit} />
  const list = <Transactions all={transactions} currency={currency} accounts={accounts} phone={phone} />

  if (phone) {
    return (
      <>
        <div className="holding-head">{back}{title}</div>
        <Headline title={t('portfolio.value_line')} value={amount(value, unit)} unit={unit}>
          {size}
          {dayPct !== null && <> · <span className={tone(dayPct)}>{pct(dayPct)}</span> {t('portfolio.today')}</>}
        </Headline>
        {noPrice}
        {chart}
        {gain ? <Box code="PNL" title={t('holding.origin')}>{origin}</Box>
          : <p>{t('holding.average_cost')} {cost}</p>}
        <Box code="TX" title={t('holding.transactions')}>{list}</Box>
        {ideas.map((idea) => <Box key={idea.id} code="IDEA" title={t('holding.idea')}><IdeaCard idea={idea} /></Box>)}
        {chartLink}
        {add}
      </>
    )
  }

  const tiles: [title: string, value: ReactNode, note: string][] = [
    [t('portfolio.value_line'), value === null ? <NoPrice /> : `${amount(value, unit)} ${unit.currency}`, size],
    [t('holding.average_cost'), cost, t('holding.weighted')],
    [t('holding.gain'), gain ? <><Signed value={gain.total} unit={unit} /> {unit.currency}</> : '—', t('holding.gain_note')],
    [t('portfolio.weight'), percent(held.weight, 1),
      held.rank === null ? t('portfolio.not_counted') : t('holding.rank', { rank: held.rank, count: held.count })],
  ]
  return (
    <>
      <div className="with-actions"><div className="holding-head">{title}{back}</div><span className="add-actions">{chartLink}{add}</span></div>
      {noPrice}
      <dl className="summary-tiles">
        {tiles.map(([name, shown, note]) => (
          <div key={name}><dt>{name}</dt><dd><strong>{shown}</strong></dd><dd>{note}</dd></div>
        ))}
      </dl>
      <div className="holding-grid">
        <div>
          {chart && <Box code="GP" title={t('holding.chart')} right={t('period.long.1Y')}>{chart}</Box>}
          <Box code="TX" title={t('holding.transactions')}>{list}</Box>
        </div>
        <div>
          {gain && <Box code="PNL" title={t('holding.origin')}>{origin}</Box>}
          {ideas.map((idea) => <Box key={idea.id} code="IDEA" title={t('holding.idea')}><IdeaCard idea={idea} /></Box>)}
          {news.length > 0 && (
            <Box code="N" title={t('view.news')}>
              {news.map((item) => <div key={item.title}>{item.title}<p className="note">{item.note}</p></div>)}
            </Box>
          )}
        </div>
      </div>
    </>
  )
}
