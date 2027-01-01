import type { ReactNode } from 'react'
import { day, num, percent, price, signed, tone } from '../../format'
import { t } from '../../i18n'
import { quantity } from '../portfolio/values'
import { ideaLink, orderLink, orderText } from './links'
import { differenceOf, toAdd, type Effect, type OrderRow } from './trading'

export type AccountName = (id: string) => string

/** Étapes déjà passées en couleur ; celle où l'on est, en gras. */
export const Steps = ({ names, at }: { names: string[]; at: number }) => (
  <ol className="steps">
    {names.map((name, i) => <li key={name} className={i <= at ? 'on' : ''} aria-current={i === at ? 'step' : undefined}>{name}</li>)}
  </ol>
)

export function OrderStatus({ order }: { order: OrderRow }) {
  const added = order.fills.length > 0 && !toAdd(order).length
  if (order.status === 'filled') return added ? <b className="up">✓ {t('trades.in_holdings')}</b> : <b className="status todo">{t('trades.to_add')}</b>
  return <b className={`status ${order.status === 'waiting' ? 'todo' : ''}`}>{t(`order.${order.status}`)}</b>
}

/** Ce qu'une idée ferait gagner ou perdre, et ce qu'elle changerait au portefeuille. */
export function EffectLines({ effect, name, account }: { effect: Effect; name: string; account: string }) {
  const { atStop, atTarget, atStopPct, ratio, weight, shares, cash, rank, currency } = effect
  const [, left] = cash
  const rows: [string, string, ReactNode, string?][] = [
    [t('trades.weight_of', { name }), percent(weight[0], 1), percent(weight[1], 1), weight[1] > 0 ? t('trades.rank', { n: rank }) : ''],
    [t('portfolio.type.stock'), percent(shares[0], 1), percent(shares[1], 1)],
    [t('add.cash_in', { account, currency }), num(cash[0]), num(left),
      left < 0 ? t('trades.no_cash') : left < cash[0] * 0.1 ? t('trades.little_cash') : ''],
  ]
  return (
    <>
      {(atStop !== null || atTarget !== null) && (
        <div className="ways">
          {atStop !== null && (
            <div className="way"><p>{t('trades.at_stop_loss')}</p><strong className={tone(atStop)}>{signed(atStop)}</strong> EUR
              <p>{t('trades.of_portfolio', { pct: percent(atStopPct) })}</p></div>
          )}
          {atTarget !== null && (
            <div className="way"><p>{t('trades.at_target')}</p><strong className={tone(atTarget)}>{signed(atTarget)}</strong> EUR
              {ratio !== null && <p>{t('trades.ratio', { n: num(ratio, 1) })}</p>}</div>
          )}
        </div>
      )}
      <h3>{t('trades.effect')}</h3>
      <dl className="lines">
        {rows.map(([what, before, after, note], i) => (
          <div key={what}><dt>{what}{note && <small className={i === 2 ? 'warn' : ''}>{note}</small>}</dt><dd><span className="dim">{before} →</span> <b>{after}</b></dd></div>
        ))}
      </dl>
    </>
  )
}

/** Ordres à suivre : un tableau sur ordinateur, une liste sur téléphone. */
export function Followed({ orders, accountName, phone, current }:
  { orders: OrderRow[]; accountName: AccountName; phone: boolean; current?: string }) {
  if (!orders.length) return <p className="note">{t('trades.no_orders')}</p>
  const filled = (o: OrderRow) => t('trades.n_of', { n: quantity(o.filled), all: quantity(o.quantity) })
  if (phone) {
    return (
      <ul className="holding-list">
        {orders.map((o) => (
          <li key={o.id}>
            <a className="list-row" href={orderLink(o.id)}>
              <span><b className="ticker">{o.symbol}</b> {orderText(o, o.currency)}</span><OrderStatus order={o} />
              <small>{accountName(o.account)}{o.placed && ` · ${t('trades.placed_on', { day: day(o.placed) })}`}</small>
              <small>{o.filled ? filled(o) : o.distancePct !== null && t('trades.away', { pct: percent(o.distancePct, 1) })}</small>
            </a>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <table className="figures">
      <thead><tr>
        {(['order', 'account', 'placed', 'filled', 'now', 'distance', 'status'] as const).map((c) => <th key={c} scope="col">{t(`trades.col.${c}`)}</th>)}
      </tr></thead>
      <tbody>
        {orders.map((o) => (
          <tr key={o.id} className={o.id === current ? 'current' : ''}>
            <th scope="row"><a href={orderLink(o.id)}><b className="ticker">{o.symbol}</b></a> {orderText(o, o.currency)}</th>
            <td>{accountName(o.account)}</td><td>{o.placed ? day(o.placed) : '—'}</td><td>{filled(o)}</td><td>{price(o.price)}</td>
            <td>{percent(o.distancePct, 1)}</td><td><OrderStatus order={o} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Difference({ order }: { order: OrderRow }) {
  const value = differenceOf(order)
  return value === null ? <>—</> : <><span className={tone(value)}>{signed(value)}</span> {order.currency}</>
}

export const NewIdea = ({ symbol }: { symbol?: string }) => (
  <a className="action main" href={ideaLink(symbol ? `new-${symbol}` : 'new')}>+ {t('trades.new_idea')}</a>
)

export const BackTo = ({ title, link, name, phone, children }: { title: string; link: string; name: string; phone: boolean; children?: ReactNode }) => (
  <div className="holding-head">
    {phone && <a className="back" href={link} aria-label={name}>←</a>}
    <h2>{title}</h2>
    {children}
    {!phone && <a className="back" href={link}>← {name}</a>}
  </div>
)
