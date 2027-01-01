import { useState } from 'react'
import { day, num, pct, percent, price, signed, tone } from '../../format'
import { t } from '../../i18n'
import { COLORS } from '../portfolio/colors'
import { IdeaRange } from '../portfolio/IdeaRange'
import { LineChart } from '../portfolio/LineChart'
import { Box, Name, Periods } from '../portfolio/parts'
import { quantity } from '../portfolio/values'
import { ideaLink, orderLink, sideName } from './links'
import { BackTo, EffectLines, Followed, NewIdea, Steps, type AccountName } from './parts'
import { isFollowed, PERIODS, type IdeaPeriod, type IdeaRow, type OrderRow } from './trading'

export interface History {
  symbol: string
  days: string[]
  closes: number[]
}
interface Props {
  open: IdeaRow[]
  closed: IdeaRow[]
  orders: OrderRow[]
  names: Record<string, string>
  accountName: AccountName
  /** Idée ouverte ; sur ordinateur, la première s'il n'y en a pas. */
  chosen?: IdeaRow
  history: History | null
  period: IdeaPeriod
  onPeriod: (period: IdeaPeriod) => void
  onLesson: (id: string, lesson: string) => void
  phone: boolean
}

const Status = ({ idea }: { idea: IdeaRow }) => (
  <b className={`status ${idea.status === 'waiting' ? 'todo' : ''}`}>{t(idea.status === 'waiting' && idea.order ? 'trades.ordered' : `idea.${idea.status}`)}</b>
)
const stepOf = (idea: IdeaRow) => (idea.closed ? 3 : idea.status === 'in_progress' || idea.order?.filled ? 2 : idea.order ? 1 : 0)

/** Le plan d'une idée, et ce qu'elle changerait. */
function IdeaPlan({ idea, name, accountName }: { idea: IdeaRow; name: string; accountName: AccountName }) {
  const tiles = (rows: [string, string][]) => (
    <dl className="summary-tiles">{rows.map(([what, value]) => <div key={what}><dt>{what}</dt><dd><strong>{value}</strong></dd></div>)}</dl>
  )
  return (
    <>
      <Steps names={(['idea', 'ordered', 'filled', 'closed'] as const).map((s) => t(`trades.step.${s}`))} at={stepOf(idea)} />
      {(idea.reason || idea.wrongIf) && <h3>{t('trades.why')}</h3>}
      {idea.reason && <p>{idea.reason}</p>}
      {idea.wrongIf && <p><span className="dim">{t('trades.wrong_if')}</span> {idea.wrongIf}</p>}
      <h3>{t('trades.plan')} <span className="dim">· {idea.currency}</span></h3>
      {tiles([[t('idea.entry'), price(idea.entry)], ...(idea.stop === undefined ? [] : [[t('idea.stop'), price(idea.stop)] as [string, string]]),
        ...(idea.target === undefined ? [] : [[t('idea.target'), price(idea.target)] as [string, string]])])}
      <IdeaRange {...idea} />
      {tiles([[t('portfolio.quantity'), quantity(idea.quantity)], [t('trades.amount'), num(idea.quantity * idea.entry)], [t('scope.account'), accountName(idea.account)]])}
      {idea.effect && <EffectLines effect={idea.effect} name={name} account={accountName(idea.account)} />}
      {idea.order ? <a className="action" href={orderLink(idea.order.id)}>{t('trades.see_order')}</a>
        : idea.status === 'waiting' && (
          <>
            <a className="action main" href={orderLink(`new-${idea.id}`)}>{t('trades.i_placed')}</a>
            <p className="note">{t('trades.broker_first')}</p>
          </>
        )}
    </>
  )
}

const Now = ({ idea }: { idea: IdeaRow }) => {
  const away = (idea.price / idea.entry - 1) * 100
  return (
    <p>{t('idea.now')} {price(idea.price)} {idea.currency}{' · '}
      {idea.sinceEntryPct !== null ? <><span className={tone(idea.sinceEntryPct)}>{pct(idea.sinceEntryPct)}</span> {t('trades.since_entry')}</>
        : t(away < 0 ? 'trades.below' : 'trades.above', { pct: percent(Math.abs(away), 1) })}</p>
  )
}

