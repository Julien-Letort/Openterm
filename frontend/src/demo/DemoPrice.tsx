import { useEffect, useState } from 'react'
import { label, t } from '../i18n'
import { EnterPrice } from '../modules/portfolio/EnterPrice'
import type { Entered } from '../modules/portfolio/types'
import type { Demo } from './backend'
import { isSymbol } from './prices'

interface Props {
  demo: Demo
  asset: string
  onSave: (price: Entered) => void
  phone: boolean
}

/** Le prix d'un titre que les données d'exemple ne cotent pas. */
export function DemoPrice({ demo, asset, onSave, phone }: Props) {
  const [now, setNow] = useState<Awaited<ReturnType<Demo['holdings']>> | null>(null)
  useEffect(() => {
    let current = true
    void demo.holdings().then((holdings) => current && setNow(holdings))
    return () => { current = false }
  }, [demo])
  if (!now) return null
  const positions = now.positions.filter((p) => p.asset === asset && p.type !== 'cash' && !isSymbol(p.symbol))
    .map((p) => ({ ...p, name: label(`demo.name.${p.symbol}`, p.name) }))
  if (!positions.length) return <p>{t('holding.absent')}</p>
  const { first, last, accounts } = demo.book()
  return <EnterPrice positions={positions} accountName={(id) => accounts.find((a) => a.id === id)!.name} first={first} last={last}
    now={now} preview={(price) => demo.priced(asset, price)} onSave={onSave} phone={phone} />
}
