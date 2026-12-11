import { optionsApi } from '../../api'
import { usePolling } from '../../hooks'
import { SERIES } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'
import { TimeChart } from './TimeChart'
import { XYChart } from './XYChart'

interface Props {
  symbol: string
  active: boolean
  onFocus: () => void
  onOptions: () => void
}

const pc = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)} %`)
const TERM_TICKS = [7, 30, 91, 182, 365, 730]
const termLabel = (d: number) => (d < 60 ? `${Math.round(d)} j` : d < 365 ? `${Math.round(d / 30.4)} m` : `${(d / 365).toFixed(d % 365 ? 1 : 0)} a`)

export function VolScreen({ symbol, active, onFocus, onOptions }: Props) {
  const { data, error, loading } = usePolling(() => optionsApi.ivol(symbol), 600_000, [symbol])
  const hvRows: [string, keyof NonNullable<typeof data>['hv']][] = [
    ['10 j', 'hv10'], ['20 j', 'hv20'], ['30 j', 'hv30'], ['60 j', 'hv60'], ['90 j', 'hv90'], ['1 an', 'hv252'],
  ]
  const ratio = data?.ivHvRatio
  return (
    <Panel
      code="IVOL"
      title={
        <>
          VOLATILITÉ · <span className="ticker">{symbol}</span> <span className="dim">{data?.name !== symbol ? data?.name : ''}</span>
        </>
      }
      right={
        <>
          <MockTag source={data?.source} />
          {data?.hasOptions && (
            <button className="link-btn" onClick={onOptions} title="Chaîne d'options (OMON)">
              OPTIONS ›
            </button>
          )}
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
    >
      <Status error={error} loading={loading && !data} />
      {loading && !data && <p className="dim note">Téléchargement de l'historique et des chaînes d'options (quelques secondes).</p>}
      {data && (
        <div className="ivol">
          <div className="omon-stats">
            {hvRows.map(([label, k]) => (
              <div key={k} className="stat">
                <span className="stat-label">Vol. historique {label}</span>
                <span className="stat-value">{pc(data.hv[k])}</span>
              </div>
            ))}
            <div className="stat hl">
              <span className="stat-label">Vol. implicite 30 j</span>
              <span className="stat-value">{data.hasOptions ? pc(data.iv30) : '—'}</span>
              <span className="stat-sub dim">
                {ratio == null
                  ? data.hasOptions ? '' : 'pas d’options cotées'
                  : `${ratio.toFixed(2)} × la vol. historique 20 j`}
              </span>
            </div>
          </div>
          {ratio != null && (
            <p className="dim note">
              {ratio > 1.15
                ? 'Le marché des options anticipe plus de mouvement que ce que le titre a connu ces 20 derniers jours.'
                : ratio < 0.85
                  ? 'Le marché des options anticipe moins de mouvement que ce que le titre a connu ces 20 derniers jours.'
                  : 'Volatilité implicite proche de la volatilité récente.'}
            </p>
          )}
          <div className="ivol-grid">
            <section className="ivol-cell">
              <header>
                VOLATILITÉ HISTORIQUE · <span className="dim">1 an, glissante, annualisée</span>
              </header>
              <div className="legend">
                <span><i style={{ background: SERIES[0] }} />20 séances</span>
                <span><i style={{ background: SERIES[1] }} />60 séances</span>
              </div>
              <TimeChart
                unit="%"
                series={[
                  { name: '20 séances', color: SERIES[0], points: data.hvSeries.hv20 },
                  { name: '60 séances', color: SERIES[1], points: data.hvSeries.hv60 },
                ]}
              />
            </section>
            <section className="ivol-cell">
              <header>
                STRUCTURE PAR ÉCHÉANCE · <span className="dim">vol. implicite à la monnaie</span>
              </header>
              {data.term.length ? (
                <XYChart
                  sqrtX
                  series={[{ name: 'VI à la monnaie', color: SERIES[0], points: data.term.map((t) => ({ x: t.days, y: t.iv })) }]}
                  xLabel={termLabel}
                  yLabel={(v) => `${v.toFixed(1)}`}
                  xTicks={TERM_TICKS.filter((d) => d <= Math.max(...data.term.map((t) => t.days)) * 1.1).map((d) => ({ x: d, label: termLabel(d) }))}
                />
              ) : (
                <NoOptions />
              )}
            </section>
            <section className="ivol-cell wide">
              <header>
                SMILE DE VOLATILITÉ ·{' '}
                <span className="dim">
                  {data.smile ? `échéance ${data.smile.expiry} (${data.smile.days} j), options hors de la monnaie` : ''}
                </span>
              </header>
              {data.smile && data.smile.points.length ? (
                <>
                  <div className="legend">
                    <span><i style={{ background: SERIES[1] }} />Puts (sous le cours)</span>
                    <span><i style={{ background: SERIES[0] }} />Calls (au-dessus du cours)</span>
                  </div>
                  <XYChart
                    series={[
                      { name: 'Puts', color: SERIES[1], points: data.smile.points.filter((p) => p.type === 'put').map((p) => ({ x: p.strike, y: p.iv })) },
                      { name: 'Calls', color: SERIES[0], points: data.smile.points.filter((p) => p.type === 'call').map((p) => ({ x: p.strike, y: p.iv })) },
                    ]}
                    xLabel={(v) => v.toFixed(v < 100 ? 1 : 0)}
                    yLabel={(v) => `${v.toFixed(1)}`}
                    marker={data.spot ? { x: data.spot, label: `cours ${data.spot.toFixed(2)}` } : undefined}
                  />
                </>
              ) : (
                <NoOptions />
              )}
            </section>
          </div>
          <p className="dim note">
            Volatilité historique : écart-type des variations quotidiennes, annualisé. Volatilité implicite : celle que
            reflète le prix des options. Un smile plus haut à gauche traduit une demande de protection contre la baisse.
          </p>
        </div>
      )}
    </Panel>
  )
}

function NoOptions() {
  return (
    <div className="status">
      Pas d'options cotées sur Yahoo pour ce titre (seulement les titres et indices américains). La volatilité historique
      reste disponible.
    </div>
  )
}