const canEdit = (idea: IdeaRow) => idea.status === 'waiting' && !idea.order
const Edit = ({ idea }: { idea: IdeaRow }) => canEdit(idea) && <a className="action" href={ideaLink(`edit-${idea.id}`)}>{t('markets.edit')}</a>

export function Ideas({ open, closed, orders, names, accountName, chosen, history, period, onPeriod, phone }: Props) {
  const title = (idea: IdeaRow) => `${sideName(idea.side)} ${idea.symbol}`
  const followed = orders.filter(isFollowed)
  if (phone && chosen) {
    return (
      <>
        <BackTo title={title(chosen)} link={ideaLink()} name={t('view.ideas')} phone><Status idea={chosen} /><Edit idea={chosen} /></BackTo>
        <IdeaPlan idea={chosen} name={names[chosen.symbol]} accountName={accountName} />
      </>
    )
  }
  const tabs = (
    <div className="with-actions">
      <h2>{t('trades.your_ideas')}</h2>
      <span className="add-actions">
        <span className="action current" aria-current="page">{t('trades.open', { n: open.length })}</span>
        <a className="action" href={ideaLink('closed')}>{t('trades.closed', { n: closed.length })}</a>
        {!phone && <NewIdea />}
      </span>
    </div>
  )
  const ordersBox = <Box code="ORD" title={t('trades.followed')} right={t('trades.by_you')}><Followed orders={followed} accountName={accountName} phone={phone} /></Box>
  if (phone) {
    return (
      <>
        {tabs}
        {open.map((idea) => (
          <a key={idea.id} className="idea-card" href={ideaLink(idea.id)}>
            <p><span><b className="ticker">{idea.symbol}</b> {names[idea.symbol]} · {sideName(idea.side)}</span> <Status idea={idea} /></p>
            {idea.reason && <p className="dim">{idea.reason}</p>}
            <IdeaRange {...idea} />
            <Now idea={idea} />
          </a>
        ))}
        {ordersBox}
        <NewIdea />
      </>
    )
  }
  const shown = chosen ?? open[0]
  const level = (name: string, value: number | undefined, color: string) =>
    value === undefined || !history ? [] : [{ name, color, values: history.days.map(() => value), dash: true, end: price(value) }]
  return (
    <>
      {tabs}
      <div className="holding-grid trades-grid">
        <div>
          <Box code="IDEA" title={t('view.ideas')}>
            {open.length ? (
              <table className="figures">
                <thead><tr>
                  {(['security', 'side', 'account', 'status', 'entry', 'stop', 'target', 'now', 'since'] as const).map((c) => <th key={c} scope="col">{t(`trades.col.${c}`)}</th>)}
                </tr></thead>
                <tbody>
                  {open.map((idea) => (
                    <tr key={idea.id} className={idea === shown ? 'current' : ''}>
                      <th scope="row"><Name of={{ symbol: idea.symbol, name: names[idea.symbol], type: '' }} link={ideaLink(idea.id)} /></th>
                      <td>{sideName(idea.side)}</td><td>{accountName(idea.account)}</td><td><Status idea={idea} /></td>
                      <td>{price(idea.entry)}</td><td>{price(idea.stop)}</td><td>{price(idea.target)}</td>
                      <td>{price(idea.price)} <span className="dim">{idea.currency}</span></td>
                      <td>{idea.sinceEntryPct === null ? '—' : <span className={tone(idea.sinceEntryPct)}>{pct(idea.sinceEntryPct)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="note">{t('trades.no_ideas')}</p>}
          </Box>
          {shown && history?.symbol === shown.symbol && (
            <Box code="GP" title={<Name of={{ symbol: shown.symbol, name: names[shown.symbol], type: '' }} />}
              right={<Periods all={PERIODS} value={period} onChange={onPeriod} />}>
              <LineChart days={history.days} tick={price} read={(v) => `${price(v)} ${shown.currency}`} lines={[
                { name: shown.symbol, color: COLORS[0], values: history.closes, end: price(shown.price) },
                ...level(t('idea.entry'), shown.entry, '#b5b5b5'), ...level(t('idea.stop'), shown.stop, '#e5534b'),
                ...level(t('idea.target'), shown.target, '#199e70'),
              ]} />
            </Box>
          )}
          {ordersBox}
        </div>
        {shown && <Box code="PLAN" title={title(shown)} right={<Edit idea={shown} />}><IdeaPlan idea={shown} name={names[shown.symbol]} accountName={accountName} /></Box>}
      </div>
    </>
  )
}

/** Idées closes : le plan, ce qui s'est passé, et ce que l'on en retient. */
export function ClosedIdeas({ open, closed, names, accountName, onLesson, phone }: Props) {
  const [at, setAt] = useState(closed[0]?.id)
  const shown = closed.find((i) => i.id === at)
  const result = (idea: IdeaRow) => (idea.order?.averagePrice ? `${price(idea.order.averagePrice)} ${idea.currency}` : t('trades.never_filled'))
  const realised = (idea: IdeaRow) => (idea.realised === null ? '—' : <><span className={tone(idea.realised)}>{signed(idea.realised)}</span> EUR</>)
  const looking = (idea: IdeaRow) => (
    <button type="button" className="ticker as-link" aria-pressed={idea.id === at} onClick={() => setAt(idea.id)}>{idea.symbol}</button>
  )
  const gap = shown?.order?.averagePrice ? shown.order.averagePrice - shown.entry : null
  return (
    <>
      <BackTo title={t('trades.closed_title')} link={ideaLink()} name={t('trades.open', { n: open.length })} phone={phone} />
      <div className="holding-grid trades-grid">
        <Box code="IDEA" title={t('trades.closed', { n: closed.length })}>
          {phone ? (
            <ul className="holding-list">
              {closed.map((idea) => (
                <li key={idea.id}>
                  <div className="list-row"><span>{looking(idea)} {names[idea.symbol]} · {sideName(idea.side)} {quantity(idea.quantity)}</span><Status idea={idea} /></div>
                  <dl className="lines">
                    <div><dt>{t('trades.col.closed')}</dt><dd>{accountName(idea.account)} · {day(idea.closed!)}</dd></div>
                    <div><dt>{t('trades.plan')}</dt><dd>{price(idea.entry)} {idea.currency}</dd></div>
                    <div><dt>{t('trades.col.result')}</dt><dd>{result(idea)}</dd></div>
                    <div><dt>{t('trades.col.realised')}</dt><dd>{realised(idea)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <table className="figures">
              <thead><tr>
                {(['security', 'side', 'account', 'closed', 'plan', 'result', 'realised', 'status'] as const).map((c) => <th key={c} scope="col">{t(`trades.col.${c}`)}</th>)}
              </tr></thead>
              <tbody>
                {closed.map((idea) => (
                  <tr key={idea.id} className={idea === shown ? 'current' : ''}>
                    <th scope="row">{looking(idea)} <span className="dim">{names[idea.symbol]}</span></th>
                    <td>{sideName(idea.side)} {quantity(idea.quantity)}</td><td>{accountName(idea.account)}</td><td>{day(idea.closed!)}</td>
                    <td>{price(idea.entry)} {idea.currency}</td><td>{result(idea)}</td><td>{realised(idea)}</td><td><Status idea={idea} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Box>
        {shown && (
          <Box code="REV" title={`${shown.symbol} · ${t('trades.looking_back')}`}>
            <label className="entry">
              <span>{t('trades.learned')}</span>
              <textarea rows={3} maxLength={500} value={shown.lesson ?? ''} onChange={(e) => onLesson(shown.id, e.target.value)} />
            </label>
            <dl className="lines">
              {gap !== null && <div><dt>{t('trades.against_plan')}</dt><dd>{t('trades.a_share', { value: `${signed(gap)} ${shown.currency}` })}</dd></div>}
              <div><dt>{t('trades.price_now')}</dt><dd>{price(shown.price)} {shown.currency}</dd></div>
            </dl>
          </Box>
        )}
      </div>
    </>
  )
}
