import { useEffect, useRef, useState } from 'react'
import { day } from '../../format'
import { locale } from '../../i18n'
import { useReadout } from '../../touch'

export interface Line {
  name: string
  color: string
  values: number[]
  dash?: boolean
  /** Écrit au bout de la courbe. */
  end?: string
}
interface Props {
  days: string[]
  lines: Line[]
  tick: (value: number) => string
  read: (value: number) => string
  /** Colorie entre la courbe et zéro, en haut du graphique : pour des baisses. */
  below?: boolean
}

const RIGHT = 62
const BOTTOM = 22
const TOP = 10
const GAP = 14

function step(span: number): number {
  const raw = span / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((n) => n * power).find((s) => s >= raw * 0.999)!
}

/** Début des mois, ou des années si la période est longue, sans que deux noms se touchent. */
function dates(days: string[], room: number): { i: number; text: string }[] {
  const unit = days.length > 520 ? 4 : 7
  const starts = days.flatMap((d, i) => (i && d.slice(0, unit) !== days[i - 1].slice(0, unit) ? [i] : []))
  const every = Math.max(1, Math.ceil(starts.length / room))
  // Une période courte ne contient parfois aucun début de mois.
  if (!starts.length) return [0, Math.floor(days.length / 2)].map((i) => ({ i, text: day(days[i], '2-digit') }))
  return starts.filter((_, n) => n % every === 0).map((i) => ({
    i, text: unit === 4 ? days[i].slice(0, 4) : new Date(`${days[i]}T00:00:00`).toLocaleDateString(locale(), { month: 'short' }),
  }))
}

/** Courbes au fil des séances, sur une seule échelle. */
export function LineChart({ days, lines, tick, read, below }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 320, h: 220 })
  const [at, setAt, readout] = useReadout(box)
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  const all = lines.flatMap((l) => l.values)
  const [min, max] = [Math.min(...all), below ? 0 : Math.max(...all)]
  const by = step(max - min || 1)
  const [low, high] = [Math.floor(min / by) * by, Math.ceil(max / by) * by || (below ? 0 : by)]
  const ticks = Array.from({ length: Math.round((high - low) / by) + 1 }, (_, i) => low + i * by)
  const [width, height] = [Math.max(size.w - RIGHT, 60), Math.max(size.h - TOP - BOTTOM, 60)]
  const x = (i: number) => (i / Math.max(days.length - 1, 1)) * width
  const y = (v: number) => TOP + ((high - v) / (high - low || 1)) * height
  const path = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')

  const ends = lines.filter((l) => l.end).map((l) => ({ ...l, y: y(l.values.at(-1)!) })).sort((a, b) => a.y - b.y)
  ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + GAP) })
  // Un seul jour : `at` peut venir d'une période plus longue.
  const shown = at === null ? null : Math.min(at, days.length - 1)

  return (
    <div>
      {lines.length > 1 && (
        <div className="line-legend">
          {lines.map((l) => (
            <span key={l.name}>
              <svg width="20" height="4" aria-hidden="true"><path d="M0 2h20" stroke={l.color} strokeWidth="2" strokeDasharray={l.dash ? '5 3' : undefined} /></svg>
              {l.name}
            </span>
          ))}
        </div>
      )}
      <div className="tchart line-chart" ref={box}>
        <svg width={size.w} height={size.h} role="img"
          aria-label={lines.map((l) => `${l.name} : ${read(l.values[0])} → ${read(l.values.at(-1)!)}`).join(', ')}
          {...readout((e) => {
            const px = e.clientX - e.currentTarget.getBoundingClientRect().left
            setAt(px > width + GAP ? null : Math.round((Math.min(Math.max(px, 0), width) / width) * (days.length - 1)))
          })}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={0} x2={width} y1={y(v)} y2={y(v)} className="grid-line" />
              {ends.every((e) => Math.abs(e.y - y(v)) >= GAP) &&
                <text x={width + 8} y={y(v) + 4} className="axis">{tick(v)}</text>}
            </g>
          ))}
          {dates(days, width / 64).map(({ i, text }) => (
            <text key={i} x={Math.min(Math.max(x(i), 16), width - 16)} y={size.h - 5} textAnchor="middle" className="axis">{text}</text>
          ))}
          {lines.map((l) => (
            <g key={l.name}>
              {below && <path d={`${path(l.values)}L${width},${y(0)}L0,${y(0)}Z`} fill={l.color} opacity={0.18} />}
              <path d={path(l.values)} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round"
                strokeDasharray={l.dash ? '5 3' : undefined} />
            </g>
          ))}
          {ends.map((e) => <text key={e.name} x={width + 8} y={e.y + 4} className="end-label strong">{e.end}</text>)}
          {shown !== null && (
            <g>
              <line x1={x(shown)} x2={x(shown)} y1={TOP} y2={TOP + height} className="hairline" />
              {lines.map((l) => (
                <circle key={l.name} cx={x(shown)} cy={y(l.values[shown])} r={4} fill={l.color} stroke="#050505" strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
        {shown !== null && (
          <div className="tip" style={{ left: Math.max(0, x(shown) > width / 2 ? x(shown) - 190 : x(shown) + 10), top: TOP }}>
            <div className="tip-head">{day(days[shown])}</div>
            {lines.map((l) => (
              <div key={l.name} className="tip-row">
                <i style={{ background: l.color }} /><b>{read(l.values[shown])}</b> <span className="dim">{l.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
