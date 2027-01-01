import { useEffect, useState } from 'react'
import { label } from '../i18n'
import type { ChartPeriod } from '../modules/markets/Chart'
import { Holdings, type HoldingsPeriod } from '../modules/portfolio/Holdings'
import { Pnl, type PnlPeriod } from '../modules/portfolio/Pnl'
import { Risk, type RiskPeriod } from '../modules/portfolio/Risk'
import type { ViewId } from '../modules/routes'
import type { Scope } from '../modules/scope'
import type { Demo } from './backend'

export interface Periods {
  chart: ChartPeriod
  holdings: HoldingsPeriod
  pnl: PnlPeriod
  risk: RiskPeriod
}
interface Props {
  demo: Demo
  view: ViewId
  scope: Scope
  accounts: { id: string; name: string }[]
  periods: Periods
  onPeriods: (periods: Periods) => void
  phone: boolean
}

/** Tout ce que montre un choix de compte, de monnaie et de périodes. */
async function load(demo: Demo, { account, currency }: Scope, periods: Periods) {
  const shown = { accounts: account ? [account] : undefined, currency }
  const [portfolio, rates, value, performance, risk] = await Promise.all([
    demo.holdings(shown), demo.rates(), demo.performance(periods.holdings, shown), demo.performance(periods.pnl, shown),
    demo.risk(periods.risk, shown),
  ])
  return { portfolio, value, performance, risk, periods, unit: { currency, rate: rates[currency] } }
}

/** Les vues du portefeuille, avec les données d'exemple. */
export function DemoPortfolio({ demo, view, scope, accounts, periods, onPeriods, phone }: Props) {
  // Contrairement à usePolling, garde l'écran précédent pendant le calcul : rien ne clignote.
  const [data, setData] = useState<Awaited<ReturnType<typeof load>> | null>(null)
  useEffect(() => {
    let current = true
    void load(demo, scope, periods).then((loaded) => current && setData(loaded))
    return () => { current = false }
  }, [demo, scope, periods])
  if (!data) return null

  const { unit } = data
  // Certains noms inventés se traduisent.
  const portfolio = { ...data.portfolio, positions: data.portfolio.positions.map(
    (p) => ({ ...p, name: label(`demo.name.${p.symbol}`, p.name) })) }
  const names = Object.fromEntries(portfolio.positions.map((p) => [p.symbol, p.name]))
  if (view === 'pnl') {
    return <Pnl portfolio={portfolio} performance={data.performance} index={demo.index} unit={unit} period={data.periods.pnl}
      onPeriod={(pnl) => onPeriods({ ...periods, pnl })} phone={phone} />
  }
  if (view === 'risk') {
    return <Risk risk={data.risk} leftOut={[...portfolio.leftOut, ...new Set(portfolio.positions.filter((p) => p.entered).map((p) => p.symbol))]} index={demo.index} names={names} unit={unit}
      period={data.periods.risk} onPeriod={(risk) => onPeriods({ ...periods, risk })} phone={phone} />
  }
  return <Holdings portfolio={portfolio} performance={data.value} accounts={accounts} unit={unit} period={data.periods.holdings}
    onPeriod={(holdings) => onPeriods({ ...periods, holdings })} phone={phone} />
}
