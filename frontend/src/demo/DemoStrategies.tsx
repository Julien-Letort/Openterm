import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { Route } from '../modules/routes'
import { Strategies, StrategyForm } from '../modules/trades/Strategies'
import { strategyLink, strategyName, type Security, type Strategy as Rules, type Tested } from '../modules/trades/strategy'
import type { Demo } from './backend'
import type { Strategy } from './data'

interface Props {
  demo: Demo
  strategies: Strategy[]
  securities: Security[]
  open?: string
  onChange: (strategies: Strategy[]) => void
  onDone: (then: Route, text: string) => void
  phone: boolean
}

/** Stratégies, essayées sur les cours d'exemple. */
export function DemoStrategies({ demo, strategies, securities, open, onChange, onDone, phone }: Props) {
  const [tested, setTested] = useState<Tested[] | null>(null)
  useEffect(() => {
    let current = true
    void demo.strategies(strategies).then((all) => current && setTested(all))
    return () => { current = false }
  }, [demo, strategies])
  if (!tested) return null
  if (open === 'new') {
    const id = `strategy-${strategies.length + 1}`
    return <StrategyForm securities={securities} phone={phone} onSave={(rules) => {
      onChange([...strategies, rules as Strategy])
      onDone({ module: 'trades', view: 'strategies', asset: id }, t('strategy.saved', { name: strategyName(rules) }))
    }} initial={{ id, rule: 'above_average', symbol: securities[0].symbol, average: 200, short: 50, fee: 5, years: 5, tested: false }} />
  }
  return <Strategies strategies={tested} chosen={tested.find((s) => s.id === open) ?? tested[0]} securities={securities} phone={phone}
    onOpen={(id) => { location.hash = strategyLink(id) }}
    onTest={(rules: Rules) => onChange(strategies.map((s) => (s.id === rules.id ? { ...rules, tested: true } as Strategy : s)))} />
}
