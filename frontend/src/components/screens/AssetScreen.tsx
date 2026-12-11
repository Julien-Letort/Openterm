import { useState } from 'react'
import { screensApi, type ScreenData, type ScreenRow } from '../../api'
import type { ScreenName } from '../../commands'
import { pct, price, tone } from '../../format'
import { usePolling } from '../../hooks'
import { diverging } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'
import { Spark } from './Spark'
import { XYChart } from './XYChart'
import { SERIES } from '../../palette'

export const HORIZONS = [
  { key: 'd1', label: '1J', scale: 3 },
  { key: 'w1', label: '1S', scale: 5 },
  { key: 'm1', label: '1M', scale: 8 },
  { key: 'ytd', label: 'YTD', scale: 25 },
  { key: 'y1', label: '1A', scale: 30 },
] as const
type HorizonKey = (typeof HORIZONS)[number]['key']

interface Props {
  name: ScreenName
  active: boolean
  onSelect: (symbol: string) => void
  onFocus: () => void
}

export function AssetScreen({ name, active, onSelect, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => screensApi.screen(name), 120_000, [name])
  const [horizon, setHorizon] = useState<HorizonKey>('d1')
  const [sort, setSort] = useState<{ key: HorizonKey | 'name'; desc: boolean } | null>(null)

  return (
    <Panel
      code={name}
      title={data?.title ?? name}
      right={
        <>
          <MockTag source={data?.source} />{' '}
          <span className="periods">
            {HORIZONS.map((h) => (
              <button key={h.key} className={h.key === horizon ? 'on' : ''} onClick={() => setHorizon(h.key)}>
                {h.label}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
    >
      <Status error={error} loading={loading && !data} />
      {data && (
        <div className="screen">
          {data.heatmap && <Heatmap title={data.heatmap.name} rows={data.heatmap.rows} horizon={horizon} onSelect={onSelect} />}
          {data.matrix && <FxMatrix matrix={data.matrix} />}
          {data.term && data.term.length > 1 && <VixTerm term={data.term} />}
          <PerfTable data={data} horizon={horizon} sort={sort} onSort={setSort} onSelect={onSelect} />
          <p className="dim note">
            Cliquez sur une ligne pour ouvrir le titre · Comparez avec par ex. <b>^GSPC ^FCHI ^N225 COMP</b> · Données
            quotidiennes, mini-courbe sur 3 mois.
          </p>
        </div>
      )}
    </Panel>
  )
}

function PerfCell({ v, hl }: { v?: number | null; hl: boolean }) {
  if (v == null) return <td className="num dim">—</td>
  return <td className={`num ${tone(v)} ${hl ? 'hl' : ''}`}>{pct(v)}</td>
}

function PerfTable({
  data,
  horizon,
  sort,
  onSort,
  onSelect,
}: {
  data: ScreenData
  horizon: HorizonKey
  sort: { key: HorizonKey | 'name'; desc: boolean } | null
  onSort: (s: { key: HorizonKey | 'name'; desc: boolean } | null) => void
  onSelect: (symbol: string) => void
}) {
  const sorted = (rows: ScreenRow[]) => {
    if (!sort) return rows
    const k = sort.key
    return [...rows].sort((a, b) => {
      if (k === 'name') return a.name.localeCompare(b.name) * (sort.desc ? -1 : 1)
      const va = a[k] ?? -Infinity
      const vb = b[k] ?? -Infinity
      return (sort.desc ? vb - va : va - vb) || 0
    })
  }
  const head = (key: HorizonKey | 'name', label: string) => (
    <th
      key={key}
      className={`sortable ${sort?.key === key ? 'sorted' : ''}`}
      onClick={() => onSort(sort?.key === key ? (sort.desc ? { key, desc: false } : null) : { key, desc: key !== 'name' })}
      title="Trier"
    >
      {label}
      {sort?.key === key ? (sort.desc ? ' ▼' : ' ▲') : ''}
    </th>
  )
  return (
    <table className="qtable perf">
      {data.groups.map((g) => (
        <tbody key={g.name}>
          <tr className="group">
            {head('name', g.name)}
            <th>DERNIER</th>
            {HORIZONS.map((h) => head(h.key, h.label))}
            <th>3 MOIS</th>
          </tr>
          {sorted(g.rows).map((r) => (
            <tr key={r.symbol} className="qrow" onClick={() => onSelect(r.symbol)} title={r.symbol}>
              <td className="sym">{r.name}</td>
              <td className="num">{price(r.price)}</td>
              {HORIZONS.map((h) => (
                <PerfCell key={h.key} v={r[h.key]} hl={h.key === horizon} />
              ))}
              <td className="sparkcell">
                <Spark values={r.spark} />
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  )
}

function Heatmap({
  title,
  rows,
  horizon,
  onSelect,
}: {
  title: string
  rows: ScreenRow[]
  horizon: HorizonKey
  onSelect: (symbol: string) => void
}) {
  const h = HORIZONS.find((x) => x.key === horizon)!
  const sorted = [...rows].sort((a, b) => (b[horizon] ?? -Infinity) - (a[horizon] ?? -Infinity))
  return (
    <section className="heatmap">
      <header>
        {title} · <span className="ticker">{h.label}</span>
        <span className="dim"> · gris = stable, vert/rouge saturé à ±{h.scale} %</span>
      </header>
      <div className="tiles">
        {sorted.map((r) => {
          const v = r[horizon]
          return (
            <button
              key={r.symbol}
              className="tile"
              style={{ background: diverging(v, h.scale) }}
              onClick={() => onSelect(r.symbol)}
              title={`${r.name} (${r.symbol}) · ${h.label} : ${v == null ? 'n/d' : pct(v)}`}
            >
              <span className="tile-name">{r.name}</span>
              <span className="tile-val">{v == null ? '—' : pct(v)}</span>
              <span className="tile-sym">{r.symbol}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function FxMatrix({ matrix }: { matrix: NonNullable<ScreenData['matrix']> }) {
  const { currencies: cur, rate, change } = matrix
  return (
    <section className="fxm">
      <header>
        MATRICE DES DEVISES · <span className="dim">1 unité de la ligne = x unités de la colonne · fond : variation 1 jour</span>
      </header>
      <table>
        <thead>
          <tr>
            <th />
            {cur.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cur.map((base, i) => (
            <tr key={base}>
              <th>{base}</th>
              {cur.map((quote, j) => {
                const r = rate[i][j]
                const c = change[i][j]
                if (i === j) return <td key={quote} className="diag" />
                return (
                  <td
                    key={quote}
                    style={{ background: diverging(c, 1) }}
                    title={`1 ${base} = ${r == null ? 'n/d' : price(r)} ${quote} · 1J : ${c == null ? 'n/d' : pct(c)}`}
                  >
                    <span className="fx-rate">{r == null ? '—' : r >= 100 ? r.toFixed(2) : r.toFixed(4)}</span>
                    <span className="fx-chg">{c == null ? '' : pct(c)}</span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function VixTerm({ term }: { term: NonNullable<ScreenData['term']> }) {
  const now = term.map((t) => ({ x: t.days, y: t.now }))
  const m1 = term.filter((t) => t.m1 != null).map((t) => ({ x: t.days, y: t.m1! }))
  const rising = term[term.length - 1].now > term[0].now
  return (
    <section className="vix-term">
      <header>
        COURBE DU VIX ·{' '}
        <span className="dim">
          volatilité attendue du S&P 500 selon l'horizon ·{' '}
          {rising ? 'croissante : marché plutôt calme' : 'décroissante : tension à court terme'}
        </span>
      </header>
      <div className="legend">
        <span><i style={{ background: SERIES[0] }} />Dernier</span>
        <span><i style={{ background: SERIES[1] }} />Il y a 1 mois</span>
      </div>
      <div className="vix-chart">
        <XYChart
          sqrtX
          series={[
            { name: 'Dernier', color: SERIES[0], points: now },
            { name: 'Il y a 1 mois', color: SERIES[1], points: m1, dashed: true },
          ]}
          xLabel={(d) => term.find((t) => t.days === d)?.label ?? `${d} j`}
          yLabel={(v) => v.toFixed(1)}
          xTicks={term.map((t) => ({ x: t.days, label: t.label }))}
        />
      </div>
    </section>
  )
}
