import { useState } from 'react'
import { num, pct, price, signed, tone } from '../../format'
import { plural, securityName, t } from '../../i18n'
import { Box, Name } from '../portfolio/parts'
import type { Portfolio, Unit } from '../portfolio/types'
import { href, route, type ViewId } from '../routes'
import { Chart, type ChartProps } from './Chart'
import { chartOf, EDIT } from './links'
import type { Markets as Data, News, Quote } from './types'
import { Dot, WatchTable } from './Watchlist'
import './markets.css'

interface Props {
  view: ViewId
  markets: Data
  portfolio: Portfolio
  unit: Unit
  chart: ChartProps
  /** Nom de la source des nouvelles. */
  feed: string
  phone: boolean
}

const FILTERS = ['holdings', 'watchlist', 'all'] as const
const PHONE_MARKETS = 7

const Change = ({ value }: { value: number }) => <span className={tone(value)}>{pct(value)}</span>

function MarketTable({ title, rows }: { title?: string; rows: Quote[] }) {
  return (
    <table className="figures">
      {title && <caption>{title}</caption>}
      <thead>
        <tr><th scope="col">{t('markets.name')}</th><th scope="col">{t('markets.last')}</th><th scope="col">{t('markets.change')}</th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.symbol}>
            <th scope="row"><a href={chartOf(row.symbol)}>{securityName(row.symbol, row.name)}</a></th>
            <td>{price(row.price)}</td>
            <td><Change value={row.changePct} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const age = (minutes: number) => t('common.ago_minutes', { n: minutes })

function PhoneNews({ news, watched, feed }: { news: News[]; watched: string[]; feed: string }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('holdings')
  const shown = news.filter((n) => filter === 'all' || (filter === 'holdings' ? n.held : n.about.some((s) => watched.includes(s))))
  return (
    <>
      <div className="periods" role="group" aria-label={t('markets.filter')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" className={f === filter ? 'on' : ''} aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {t(`markets.news_${f}`)}
          </button>
        ))}
      </div>
      <ul className="holding-list">
        {shown.map((n) => (
          <li key={n.title} className="news-row">
            <b>{n.title}</b>
            <small>{n.held && <Dot />} {n.about.join(', ')}</small>
            <small>{feed} · {age(n.minutes)}</small>
          </li>
        ))}
      </ul>
      {shown.length < news.length && <p className="note">{t('markets.news_end')}</p>}
    </>
  )
}

function PhoneOverview({ markets, portfolio, unit }: Pick<Props, 'markets' | 'portfolio' | 'unit'>) {
  const [all, setAll] = useState(false)
  const rows = markets.groups.flatMap((g) => g.rows)
  // Un même titre peut être sur deux comptes.
  const held = [...new Map(portfolio.positions.filter((p) => p.dayPct !== null).map((p) => [p.asset, p])).values()]
  const moves = held.sort((a, b) => Math.abs(b.dayPct!) - Math.abs(a.dayPct!)).slice(0, 3)
  return (
    <>
      <a className="position" href={href(route('portfolio'))}>
        <span><small>{t('markets.today')}</small>
          <b className="big"><span className={tone(portfolio.dayChange)}>{signed(portfolio.dayChange / unit.rate)}</span> {unit.currency}</b></span>
        <span><Change value={portfolio.dayPct} /> →</span>
      </a>
      {moves.length > 0 && (
        <Box code="PORT" title={t('markets.moves')}>
          <ul className="holding-list">
            {moves.map((p) => (
              <li key={p.asset}>
                <a className="list-row" href={chartOf(p.symbol)}>
                  <b>{p.symbol}</b><span>{price(p.price)} <span className="dim">{p.currency}</span></span>
                  <small>{securityName(p.symbol, p.name)}</small><Change value={p.dayPct!} />
                </a>
              </li>
            ))}
          </ul>
        </Box>
      )}
      <Box code="MKT" title={t('markets.world')}>
        <MarketTable rows={all ? rows : rows.slice(0, PHONE_MARKETS)} />
        <button type="button" className="action" aria-expanded={all} onClick={() => setAll(!all)}>{t(all ? 'markets.fewer' : 'markets.all')}</button>
      </Box>
    </>
  )
}

/** Marchés : tout sur un écran d'ordinateur, une vue à la fois sur un téléphone. */
export function Markets({ view, markets, portfolio, unit, chart, feed, phone }: Props) {
  const { watching } = chart
  if (phone) {
    if (view === 'chart') return <Chart {...chart} />
    if (view === 'news') return <PhoneNews news={markets.news} watched={watching.symbols} feed={feed} />
    if (view === 'watchlist') {
      return (
        <>
          <div className="list-head"><h2>{t('view.watchlist')}</h2><span>{plural('markets.count', markets.watchlist.length)}</span></div>
          <WatchTable rows={markets.watchlist} />
          <a className="action main" href={EDIT}>{t('markets.edit')}</a>
        </>
      )
    }
    return <PhoneOverview markets={markets} portfolio={portfolio} unit={unit} />
  }
  const links = (['holdings', 'pnl', 'risk'] as const).map((v) => (
    <a key={v} href={href({ module: 'portfolio', view: v })}>{t(`view.${v}`)} →</a>
  ))
  return (
    <div className="markets-grid">
      <Box code="MKT" title={t('markets.world')} className="world">
        {markets.groups.map(({ code, rows }) => <MarketTable key={code} title={t(`markets.${code}`)} rows={rows} />)}
      </Box>
      <Box code="GP" title={<Name of={{ ...chart.history, type: 'security' }} />} className="chart"><Chart {...chart} /></Box>
      <Box code="N" title={<>{t('view.news')} <span className="dim">· {t('markets.held_first')}</span></>} className="news">
        <table className="figures">
          <thead>
            <tr><th scope="col">{t('markets.headline')}</th><th scope="col">{t('markets.about')}</th><th scope="col">{t('markets.age')}</th></tr>
          </thead>
          <tbody>
            {markets.news.map((n) => (
              <tr key={n.title}>
                <th scope="row">{n.title}</th><td>{n.held && <Dot />} {n.about.join(', ')}</td><td>{age(n.minutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="note">{feed}</p>
      </Box>
      <div className="side">
        <Box code="PORT" title={t('markets.today')}>
          <div className="total">
            <p><strong>{num(portfolio.value / unit.rate)}</strong> <span className="dim">{unit.currency}</span></p>
            <p><span className={tone(portfolio.dayChange)}>{signed(portfolio.dayChange / unit.rate)}</span> {unit.currency}{' '}
              {t('portfolio.today')} <Change value={portfolio.dayPct} /></p>
          </div>
          <p className="links">{links}</p>
        </Box>
        <Box code="W" title={t('view.watchlist')} right={<a href={EDIT}>{t('markets.edit')}</a>}><WatchTable rows={markets.watchlist} /></Box>
      </div>
    </div>
  )
}
