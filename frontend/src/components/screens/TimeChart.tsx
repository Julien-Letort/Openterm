import { useEffect, useMemo, useRef, useState } from 'react'
import { num, percent, signed } from '../../format'
import { locale, t } from '../../i18n'
import { MOBILE, useMedia } from '../../media'
import { useReadout } from '../../touch'

export interface TimeSeries {
  name: string
  color: string
  points: { date: string; value: number }[]
}

interface Props {
  series: TimeSeries[]
  unit: string
  /** Escalier (taux directeurs : la valeur tient jusqu'au changement suivant). */
  step?: boolean
  /** Version réduite pour les cartes : peu de graduations, pas d'étiquettes en bout de courbe. */
  compact?: boolean
  /** Pour les données trimestrielles, la date s'affiche « T3 2026 » (« Q3 2026 » en anglais). */
  quarterly?: boolean
  /** Nomme les courbes au-dessus du graphique quand il est trop étroit pour les nommer en bout de courbe. */
  legend?: boolean
}

export function formatValue(v: number | null | undefined, unit: string): string {
  if (v == null || Number.isNaN(v)) return '—'
  if (unit === 'k') return `${signed(v, 0)} k`
  if (unit === 'pb') return t('common.bp', { n: num(v, 0) })
  return percent(v)
}

export function formatDate(iso: string, quarterly = false): string {
  const d = new Date(iso + 'T00:00:00')
  if (quarterly) return t('common.quarter', { q: Math.floor(d.getMonth() / 3) + 1, year: d.getFullYear() })
  return d.toLocaleDateString(locale(), { month: 'short', year: 'numeric' })
}

const ts = (iso: string) => new Date(iso + 'T00:00:00').getTime()
/** Date locale AAAA-MM-JJ (toISOString passerait en UTC et pourrait reculer d'un jour). */
const isoLocal = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(target, 1)
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pow
}

/** Valeur de la série à une date : dernier point publié à cette date ou avant. */
function valueAt(points: TimeSeries['points'], at: number): { date: string; value: number } | null {
  let best = null
  for (const p of points) {
    if (ts(p.date) <= at) best = p
    else break
  }
  return best
}

