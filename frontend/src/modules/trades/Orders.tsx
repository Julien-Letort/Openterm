import { day, price } from '../../format'
import { t } from '../../i18n'
import { Box } from '../portfolio/parts'
import { quantity } from '../portfolio/values'
import { atPrice, orderLink, orderText, sideName } from './links'
import { BackTo, Difference, Followed, OrderStatus, Steps, type AccountName } from './parts'
import { isFollowed, isOpen, leftOf, toAdd, type OrderRow } from './trading'

interface Props {
  orders: OrderRow[]
  accountName: AccountName
  chosen?: OrderRow
  /** Ce qu'il faut savoir avant d'ajouter les exécutions ; `blocked` si on ne peut pas. */
  check: (order: OrderRow) => { text: string; blocked: boolean } | null
  onAdd: (order: OrderRow) => void
  onCancel: (order: OrderRow) => void
  phone: boolean
}

function Detail({ order, check, onAdd, onCancel }: { order: OrderRow } & Pick<Props, 'check' | 'onAdd' | 'onCancel'>) {
  const { currency, limit } = order
  const missing = toAdd(order).reduce((sum, f) => sum + f.quantity, 0)
  const known = missing ? check(order) : null
  return (
    <>
      {order.status === 'expired' || order.status === 'cancelled' ? <p><OrderStatus order={order} /> {order.done && day(order.done)}</p>
        : <Steps names={(['waiting', 'partly_filled', 'filled'] as const).map((s) => t(s === 'waiting' ? 'trades.col.placed' : `order.${s}`))}
          at={order.status === 'filled' ? 2 : order.status === 'partly_filled' ? 1 : 0} />}
      <dl className="lines">
        {order.placed && <div><dt>{day(order.placed)} · {t('trades.col.placed')}</dt><dd>{atPrice(order.quantity, limit, currency)}</dd></div>}
        {order.fills.map((f, i) => <div key={i}><dt>{day(f.day)} · {t('order.filled')}</dt><dd>{atPrice(f.quantity, f.price, currency)}</dd></div>)}
        {isOpen(order) && <div><dt>{t('trades.still_waiting')}</dt><dd>{atPrice(leftOf(order), limit, currency)}</dd></div>}
        {order.filled > 0 && order.status === 'filled' && limit !== null && <div><dt>{t('trades.col.difference')}</dt><dd><Difference order={order} /></dd></div>}
      </dl>
      {missing > 0 && <p className="notice"><b aria-hidden="true">!</b><span>{t('trades.not_in_holdings', { n: quantity(missing) })} {known?.text}</span></p>}
      <div className="add-actions">
        {missing > 0 && !known?.blocked && <button type="button" className="action main" onClick={() => onAdd(order)}>{t('trades.add_n', { n: quantity(missing) })}</button>}
        {isOpen(order) && <>
          <a className={`action ${missing ? '' : 'main'}`} href={orderLink(`fill-${order.id}`)}>{t('trades.record_fill')}</a>
          <button type="button" className="action" onClick={() => onCancel(order)}>{t('trades.mark_cancelled')}</button>
        </>}
      </div>
    </>
  )
}

export function Orders({ orders, accountName, chosen, check, onAdd, onCancel, phone }: Props) {
  const [followed, done] = [orders.filter(isFollowed), orders.filter((o) => !isFollowed(o))]
  const detail = { check, onAdd, onCancel }
  const name = (o: OrderRow) => `${o.symbol} · ${orderText(o, o.currency)}`
  if (phone && chosen) {
    return (
      <>
        <BackTo title={name(chosen)} link={orderLink()} name={t('view.orders')} phone />
        <Detail order={chosen} {...detail} />
      </>
    )
  }
  const shown = chosen ?? followed.find((o) => toAdd(o).length) ?? followed[0]
  const record = <a className="action main" href={orderLink('new')}>+ {t('trades.record_order')}</a>
  return (
    <>
      <div className="with-actions">
        <div><h2>{t('trades.at_broker')}</h2><p className="note">{t('trades.never_send')}</p></div>
        {!phone && record}
      </div>
      <div className="holding-grid trades-grid">
        <div>
          <Box code="ORD" title={t('trades.to_follow')}><Followed orders={followed} accountName={accountName} phone={phone} current={shown?.id} /></Box>
          <Box code="DONE" title={t('trades.done')}>
            {phone ? (
              <ul className="holding-list">
                {done.map((o) => (
                  <li key={o.id}>
                    <a className="list-row" href={orderLink(o.id)}>
                      <span><b className="ticker">{o.symbol}</b> {orderText(o, o.currency)}</span><OrderStatus order={o} />
                      <small>{accountName(o.account)}{o.done && ` · ${day(o.done)}`}</small><small><Difference order={o} /></small>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <table className="figures">
                <thead><tr>
                  {(['order', 'account', 'date', 'planned', 'filled', 'difference', 'status'] as const).map((c) => <th key={c} scope="col">{t(`trades.col.${c}`)}</th>)}
                </tr></thead>
                <tbody>
                  {done.map((o) => (
                    <tr key={o.id} className={o === shown ? 'current' : ''}>
                      <th scope="row"><a href={orderLink(o.id)}><b className="ticker">{o.symbol}</b></a> {sideName(o.side)} {quantity(o.quantity)}</th>
                      <td>{accountName(o.account)}</td><td>{o.done ? day(o.done) : '—'}</td><td>{o.limit === null ? '—' : `${price(o.limit)} ${o.currency}`}</td>
                      <td>{o.averagePrice === null ? '—' : `${price(o.averagePrice)} ${o.currency}`}</td><td><Difference order={o} /></td><td><OrderStatus order={o} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Box>
        </div>
        {!phone && shown && <Box code="FILL" title={name(shown)}><Detail order={shown} {...detail} /></Box>}
      </div>
      {phone && record}
    </>
  )
}
