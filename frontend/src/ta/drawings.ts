/**
 * Dessins sur le graphique. Leurs points sont des dates et des prix, jamais des pixels : ils restent
 * en place quand on change de zoom, de période ou de durée des bougies.
 */

export const TOOLS = ['trend', 'hline', 'channel', 'rect', 'fib', 'text', 'measure'] as const
export type Tool = (typeof TOOLS)[number]

/** Nombre de points à placer. */
export const POINTS: Record<Tool, number> = { trend: 2, hline: 1, channel: 3, rect: 2, fib: 2, text: 1, measure: 2 }

export interface Point {
  /** Secondes depuis 1970 ; minuit UTC pour les bougies d'un jour ou plus. */
  t: number
  price: number
}

export interface Drawing {
  id: number
  tool: Tool
  points: Point[]
  color: string
  text?: string
}

export const DRAWING_COLOR = '#ffa028'
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
export const MAX_DRAWINGS = 200 // par titre
export const MAX_TEXT = 80

const DAY = 86400

export const toSeconds = (time: string | number) => (typeof time === 'number' ? time : Date.parse(`${time}T00:00:00Z`) / 1000)

/** Durée habituelle d'une bougie : la médiane, que les nuits et les week-ends ne faussent pas. */
function candleSeconds(times: number[]): number {
  const steps = times.slice(-21).map((t, i, a) => (i ? t - a[i - 1] : 0)).slice(1).sort((a, b) => a - b)
  return steps[steps.length >> 1] || DAY
}

/** Position d'une date parmi les bougies : entière sur une bougie, prolongée avant la première et après la dernière. */
export function indexOf(times: number[], t: number): number {
  const n = times.length
  if (n === 0) return 0
  // Bougies datées au jour : un point placé en séance appartient à la bougie de ce jour.
  if (times[n - 1] % DAY === 0 && times[0] % DAY === 0) t -= t % DAY
  if (t < times[0]) return (t - times[0]) / candleSeconds(times)
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / candleSeconds(times)
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) lo = mid
    else hi = mid
  }
  return lo + (t - times[lo]) / (times[hi] - times[lo])
}

/** Date d'une position : l'inverse de indexOf. */
export function timeOf(times: number[], index: number): number {
  const n = times.length
  if (n === 0) return 0
  if (index < 0) return times[0] + index * candleSeconds(times)
  if (index >= n - 1) return times[n - 1] + (index - n + 1) * candleSeconds(times)
  const i = Math.floor(index)
  return times[i] + (index - i) * (times[i + 1] - times[i])
}

/** Distance d'un point à un segment, en pixels. */
export function distance(x: number, y: number, [x1, y1, x2, y2]: readonly number[]): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = dx * dx + dy * dy
  const k = len ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len)) : 0
  return Math.hypot(x - x1 - k * dx, y - y1 - k * dy)
}

// --------------------------------------------------------------------------- enregistrement

const KEY = 'openterm.drawings'

/** Garde les dessins utilisables d'une liste enregistrée. */
export function readDrawings(raw: unknown): Drawing[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((d) => d && TOOLS.includes(d.tool) && Array.isArray(d.points) && d.points.length === POINTS[d.tool as Tool]
      && d.points.every((p: Partial<Point> | null) => p && Number.isFinite(p.t) && Number.isFinite(p.price)))
    .slice(0, MAX_DRAWINGS)
    .map((d, i): Drawing => ({
      id: i + 1,
      tool: d.tool,
      points: d.points.map((p: Point) => ({ t: p.t, price: p.price })),
      color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : DRAWING_COLOR,
      ...(d.tool === 'text' ? { text: String(d.text ?? '').slice(0, MAX_TEXT) } : {}),
    }))
}

function readAll(): Record<string, unknown> {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {}
  } catch {
    return {} // stockage indisponible ou corrompu
  }
}

export function loadDrawings(symbol: string): Drawing[] {
  const all = readAll()
  return readDrawings(Object.hasOwn(all, symbol) ? all[symbol] : [])
}

/** Remplace les dessins d'un titre, sans toucher à ceux des autres. */
export function saveDrawings(symbol: string, drawings: Drawing[]) {
  const all = readAll()
  if (drawings.length) all[symbol] = drawings
  else delete all[symbol]
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    /* navigation privée : les dessins ne seront pas conservés */
  }
}
