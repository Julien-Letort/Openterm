import { useState } from 'react'
import { screensApi, type ScreenData, type ScreenRow } from '../../api'
import { screenText } from '../../ai'
import type { ScreenName } from '../../commands'
import { num, pct, percent, price, tone } from '../../format'
import { usePolling } from '../../hooks'
import { label, locale, rich, securityName, t } from '../../i18n'
import { diverging } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'
import { Spark } from './Spark'
import { XYChart } from './XYChart'
import { SERIES } from '../../palette'

export const HORIZONS = [
  { key: 'd1', scale: 3 },
  { key: 'w1', scale: 5 },
  { key: 'm1', scale: 8 },
  { key: 'ytd', scale: 25 },
  { key: 'y1', scale: 30 },
] as const
type HorizonKey = (typeof HORIZONS)[number]['key']
const horizonName = (key: HorizonKey) => t(`horizon.${key}`)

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
      title={t(`screen.${name}`)}
      right={
        <>
          <MockTag source={data?.source} />{' '}
          <span className="periods">
            {HORIZONS.map((h) => (
              <button key={h.key} className={h.key === horizon ? 'on' : ''} onClick={() => setHorizon(h.key)}>
                {horizonName(h.key)}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
      copy={data ? () => screenText(data) : undefined}
    >
      <Status error={error} loading={loading && !data} />
      {data && (
        <div className="screen">
          {data.heatmap && <Heatmap title={label(`group.${data.heatmap.name}`, data.heatmap.name)} rows={data.heatmap.rows} horizon={horizon} onSelect={onSelect} />}
          {data.matrix && <FxMatrix matrix={data.matrix} />}
          {data.term && data.term.length > 1 && <VixTerm term={data.term} />}
          <PerfTable data={data} horizon={horizon} sort={sort} onSort={setSort} onSelect={onSelect} />
          <p className="dim note">
            {rich('screen.note', { command: <b>^GSPC ^FCHI ^N225 COMP</b> })}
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
      if (k === 'name') return securityName(a.symbol, a.name).localeCompare(securityName(b.symbol, b.name), locale()) * (sort.desc ? -1 : 1)
      const va = a[k] ?? -Infinity
      const vb = b[k] ?? -Infinity
      return (sort.desc ? vb - va : va - vb) || 0
    })
  }
  const head = (key: HorizonKey | 'name', text: string) => (
    <th
      key={key}
      className={`sortable ${sort?.key === key ? 'sorted' : ''}`}
      onClick={() => onSort(sort?.key === key ? (sort.desc ? { key, desc: false } : null) : { key, desc: key !== 'name' })}
      title={t('screen.sort')}
    >
      {text}
      {sort?.key === key ? (sort.desc ? ' ▼' : ' ▲') : ''}
    </th>
  )
  return (
    <div className="scroll-x">
      <table className="qtable perf">
        {data.groups.map((g) => (
          <tbody key={g.name}>
            <tr className="group">
              {head('name', label(`group.${g.name}`, g.name))}
              <th>{t('common.last')}</th>
              {HORIZONS.map((h) => head(h.key, horizonName(h.key)))}
              <th>{t('screen.three_months')}</th>
            </tr>
            {sorted(g.rows).map((r) => (
              <tr key={r.symbol} className="qrow" onClick={() => onSelect(r.symbol)} title={r.symbol}>
                <td className="sym">{securityName(r.symbol, r.name)}</td>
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
    </div>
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
        {title} · <span className="ticker">{horizonName(horizon)}</span>
        <span className="dim"> · {t('screen.heatmap_scale', { scale: percent(h.scale, 0) })}</span>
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
              title={`${securityName(r.symbol, r.name)} (${r.symbol}) · ${horizonName(horizon)} · ${v == null ? t('common.na') : pct(v)}`}
            >
              <span className="tile-name">{securityName(r.symbol, r.name)}</span>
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
        {t('matrix.title')} · <span className="dim">{t('matrix.help')}</span>
      </header>
      <div className="scroll-x">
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
                      title={`1 ${base} = ${r == null ? t('common.na') : price(r)} ${quote} · ${horizonName('d1')} · ${c == null ? t('common.na') : pct(c)}`}
                    >
                      <span className="fx-rate">{num(r, r != null && r >= 100 ? 2 : 4)}</span>
                      <span className="fx-chg">{c == null ? '' : pct(c)}</span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function VixTerm({ term }: { term: NonNullable<ScreenData['term']> }) {
  const now = term.map((p) => ({ x: p.days, y: p.now }))
  const m1 = term.filter((p) => p.m1 != null).map((p) => ({ x: p.days, y: p.m1! }))
  const horizon = (days: number) => label(`vix.term.${days}`, t('common.days', { n: days }))
  const rising = term[term.length - 1].now > term[0].now
  return (
    <section className="vix-term">
      <header>
        {t('vix.title')} ·{' '}
        <span className="dim">
          {t('vix.help')} ·{' '}
          {rising ? t('vix.rising') : t('vix.falling')}
        </span>
      </header>
      <div className="legend">
        <span><i style={{ background: SERIES[0] }} />{t('snapshot.now')}</span>
        <span><i style={{ background: SERIES[1] }} />{t('snapshot.m1')}</span>
      </div>
      <div className="vix-chart">
        <XYChart
          sqrtX
          series={[
            { name: t('snapshot.now'), color: SERIES[0], points: now },
            { name: t('snapshot.m1'), color: SERIES[1], points: m1, dashed: true },
          ]}
          xLabel={horizon}
          yLabel={(v) => num(v, 1)}
          xTicks={term.map((p) => ({ x: p.days, label: horizon(p.days) }))}
        />
      </div>
    </section>
  )
}
