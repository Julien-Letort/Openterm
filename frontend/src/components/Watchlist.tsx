import { api } from '../api'
import { watchlistText } from '../ai'
import { usePolling } from '../hooks'
import { plural, t } from '../i18n'
import { Panel, Status } from './Panel'
import { QuoteRow } from './QuoteRow'

interface Props {
  symbols: string[]
  active: boolean
  selected: string
  onSelect: (symbol: string) => void
  onRemove: (symbol: string) => void
  onFocus: () => void
}

export function Watchlist({ symbols, active, selected, onSelect, onRemove, onFocus }: Props) {
  const { data, error, loading } = usePolling(
    () => (symbols.length ? api.quotes(symbols) : Promise.resolve({ source: '', data: [] })),
    15_000,
    [symbols.join(',')],
  )
  const bySym = new Map(data?.data.map((q) => [q.symbol, q]))
  return (
    <Panel
      code="W"
      title={t('watch.title')}
      right={<span className="dim">{plural('watch.count', symbols.length)}</span>}
      active={active}
      onFocus={onFocus}
      className="area-w"
      copy={data?.data.length ? () => watchlistText(data.data, data.source) : undefined}
    >
      <Status error={error} loading={loading && !data} empty={symbols.length === 0} />
      <table className="qtable">
        <thead>
          <tr>
            <th>{t('common.ticker')}</th>
            <th>{t('common.last')}</th>
            <th>{t('common.change')}</th>
            <th>{t('common.change_pct')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {symbols.map((s) => {
            const q = bySym.get(s)
            return q ? (
              <QuoteRow
                key={s}
                q={q}
                showSymbol
                selected={s === selected}
                onClick={() => onSelect(s)}
                onRemove={() => onRemove(s)}
              />
            ) : (
              <tr key={s} className="qrow" onClick={() => onSelect(s)}>
                <td className="sym">{s}</td>
                <td className="num dim" colSpan={3}>
                  {loading ? '…' : t('common.na')}
                </td>
                <td />
              </tr>
            )
          })}
        </tbody>
      </table>
    </Panel>
  )
}
