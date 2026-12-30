import { useEffect, useRef, useState } from 'react'
import { screensApi, type CurveData } from '../../api'
import { curveText } from '../../ai'
import type { Region } from '../../commands'
import { day, num, percent } from '../../format'
import { usePolling } from '../../hooks'
import { label, t, tenor } from '../../i18n'
import { SERIES } from '../../palette'
import { MOBILE, useMedia } from '../../media'
import { useReadout } from '../../touch'
import { Panel, SourceTag, Status } from '../Panel'

interface Props {
  region: Region
  active: boolean
  onRegion: (r: Region) => void
  onFocus: () => void
}

const bp = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Math.round(v)}`)

export function YieldCurve({ region, active, onRegion, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => screensApi.curve(region), 600_000, [region])
  return (
    <Panel
      code="YCRV"
      title={
        <>
          {t('curve.title')} · <span className="ticker">{t(`curve.label.${region}`)}</span>
        </>
      }
      right={
        <>
          <SourceTag source={data?.source} />{' '}
          <span className="periods">
            {(['US', 'EU'] as Region[]).map((r) => (
              <button key={r} className={r === region ? 'on' : ''} onClick={() => onRegion(r)}>
                {t(`region.${r}`).toUpperCase()}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
      copy={data ? () => curveText(data) : undefined}
    >
      <Status error={error} loading={loading && !data} />
      {data && (
        <div className="curve">
          <CurveChart data={data} />
          <CurveTable data={data} />
        </div>
      )}
    </Panel>
  )
}

function CurveChart({ data }: { data: CurveData }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 300 })
  const [hover, setHover, readout] = useReadout(box)
  const mobile = useMedia(MOBILE)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const tenors = data.curves[0]?.points.map((p) => p.tenor) ?? []
  const values = data.curves.flatMap((c) => c.points.map((p) => p.value)).filter((v): v is number => v != null)
  if (!tenors.length || !values.length)
    return (
      <div className="curve-chart">
        <div ref={box} className="curve-plot" />
      </div>
    )

  // Échelle verticale « ronde » au quart de point.
  const lo = Math.floor((Math.min(...values) - 0.1) * 4) / 4
  const hi = Math.ceil((Math.max(...values) + 0.1) * 4) / 4
  const W = Math.max(size.w, 300)
  const tight = mobile && W < 480 // la légende nomme déjà les courbes : on ne garde que les valeurs
  const m = { l: 44, r: tight ? 64 : 150, t: 14, b: 26 }
  const H = Math.max(size.h, 160)
  const iw = W - m.l - m.r
  const ih = H - m.t - m.b
  // Maturités régulièrement espacées : lisibles, comme sur les terminaux de marché.
  const x = (i: number) => m.l + (tenors.length === 1 ? iw / 2 : (i / (tenors.length - 1)) * iw)
  const y = (v: number) => m.t + ((hi - v) / (hi - lo)) * ih
  const step = hi - lo > 3 ? 1 : hi - lo > 1.5 ? 0.5 : 0.25
  const ticks: number[] = []
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(+t.toFixed(2))

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((px - m.l) / iw) * (tenors.length - 1))
    setHover(i >= 0 && i < tenors.length ? i : null)
  }

  // Étiquettes directes en bout de courbe, écartées pour ne pas se chevaucher.
  const ends = data.curves
    .map((c, k) => {
      const last = [...c.points].reverse().find((p) => p.value != null)
      return { k, label: t(`snapshot.${c.id}`), v: last?.value ?? null, y: last?.value != null ? y(last.value) : 0 }
    })
    .filter((e) => e.v != null)
    .sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14

  return (
    <div className="curve-chart">
      <div className="legend">
        {data.curves.map((c, k) => (
          <span key={c.id}>
            <i style={{ background: SERIES[k] }} />
            {t(`snapshot.${c.id}`)} <span className="dim">{day(c.date)}</span>
          </span>
        ))}
      </div>
      <div ref={box} className="curve-plot">
      <svg width={W} height={H} {...readout(onMove)} role="img"
        aria-label={`${t('curve.title')} · ${label(`curve.label.${data.region}`, data.region)}`}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} className="grid-line" />
            <text x={m.l - 6} y={y(v) + 4} className="axis" textAnchor="end">
              {num(v)}
            </text>
          </g>
        ))}
        {tenors.map((code, i) => (
          <text key={code} x={x(i)} y={H - 8} className="axis" textAnchor="middle">
            {tenor(code)}
          </text>
        ))}
        {data.curves.map((c, k) => {
          const d = c.points
            .map((p, i) => (p.value == null ? null : `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`))
            .filter(Boolean)
            .join(' ')
          return <polyline key={c.id} points={d} fill="none" stroke={SERIES[k]} strokeWidth={2}
            strokeLinejoin="round" opacity={k === 0 ? 1 : 0.85} />
        })}
        {ends.map((e) => (
          <g key={e.label}>
            <line x1={m.l + iw + 4} x2={m.l + iw + 14} y1={e.y} y2={e.y} stroke={SERIES[e.k]} strokeWidth={2} />
            <text x={m.l + iw + 18} y={e.y + 4} className="end-label">
              {tight ? '' : `${e.label} `}{percent(e.v)}
            </text>
          </g>
        ))}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ih} className="hairline" />
            {data.curves.map((c, k) => {
              const v = c.points[hover]?.value
              return v == null ? null : (
                <circle key={c.id} cx={x(hover)} cy={y(v)} r={4} fill={SERIES[k]} stroke="#000" strokeWidth={2} />
              )
            })}
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="tip" style={{ left: Math.min(x(hover) + 12, W - 190), top: m.t + 4 }}>
          <div className="tip-head">{tenor(tenors[hover])}</div>
          {data.curves.map((c, k) => (
            <div key={c.id} className="tip-row">
              <i style={{ background: SERIES[k] }} />
              <b>{percent(c.points[hover]?.value)}</b> <span className="dim">{t(`snapshot.${c.id}`)}</span>
            </div>
          ))}
        </div>
      )}
      </div>
    </div>
  )
}

function CurveTable({ data }: { data: CurveData }) {
  const [now, m1, y1] = data.curves
  const tenors = now.points.map((p) => p.tenor)
  const val = (c: (typeof data.curves)[number] | undefined, i: number) => c?.points[i]?.value ?? null
  const diff = (a: number | null, b: number | null) => (a == null || b == null ? null : (a - b) * 100)
  return (
    <div className="curve-tables">
      <table className="qtable ctable">
        <thead>
          <tr>
            <th>{t('curve.rates')}</th>
            {tenors.map((code) => (
              <th key={code}>{tenor(code)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[now, m1, y1].filter(Boolean).map((c) => (
            <tr key={c.id}>
              <td className="sym">{t(`snapshot.${c.id}`)}</td>
              {tenors.map((code, i) => (
                <td key={code} className="num">{num(val(c, i))}</td>
              ))}
            </tr>
          ))}
          <tr className="sep">
            <td className="sym">{t('curve.change_1m')}</td>
            {tenors.map((code, i) => (
              <td key={code} className="num">{bp(diff(val(now, i), val(m1, i)))}</td>
            ))}
          </tr>
          <tr>
            <td className="sym">{t('curve.change_1y')}</td>
            {tenors.map((code, i) => (
              <td key={code} className="num">{bp(diff(val(now, i), val(y1, i)))}</td>
            ))}
          </tr>
        </tbody>
      </table>
      <table className="qtable stable">
        <thead>
          <tr>
            <th>{t('curve.slope')}</th>
            <th>{t('common.last')}</th>
            <th>{t('curve.month')}</th>
            <th>{t('curve.year')}</th>
          </tr>
        </thead>
        <tbody>
          {data.spreads.map((s) => (
            <tr key={s.name}>
              <td className="sym">{tenor(s.name)}</td>
              <td className="num">{bp(s.now)}</td>
              <td className="num">{bp(s.m1)}</td>
              <td className="num">{bp(s.y1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim note">
        {t('curve.note', { value: percent(0.01) })}
      </p>
    </div>
  )
}
