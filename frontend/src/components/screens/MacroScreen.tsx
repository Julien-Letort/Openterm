import { useState } from 'react'
import { macroApi, type MacroIndicator } from '../../api'
import type { MacroRegion } from '../../commands'
import { usePolling } from '../../hooks'
import { SERIES } from '../../palette'
import { Panel, Status } from '../Panel'
import { TimeChart, formatDate, formatValue } from './TimeChart'

const REGIONS: { key: MacroRegion; label: string }[] = [
  { key: 'US', label: 'ÉTATS-UNIS' },
  { key: 'EU', label: 'ZONE EURO' },
  { key: 'FR', label: 'FRANCE' },
]
const SPANS = [
  { key: 2, label: '2A' },
  { key: 5, label: '5A' },
  { key: 10, label: '10A' },
]

interface Props {
  region: MacroRegion
  active: boolean
  onRegion: (r: MacroRegion) => void
  onFocus: () => void
}

/** Garde les points des `years` dernières années. */
function recent<T extends { date: string }>(points: T[], years: number): T[] {
  const cutoff = new Date()
  cutoff.setFullYear(cutoff.getFullYear() - years)
  const iso = cutoff.toISOString().slice(0, 10)
  return points.filter((p) => p.date >= iso)
}

export function MacroScreen({ region, active, onRegion, onFocus }: Props) {
  const [span, setSpan] = useState(5)
  const { data, error, loading } = usePolling(() => macroApi.region(region), 3_600_000, [region])
  const policy = usePolling(() => macroApi.policy(), 3_600_000, [])

  return (
    <Panel
      code="ECO"
      title={
        <>
          ÉCONOMIE · <span className="ticker">{data?.label ?? region}</span>
        </>
      }
      right={
        <>
          {data && <span className={data.source === 'SIMULÉ' ? 'mock-tag' : 'dim'}>{data.source}</span>}
          <span className="periods">
            {REGIONS.map((r) => (
              <button key={r.key} className={r.key === region ? 'on' : ''} onClick={() => onRegion(r.key)}>
                {r.label}
              </button>
            ))}
          </span>
          <span className="periods">
            {SPANS.map((s) => (
              <button key={s.key} className={s.key === span ? 'on' : ''} onClick={() => setSpan(s.key)}>
                {s.label}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
    >
      <div className="eco">
        <section className="eco-policy">
          <header>
            TAUX DIRECTEURS · <span className="dim">Fed et BCE, en %</span>
            {policy.data?.source === 'SIMULÉ' && <span className="mock-tag">SIMULÉ</span>}
          </header>
          <Status error={policy.error} loading={policy.loading && !policy.data} />
          {policy.data && (
            <TimeChart
              unit="%"
              step
              series={policy.data.series.map((s, k) => ({
                name: s.name,
                color: SERIES[k],
                points: withStart(s.points, span),
              }))}
            />
          )}
        </section>
        <Status
          error={error}
          loading={loading && !data}
        />
        {loading && !data && (
          <p className="dim note">Premier chargement : téléchargement des séries FRED et BCE (10 à 20 secondes).</p>
        )}
        {data && (
          <div className="eco-cards">
            {data.indicators.map((ind) => (
              <Card key={ind.id} ind={ind} span={span} />
            ))}
          </div>
        )}
        {!!data?.missing?.length && (
          <p className="note">Indisponible pour le moment : {data.missing.map((m) => m.name).join(', ')}.</p>
        )}
        <p className="dim note">
          Sources : FRED (Réserve fédérale de Saint-Louis, Eurostat) et BCE · mises à jour mensuelles ou trimestrielles,
          rafraîchies toutes les 6 heures.
        </p>
      </div>
    </Panel>
  )
}

/** Pour un escalier, on reprend la valeur en vigueur au début de la fenêtre. */
function withStart(points: { date: string; value: number }[], years: number) {
  const inside = recent(points, years)
  const before = points.filter((p) => p.date < (inside[0]?.date ?? '')).at(-1)
  if (!before) return inside
  const start = new Date()
  start.setFullYear(start.getFullYear() - years)
  return [{ date: start.toISOString().slice(0, 10), value: before.value }, ...inside]
}

function Card({ ind, span }: { ind: MacroIndicator; span: number }) {
  const quarterly = ind.id === 'gdp'
  const delta = ind.prev ? ind.last.value - ind.prev.value : null
  const deltaTxt =
    delta == null
      ? ''
      : ind.unit === '%'
        ? `${delta > 0 ? '+' : ''}${(delta * 100).toFixed(0)} pb`
        : `${delta > 0 ? '+' : ''}${Math.round(delta)}${ind.unit === 'k' ? ' k' : ' pb'}`
  return (
    <article className="eco-card" title={`${ind.note} · ${ind.source} ${ind.series}`}>
      <header>
        <span className="eco-name">{ind.name}</span>
        <span className="dim">{formatDate(ind.last.date, quarterly)}</span>
      </header>
      <div className="eco-figures">
        <span className="eco-value">{formatValue(ind.last.value, ind.unit)}</span>
        <span className="dim">
          {delta != null && (
            <>
              {delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {deltaTxt} vs {formatDate(ind.prev!.date, quarterly)}
            </>
          )}
          {ind.yearAgo && (
            <>
              <br />
              il y a 1 an : {formatValue(ind.yearAgo.value, ind.unit)}
            </>
          )}
        </span>
      </div>
      <div className="eco-chart">
        <TimeChart compact quarterly={quarterly} unit={ind.unit}
          series={[{ name: ind.name, color: SERIES[0], points: recent(ind.points, span) }]} />
      </div>
      <footer className="dim">{ind.note}</footer>
    </article>
  )
}
