import { optionsApi } from '../../api'
import { moversText } from '../../ai'
import type { MoverKind } from '../../commands'
import { compact, num, pct, price, tone } from '../../format'
import { usePolling } from '../../hooks'
import { t } from '../../i18n'
import { MockTag, Panel, Status } from '../Panel'

interface Props {
  kind: MoverKind
  active: boolean
  onKind: (k: MoverKind) => void
  onSelect: (symbol: string) => void
  onFocus: () => void
}

const KINDS: MoverKind[] = ['ACTIVE', 'GAINERS', 'LOSERS']

export function Movers({ kind, active, onKind, onSelect, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => optionsApi.movers(kind), 120_000, [kind])
  const maxRel = Math.max(2, ...(data?.rows.map((r) => r.relVolume ?? 0) ?? []))
  return (
    <Panel
      code="MOST"
      title={<>{t('movers.title')} · <span className="ticker">{t(`movers.${kind}`)}</span></>}
      right={
        <>
          <MockTag source={data?.source} />
          <span className="periods">
            {KINDS.map((k) => (
              <button key={k} className={k === kind ? 'on' : ''} onClick={() => onKind(k)}>
                {t(`movers.${k}`)}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
      copy={data?.rows.length ? () => moversText(kind, data.rows, data.source) : undefined}
    >
      <Status error={error} loading={loading && !data} empty={data?.rows.length === 0} />
      {data && (
        <>
          <table className="qtable movers">
            <thead>
              <tr>
                <th>{t('common.ticker')}</th>
                <th className="left">{t('common.name')}</th>
                <th>{t('common.last')}</th>
                <th>{t('common.change_pct')}</th>
                <th>{t('common.volume')}</th>
                <th>{t('movers.average')}</th>
                <th title={t('movers.relative_title')}>{t('movers.relative')}</th>
                <th>{t('movers.market_cap')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.symbol} className="qrow" onClick={() => onSelect(r.symbol)}>
                  <td className="sym ticker">{r.symbol}</td>
                  <td className="sym name">{r.name}</td>
                  <td className="num">{price(r.price)}</td>
                  <td className={`num ${tone(r.changePct ?? 0)}`}>{r.changePct == null ? '—' : pct(r.changePct)}</td>
                  <td className="num">{compact(r.volume)}</td>
                  <td className="num dim">{compact(r.avgVolume)}</td>
                  <td className="num relvol">
                    <span className="bar" style={{ width: `${Math.min((r.relVolume ?? 0) / maxRel, 1) * 100}%` }} />
                    <span className={(r.relVolume ?? 0) >= 2 ? 'strong' : ''}>
                      {r.relVolume == null ? '—' : `${num(r.relVolume)} ×`}
                    </span>
                  </td>
                  <td className="num dim">{compact(r.marketCap)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="dim note">
            {t('movers.note')}
          </p>
        </>
      )}
    </Panel>
  )
}
