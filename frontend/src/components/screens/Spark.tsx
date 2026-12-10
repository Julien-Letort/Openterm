import { DOWN, UP } from '../../palette'

/** Mini-courbe des 3 derniers mois, verte si le titre a monté sur la période, rouge sinon. */
export function Spark({ values, width = 90, height = 18 }: { values?: number[]; width?: number; height?: number }) {
  if (!values || values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values
    .map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 1 - ((v - min) / span) * (height - 2)).toFixed(1)}`)
    .join(' ')
  const color = values[values.length - 1] >= values[0] ? UP : DOWN
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.25} strokeLinejoin="round" />
    </svg>
  )
}
