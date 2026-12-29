import { useEffect, useRef, useState } from 'react'
import { useReadout } from '../../touch'

export interface XYSeries {
  name: string
  color: string
  points: { x: number; y: number }[]
  dashed?: boolean
}

interface Props {
  series: XYSeries[]
  xLabel: (x: number) => string
  yLabel: (y: number) => string
  /** Graduations horizontales imposées (sinon calculées). */
  xTicks?: { x: number; label: string }[]
  /** Échelle racine carrée : resserre les grandes valeurs (échéances de 1 semaine à 2 ans). */
  sqrtX?: boolean
  /** Repère vertical, ex. le cours du sous-jacent sur le smile. */
  marker?: { x: number; label: string }
}

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(target, 1)
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const n = raw / pow
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pow
}

/** Courbes à abscisse numérique, avec réticule qui donne la valeur de chaque série au point survolé. */
export function XYChart({ series, xLabel, yLabel, xTicks, sqrtX, marker }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 400, h: 200 })
  const [hover, setHover, readout] = useReadout(box)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const all = series.flatMap((s) => s.points)
  if (!all.length) return <div ref={box} className="tchart" />

  const tx = (v: number) => (sqrtX ? Math.sqrt(Math.max(v, 0)) : v)
  let x0 = Math.min(...all.map((p) => p.x))
  let x1 = Math.max(...all.map((p) => p.x))
  if (marker) {
    x0 = Math.min(x0, marker.x)
    x1 = Math.max(x1, marker.x)
  }
  if (x0 === x1) {
    x0 -= 1
    x1 += 1
  }
  let lo = Math.min(...all.map((p) => p.y))
  let hi = Math.max(...all.map((p) => p.y))
  const pad = Math.max((hi - lo) * 0.1, 0.5)
  const ys = niceStep(hi - lo + 2 * pad, 4)
  lo = Math.floor((lo - pad) / ys) * ys
  hi = Math.ceil((hi + pad) / ys) * ys
  const yt: number[] = []
  for (let v = lo; v <= hi + ys / 2; v += ys) yt.push(+v.toFixed(6))

  const m = { l: 42, r: 12, t: 10, b: 22 }
  const W = Math.max(size.w, 160)
  const H = Math.max(size.h, 100)
  const iw = W - m.l - m.r
  const ih = H - m.t - m.b
  const x = (v: number) => m.l + ((tx(v) - tx(x0)) / (tx(x1) - tx(x0))) * iw
  const y = (v: number) => m.t + ((hi - v) / (hi - lo)) * ih

  const ticks =
    xTicks ??
    (() => {
      const st = niceStep(x1 - x0, 6)
      const out = []
      for (let v = Math.ceil(x0 / st) * st; v <= x1; v += st) out.push({ x: v, label: xLabel(v) })
      return out
    })()

  const xs = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b)
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    let best = xs[0]
    for (const v of xs) if (Math.abs(x(v) - px) < Math.abs(x(best) - px)) best = v
    setHover(best)
  }
  // Valeur d'une série au point survolé : point exact, sinon rien (pas d'extrapolation).
  const at = (s: XYSeries, v: number) => s.points.find((p) => p.x === v)

  return (
    <div ref={box} className="tchart">
      <svg width={W} height={H} {...readout(onMove)} role="img"
        aria-label={series.map((s) => s.name).join(', ')}>
        {yt.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} className="grid-line" />
            <text x={m.l - 5} y={y(v) + 4} className="axis" textAnchor="end">
              {yLabel(v)}
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          // Étiquette collée au bord droit : alignée à droite pour ne pas être coupée.
          <text key={t.x} x={x(t.x)} y={H - 6} className="axis" textAnchor={x(t.x) > W - 40 ? 'end' : 'middle'}>
            {t.label}
          </text>
        ))}
        {marker && (
          <g>
            <line x1={x(marker.x)} x2={x(marker.x)} y1={m.t} y2={m.t + ih} className="marker-line" />
            <text x={x(marker.x) + 4} y={m.t + 10} className="axis marker-label">
              {marker.label}
            </text>
          </g>
        )}
        {series.map((s) => (
          <g key={s.name}>
            <polyline
              points={s.points.map((p) => `${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ')}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.dashed ? '5 4' : undefined}
              strokeLinejoin="round"
            />
            {s.points.length <= 12 &&
              s.points.map((p) => <circle key={p.x} cx={x(p.x)} cy={y(p.y)} r={3} fill={s.color} />)}
          </g>
        ))}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ih} className="hairline" />
            {series.map((s) => {
              const p = at(s, hover)
              return p ? <circle key={s.name} cx={x(p.x)} cy={y(p.y)} r={4.5} fill={s.color} stroke="#000" strokeWidth={2} /> : null
            })}
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="tip" style={{ left: Math.max(0, Math.min(x(hover) + 10, W - 170)), top: m.t }}>
          <div className="tip-head">{xLabel(hover)}</div>
          {series.map((s) => {
            const p = at(s, hover)
            return p ? (
              <div key={s.name} className="tip-row">
                {series.length > 1 && <i style={{ background: s.color }} />}
                <b>{yLabel(p.y)}</b> {series.length > 1 && <span className="dim">{s.name}</span>}
              </div>
            ) : null
          })}
        </div>
      )}
    </div>
  )
}
