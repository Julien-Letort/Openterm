import { num, pct, percent, price, tone } from '../../format'
import { t } from '../../i18n'
import { COLORS } from '../portfolio/colors'
import type { Held } from '../portfolio/holding'
import { LineChart } from '../portfolio/LineChart'
import { Name, Periods, Signed } from '../portfolio/parts'
import { quantity } from '../portfolio/values'
import { href, PERIODS, route } from '../routes'
import type { History, Watching } from './types'

export type ChartPeriod = (typeof PERIODS.chart)[number]
export interface ChartProps {
  history: History
  /** Ce que l'on en détient, tous comptes réunis. */
  held: (Held & { asset: string }) | null
  period: ChartPeriod
  onPeriod: (period: ChartPeriod) => void
  watching: Watching
  phone: boolean
}

const EURO = { currency: 'EUR', rate: 1 }

function Position({ held, phone }: { held: NonNullable<ChartProps['held']>; phone: boolean }) {
  const { asset, currency, averageCost, gain, weight } = held
  const link = href({ ...route('portfolio'), asset })
  // Comme dans la maquette : ce que l'on gagne sur les titres encore détenus.
  const open = gain && gain.price + gain.currency
  if (phone) {
    return (
      <a className="position" href={link}>
        <span><b>{t('markets.you_hold', { n: quantity(held.quantity) })}</b>
          <small>{t('holding.average_cost')} {price(averageCost)} {currency}</small></span>
        <span><Signed value={open} unit={EURO} /> EUR →</span>
      </a>
    )
  }
  return (
    <div className="position">
      <b>{t('markets.your_position')}</b>
      <span>{t('portfolio.quantity')} <b>{quantity(held.quantity)}</b></span>
      <span>{t('portfolio.value_line')} <b>{num(held.quantity * held.price!)} {currency}</b></span>
      <span>{t('markets.unrealised')} <Signed value={open} unit={EURO} /> EUR</span>
      <span>{t('portfolio.weight')} <b>{percent(weight, 1)}</b></span>
      <a href={link}>{t('markets.open_portfolio')} →</a>
    </div>
  )
}

/** Cours d'un titre, avec ce que l'on en détient. */
export function Chart({ history, held, period, onPeriod, watching, phone }: ChartProps) {
  const { symbol, currency, closes, days } = history
  const watched = watching.symbols.includes(symbol)
  const unit = currency ? ` ${currency}` : ''
  return (
    <>
      <div className="chart-head">
        <div className="quote">
          {phone && <h2><Name of={{ ...history, type: 'security' }} /></h2>}
          <p><strong>{price(history.price)}</strong> <span className="dim">{currency}</span>{' '}
            <span className={tone(history.changePct)}>{pct(history.changePct)}</span></p>
        </div>
        {watching.known.some((k) => k.symbol === symbol) && (
          <button type="button" className="action" aria-pressed={watched}
            onClick={() => watching.onChange(watched ? watching.symbols.filter((s) => s !== symbol) : [...watching.symbols, symbol])}>
            <span aria-hidden="true">{watched ? '★' : '☆'}</span>&nbsp;{t('markets.in_watchlist')}
          </button>
        )}
        {watching.known.some((k) => k.symbol === symbol) && (
          <a className="action" href={href({ module: 'trades', view: 'ideas', asset: `new-${symbol}` })}>+ {t('trades.new_idea')}</a>
        )}
        <Periods all={PERIODS.chart} value={period} onChange={onPeriod} />
      </div>
      {!phone && held && <Position held={held} phone={false} />}
      <LineChart days={days} tick={price} read={(v) => `${price(v)}${unit}`} lines={[
        { name: symbol, color: COLORS[0], values: closes, end: price(closes.at(-1)) },
        ...(held ? [{ name: t('holding.your_cost'), color: '#3987e5', values: days.map(() => held.averageCost), dash: true,
          end: price(held.averageCost) }] : []),
      ]} />
      {phone && held && <Position held={held} phone />}
    </>
  )
}
