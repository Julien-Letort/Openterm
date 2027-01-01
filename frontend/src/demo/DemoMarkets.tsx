import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { ChartPeriod } from '../modules/markets/Chart'
import { Markets } from '../modules/markets/Markets'
import type { Watching } from '../modules/markets/types'
import { WatchEdit } from '../modules/markets/Watchlist'
import { holding } from '../modules/portfolio/holding'
import type { ViewId } from '../modules/routes'
import type { Currency, Demo } from './backend'
import type { Ticker } from './data'

interface Props {
  demo: Demo
  view: ViewId
  symbol: Ticker
  editing: boolean
  period: ChartPeriod
  onPeriod: (period: ChartPeriod) => void
  watching: Watching
  currency: Currency
  phone: boolean
}

async function load(demo: Demo, symbol: Ticker, period: ChartPeriod, symbols: string[]) {
  const [markets, portfolio, rates, history] = await Promise.all([
    demo.markets(symbols), demo.holdings(), demo.rates(), demo.history(symbol, period)])
  return { markets, portfolio, rates, history, period }
}

/** Marchés, avec les données d'exemple. */
export function DemoMarkets({ demo, view, symbol, editing, period, onPeriod, watching, currency, phone }: Props) {
  const { symbols } = watching
  const [data, setData] = useState<Awaited<ReturnType<typeof load>> | null>(null)
  useEffect(() => {
    let current = true
    void load(demo, symbol, period, symbols).then((loaded) => current && setData(loaded))
    return () => { current = false }
  }, [demo, symbol, period, symbols])
  if (editing) return <WatchEdit watching={watching} phone={phone} />
  if (!data) return null

  const { markets, portfolio, history } = data
  const asset = portfolio.positions.find((p) => p.symbol === history.symbol && p.type !== 'cash')?.asset
  const held = asset ? holding(portfolio, asset) : null
  return <Markets view={view} portfolio={portfolio} unit={{ currency, rate: data.rates[currency] }} feed={t('demo.feed')} phone={phone}
    markets={{ ...markets, news: markets.news.map((n) => ({ ...n, title: t(n.title) })) }}
    chart={{ history, held: held && { ...held, asset: asset! }, period: data.period, onPeriod, watching, phone }} />
}
