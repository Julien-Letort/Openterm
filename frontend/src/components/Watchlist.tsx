import { api } from '../api'
import { usePolling } from '../hooks'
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
      title="LISTE DE SUIVI"
      right={<span className="dim">{symbols.length} titres · ADD / DEL</span>}
      active={active}
      onFocus={onFocus}
      className="area-w"
    >
      <Status error={error} loading={loading && !data} empty={symbols.length === 0} />
      <table className="qtable">
        <thead>
          <tr>
            <th>TICKER</th>
            <th>DERNIER</th>
            <th>VAR</th>
            <th>VAR %</th>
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
                  {loading ? '…' : 'n/d'}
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
