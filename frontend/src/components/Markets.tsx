import { api } from '../api'
import { marketsText } from '../ai'
import { usePolling } from '../hooks'
import { label, t } from '../i18n'
import { Panel, Status } from './Panel'
import { QuoteRow } from './QuoteRow'
import type { ScreenName } from '../commands'

// Chaque groupe du panneau ouvre l'écran détaillé de sa classe d'actifs.
const GROUP_SCREEN: Record<string, ScreenName | 'YCRV'> = {
  indices: 'EQ', currencies: 'FX', commodities: 'CMDTY', rates: 'YCRV', crypto: 'CRYPTO',
}

interface Props {
  active: boolean
  selected: string
  onSelect: (symbol: string) => void
  onScreen: (name: ScreenName | 'YCRV') => void
  onFocus: () => void
  onSource: (src: string) => void
}

export function Markets({ active, selected, onSelect, onScreen, onFocus, onSource }: Props) {
  const { data, error, loading } = usePolling(
    () => api.markets().then((r) => (onSource(r.source), r)),
    20_000,
    [],
  )
  return (
    <Panel code="MKT" title={t('market.title')} active={active} onFocus={onFocus} className="area-mkt"
      copy={data ? () => marketsText(data.groups, data.source) : undefined}>
      <Status error={error} loading={loading && !data} />
      {data?.groups.map((g) => (
        <table key={g.name} className="qtable">
          <thead>
            <tr>
              <th>
                {GROUP_SCREEN[g.name] ? (
                  <button className="group-link" onClick={() => onScreen(GROUP_SCREEN[g.name])} title={t('market.open_screen')}>
                    {label(`market.${g.name}`, g.name)} ›
                  </button>
                ) : (
                  label(`market.${g.name}`, g.name)
                )}
              </th>
              <th>{t('common.last')}</th>
              <th>{t('common.change')}</th>
              <th>{t('common.change_pct')}</th>
            </tr>
          </thead>
          <tbody>
            {g.quotes.map((q) => (
              <QuoteRow key={q.symbol} q={q} selected={q.symbol === selected} onClick={() => onSelect(q.symbol)} />
            ))}
          </tbody>
        </table>
      ))}
    </Panel>
  )
}
