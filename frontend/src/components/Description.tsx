import { api } from '../api'
import { compact, num, price } from '../format'
import { usePolling } from '../hooks'
import { MockTag, Panel, Status } from './Panel'

interface Props {
  symbol: string
  active: boolean
  onFocus: () => void
}

export function Description({ symbol, active, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => api.profile(symbol), 0, [symbol])
  const p = data?.data
  const fields: [string, string][] = p
    ? [
        ['Secteur', p.sector],
        ['Industrie', p.industry],
        ['Pays', p.country],
        ['Place', p.exchange],
        ['Devise', p.currency],
        ['Capitalisation', compact(p.marketCap)],
        ['PER', num(p.pe)],
        ['PER prévisionnel', num(p.forwardPe)],
        ['Rendement div.', p.dividendYield == null ? '—' : num(p.dividendYield) + '%'],
        ['Bêta', num(p.beta)],
        ['Plus haut 52 sem.', price(p.high52)],
        ['Plus bas 52 sem.', price(p.low52)],
        ['Effectifs', p.employees == null ? '—' : p.employees.toLocaleString('fr-FR')],
      ]
    : []
  return (
    <Panel
      code="DES"
      title={<>DESCRIPTION · <span className="ticker">{p?.name ?? symbol}</span></>}
      right={
        <>
          <MockTag source={data?.source} />{' '}
          {p?.website ? <a href={p.website} target="_blank" rel="noreferrer">{p.website.replace(/^https?:\/\//, '')}</a> : null}
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-des"
    >
      <Status error={error} loading={loading && !data} />
      {p && (
        <div className="des">
          <dl className="kv">
            {fields.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="summary">{p.description || 'Pas de description disponible.'}</p>
        </div>
      )}
    </Panel>
  )
}
