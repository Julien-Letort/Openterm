import { useState } from 'react'
import { macroApi, type MacroIndicator } from '../../api'
import { macroText } from '../../ai'
import type { MacroRegion } from '../../commands'
import { signed } from '../../format'
import { usePolling } from '../../hooks'
import { label, sourceName, t } from '../../i18n'
import { SERIES } from '../../palette'
import { MockTag, Panel, SourceTag, Status } from '../Panel'
import { TimeChart, formatDate, formatValue } from './TimeChart'

const REGIONS: MacroRegion[] = ['US', 'EU', 'FR']
const SPANS = [2, 5, 10] // années affichées

const indicatorName = (region: string, id: string) => label(`macro.${region}.${id}`, id)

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
          {t('eco.title')} · <span className="ticker">{t(`region.${region}`)}</span>
        </>
      }
      right={
        <>
          <SourceTag source={data?.source} />
          <span className="periods">
            {REGIONS.map((r) => (
              <button key={r} className={r === region ? 'on' : ''} onClick={() => onRegion(r)}>
                {t(`region.${r}`).toUpperCase()}
              </button>
            ))}
          </span>
          <span className="periods">
            {SPANS.map((s) => (
              <button key={s} className={s === span ? 'on' : ''} onClick={() => setSpan(s)}>
                {t('common.years_short', { n: s })}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
      copy={data ? () => macroText(data, policy.data) : undefined}
    >
      <div className="eco">
        <section className="eco-policy">
          <header>
            {t('eco.policy')} · <span className="dim">{t('eco.policy_help')}</span>
            <MockTag source={policy.data?.source} />
          </header>
          <Status error={policy.error} loading={policy.loading && !policy.data} />
          {policy.data && (
            <TimeChart
              unit="%"
              step
              legend
              series={policy.data.series.map((s, k) => ({
                name: label(`policy.${s.series}`, s.series),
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
          <p className="dim note">{t('eco.loading')}</p>
        )}
        {data && (
          <div className="eco-cards">
            {data.indicators.map((ind) => (
              <Card key={ind.id} region={data.region} ind={ind} span={span} />
            ))}
          </div>
        )}
        {!!data?.missing?.length && (
          <p className="note">{t('eco.missing', { names: data.missing.map((m) => indicatorName(data.region, m.id)).join(', ') })}</p>
        )}
        <p className="dim note">
          {t('eco.sources')}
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

function Card({ region, ind, span }: { region: string; ind: MacroIndicator; span: number }) {
  const name = indicatorName(region, ind.id)
  const note = label(`macro.${region}.${ind.id}.note`, '')
  const quarterly = ind.id === 'gdp'
  const delta = ind.prev ? ind.last.value - ind.prev.value : null
  const deltaTxt =
    delta == null
      ? ''
      : ind.unit === '%'
        ? t('common.bp', { n: signed(delta * 100, 0) })
        : ind.unit === 'k' ? `${signed(delta, 0)} k` : t('common.bp', { n: signed(delta, 0) })
  return (
    <article className="eco-card" title={`${note} · ${sourceName(ind.source)} ${ind.series}`}>
      <header>
        <span className="eco-name">{name}</span>
        <span className="dim">{formatDate(ind.last.date, quarterly)}</span>
      </header>
      <div className="eco-figures">
        <span className="eco-value">{formatValue(ind.last.value, ind.unit)}</span>
        <span className="dim">
          {delta != null && (
            <>
              {delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {t('eco.versus', { change: deltaTxt, date: formatDate(ind.prev!.date, quarterly) })}
            </>
          )}
          {ind.yearAgo && (
            <>
              <br />
              {t('eco.year_ago', { value: formatValue(ind.yearAgo.value, ind.unit) })}
            </>
          )}
        </span>
      </div>
      <div className="eco-chart">
        <TimeChart compact quarterly={quarterly} unit={ind.unit}
          series={[{ name, color: SERIES[0], points: recent(ind.points, span) }]} />
      </div>
      <footer className="dim">
        {note}
        <span className="touch-only"> · {sourceName(ind.source)} {ind.series}</span>
      </footer>
    </article>
  )
}
