import { useEffect, useState } from 'react'
import { label, t } from '../i18n'
import { Holding } from '../modules/portfolio/Holding'
import type { Scope } from '../modules/scope'
import type { Demo } from './backend'
import { isSymbol } from './prices'

interface Props {
  demo: Demo
  asset: string
  scope: Scope
  accounts: { id: string; name: string }[]
  phone: boolean
}

async function load(demo: Demo, asset: string, { account, currency }: Scope) {
  const shown = { accounts: account ? [account] : undefined }
  const [portfolio, rates, transactions, trades, markets] = await Promise.all([
    demo.holdings(shown), demo.rates(), demo.transactions(asset, shown), demo.trades(), demo.markets(),
  ])
  const symbol = portfolio.positions.find((p) => p.asset === asset)?.symbol ?? ''
  return {
    asset, portfolio, transactions, unit: { currency, rate: rates[currency] },
    history: isSymbol(symbol) ? await demo.history(symbol, '1Y') : null,
    ideas: trades.open.filter((idea) => idea.symbol === symbol),
    news: markets.news.filter((item) => item.about.some((s) => s === symbol)),
  }
}

/** Un titre du portefeuille, avec les données d'exemple. */
export function DemoHolding({ demo, asset, scope, accounts, phone }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>> | null>(null)
  useEffect(() => {
    let current = true
    void load(demo, asset, scope).then((loaded) => current && setData(loaded))
    return () => { current = false }
  }, [demo, asset, scope])
  if (data?.asset !== asset) return null

  // Certains noms inventés se traduisent.
  const positions = data.portfolio.positions.map((p) => ({ ...p, name: label(`demo.name.${p.symbol}`, p.name) }))
  return <Holding {...data} portfolio={{ ...data.portfolio, positions }} accounts={accounts} phone={phone}
    ideas={data.ideas.map((idea) => ({ ...idea, reason: idea.reason ? label(idea.reason, idea.reason) : '' }))}
    news={data.news.map(({ title, minutes }) => (
      { title: t(title), note: `${t('demo.feed')} · ${t('common.ago_minutes', { n: minutes })}` }))} />
}
