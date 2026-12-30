import { api, MOCK } from '../api'
import { profileText } from '../ai'
import { compact, num, percent, price } from '../format'
import { usePolling } from '../hooks'
import { securityName, t } from '../i18n'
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
        [t('des.sector'), p.sector],
        [t('des.industry'), p.industry],
        [t('des.country'), p.country],
        [t('des.exchange'), p.exchange],
        [t('des.currency'), p.currency],
        [t('des.market_cap'), compact(p.marketCap)],
        [t('des.pe'), num(p.pe)],
        [t('des.forward_pe'), num(p.forwardPe)],
        [t('des.dividend_yield'), percent(p.dividendYield)],
        [t('des.beta'), num(p.beta)],
        [t('des.high52'), price(p.high52)],
        [t('des.low52'), price(p.low52)],
        [t('des.employees'), num(p.employees, 0)],
      ]
    : []
  return (
    <Panel
      code="DES"
      title={<>{t('des.title')} · <span className="ticker">{securityName(symbol, p?.name)}</span></>}
      right={
        <>
          <MockTag source={data?.source} />{' '}
          {p?.website ? <a href={p.website} target="_blank" rel="noreferrer">{p.website.replace(/^https?:\/\//, '')}</a> : null}
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-des"
      copy={p && data ? () => profileText(p, data.source) : undefined}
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
          <p className="summary">{p.description || t(data?.source === MOCK ? 'des.mock' : 'des.none')}</p>
        </div>
      )}
    </Panel>
  )
}