export function TimeChart({ series, unit, step, compact, quarterly, legend }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 300, h: 100 })
  const [hoverT, setHoverT, readout] = useReadout(box)
  const mobile = useMedia(MOBILE)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const geo = useMemo(() => {
    const all = series.flatMap((s) => s.points)
    if (!all.length) return null
    const t0 = Math.min(...all.map((p) => ts(p.date)))
    // Un escalier se prolonge jusqu'à aujourd'hui : le taux reste en vigueur.
    const t1 = Math.max(...all.map((p) => ts(p.date)), step ? Date.now() : 0)
    let lo = Math.min(...all.map((p) => p.value))
    let hi = Math.max(...all.map((p) => p.value))
    if (lo === hi) {
      lo -= 1
      hi += 1
    }
    const ys = niceStep(hi - lo, compact ? 2 : 5)
    lo = Math.floor(lo / ys) * ys
    hi = Math.ceil(hi / ys) * ys
    const ticks: number[] = []
    for (let v = lo; v <= hi + ys / 2; v += ys) ticks.push(+v.toFixed(6))
    return { t0, t1, lo, hi, ticks }
  }, [series, step, compact])

  const W = Math.max(size.w, 120)
  const tight = mobile && !compact && W < 480
  const named = tight && legend
  const m = compact ? { l: 36, r: 6, t: 6, b: 16 } : { l: 44, r: tight ? 64 : 150, t: named ? 28 : 10, b: 22 }
  const H = Math.max(size.h, 60)
  const iw = W - m.l - m.r
  const ih = H - m.t - m.b

  if (!geo) return <div ref={box} className="tchart" />
  const x = (at: number) => m.l + ((at - geo.t0) / (geo.t1 - geo.t0 || 1)) * iw
  const y = (v: number) => m.t + ((geo.hi - v) / (geo.hi - geo.lo)) * ih
  const fmtTick = (v: number) => num(v, unit === 'k' || unit === 'pb' ? 0 : Math.abs(geo.hi - geo.lo) < 2 ? 2 : 1)

  const path = (s: TimeSeries) => {
    let d = ''
    s.points.forEach((p, i) => {
      const px = x(ts(p.date)).toFixed(1)
      const py = y(p.value).toFixed(1)
      if (i === 0) d += `M${px},${py}`
      else d += step ? `H${px}V${py}` : `L${px},${py}`
    })
    if (step && s.points.length) d += `H${x(geo.t1).toFixed(1)}`
    return d
  }

  // Graduations horizontales : début de chaque année (ou une sur deux si serré).
  const years: number[] = []
  const y0 = new Date(geo.t0).getFullYear() + 1
  const y1 = new Date(geo.t1).getFullYear()
  const every = Math.max(1, Math.ceil((y1 - y0 + 1) / (compact ? 3 : tight ? 5 : 10)))
  for (let yr = y0; yr <= y1; yr += every) years.push(yr)

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    if (px < m.l || px > m.l + iw) return setHoverT(null)
    // On s'aimante sur le point publié le plus proche de la première série.
    const at = geo.t0 + ((px - m.l) / iw) * (geo.t1 - geo.t0)
    const pts = series[0].points
    let best = ts(pts[0].date)
    for (const p of pts) if (Math.abs(ts(p.date) - at) < Math.abs(best - at)) best = ts(p.date)
    setHoverT(step ? at : best)
  }

  const ends = compact
    ? []
    : series
        .map((s, k) => {
          const last = s.points.at(-1)
          return last ? { k, name: s.name, v: last.value, y: y(last.value) } : null
        })
        .filter((e): e is NonNullable<typeof e> => e != null)
        .sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14

  const hovered = hoverT == null ? [] : series.map((s) => valueAt(s.points, hoverT))

  return (
    <div ref={box} className={`tchart ${compact ? 'compact' : ''}`}>
      {named && (
        <div className="legend">
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
      <svg width={W} height={H} {...readout(onMove)} role="img"
        aria-label={series.map((s) => s.name).join(', ')}>
        {geo.ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} className={v === 0 ? 'zero-line' : 'grid-line'} />
            <text x={m.l - 5} y={y(v) + 4} className="axis" textAnchor="end">
              {fmtTick(v)}
            </text>
          </g>
        ))}
        {years.map((yr) => {
          const px = x(new Date(yr, 0, 1).getTime())
          return (
            <text key={yr} x={px} y={H - 4} className="axis" textAnchor="middle">
              {compact ? `'${String(yr).slice(2)}` : yr}
            </text>
          )
        })}
        {series.map((s) => (
          <path key={s.name} d={path(s)} fill="none" stroke={s.color} strokeWidth={compact ? 1.5 : 2} strokeLinejoin="round" />
        ))}
        {ends.map((e) => (
          <g key={e.name}>
            <line x1={m.l + iw + 4} x2={m.l + iw + 14} y1={e.y} y2={e.y} stroke={series[e.k].color} strokeWidth={2} />
            <text x={m.l + iw + 18} y={e.y + 4} className="end-label">
              {tight ? '' : `${e.name.split(' (')[0]} `}{formatValue(e.v, unit)}
            </text>
          </g>
        ))}
        {hoverT != null && (
          <g>
            <line x1={x(hoverT)} x2={x(hoverT)} y1={m.t} y2={m.t + ih} className="hairline" />
            {hovered.map((p, k) =>
              p ? (
                <circle key={k} cx={step ? x(hoverT) : x(ts(p.date))} cy={y(p.value)} r={compact ? 3 : 4}
                  fill={series[k].color} stroke="#000" strokeWidth={2} />
              ) : null,
            )}
          </g>
        )}
      </svg>
      {hoverT != null && (
        <div className="tip" style={{ left: Math.max(0, Math.min(x(hoverT) + 10, W - 180)), top: compact ? 0 : m.t + 4 }}>
          <div className="tip-head">
            {formatDate(step ? isoLocal(hoverT) : (hovered[0]?.date ?? isoLocal(hoverT)), quarterly)}
          </div>
          {series.map((s, k) => (
            <div key={s.name} className="tip-row">
              {series.length > 1 && <i style={{ background: s.color }} />}
              <b>{formatValue(hovered[k]?.value, unit)}</b> {series.length > 1 && <span className="dim">{s.name}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
