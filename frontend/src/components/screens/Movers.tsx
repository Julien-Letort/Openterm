import { optionsApi } from '../../api'
import type { MoverKind } from '../../commands'
import { compact, pct, price, tone } from '../../format'
import { usePolling } from '../../hooks'
import { MockTag, Panel, Status } from '../Panel'

interface Props {
  kind: MoverKind
  active: boolean
  onKind: (k: MoverKind) => void
  onSelect: (symbol: string) => void
  onFocus: () => void
}

const KINDS: { key: MoverKind; label: string }[] = [
  { key: 'ACTIFS', label: 'PLUS ACTIVES' },
  { key: 'HAUSSES', label: 'PLUS FORTES HAUSSES' },
  { key: 'BAISSES', label: 'PLUS FORTES BAISSES' },
]

export function Movers({ kind, active, onKind, onSelect, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => optionsApi.movers(kind), 120_000, [kind])
  const maxRel = Math.max(2, ...(data?.rows.map((r) => r.relVolume ?? 0) ?? []))
  return (
    <Panel
      code="MOST"
      title={<>VALEURS AMÉRICAINES · <span className="ticker">{KINDS.find((k) => k.key === kind)?.label}</span></>}
      right={
        <>
          <MockTag source={data?.source} />
          <span className="periods">
            {KINDS.map((k) => (
              <button key={k.key} className={k.key === kind ? 'on' : ''} onClick={() => onKind(k.key)}>
                {k.label}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
    >
      <Status error={error} loading={loading && !data} empty={data?.rows.length === 0} />
      {data && (
        <>
          <table className="qtable movers">
            <thead>
              <tr>
                <th>TICKER</th>
                <th className="left">NOM</th>
                <th>DERNIER</th>
                <th>VAR %</th>
                <th>VOLUME</th>
                <th>MOY. 3 MOIS</th>
                <th title="Volume du jour divisé par le volume moyen sur 3 mois">VOL. RELATIF</th>
                <th>CAPITALISATION</th>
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
                      {r.relVolume == null ? '—' : `${r.relVolume.toFixed(2)} ×`}
                    </span>
                  </td>
                  <td className="num dim">{compact(r.marketCap)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="dim note">
            Marché américain, d'après les écrans de Yahoo · volume relatif ≥ 2 × en gras · cliquez sur une ligne pour ouvrir
            le titre, puis tapez OMON pour ses options.
          </p>
        </>
      )}
    </Panel>
  )
}
