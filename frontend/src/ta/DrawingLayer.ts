/** Dessine les tracés sur le graphique, et dit lequel se trouve sous le curseur. */
import type {
  Coordinate, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time,
} from 'lightweight-charts'
import { num, pct, percent, price as formatPrice, signed } from '../format'
import { t } from '../i18n'
import { FIB_LEVELS, distance, indexOf, timeOf, type Drawing, type Point } from './drawings'

type Segment = [number, number, number, number]
interface Shape {
  segments: Segment[]
  /** Contour à remplir, en points successifs. */
  fill?: number[]
  labels: { x: number; y: number; text: string; align?: CanvasTextAlign }[]
  /** Positions des points déplaçables. */
  handles: [number, number][]
  /** Rectangle sensible au clic, en plus des traits : gauche, haut, droite, bas. */
  box?: Segment
}

const FONT = "11px 'JetBrains Mono', Menlo, Consolas, monospace"
const GRAB = 6 // pixels

export class DrawingLayer implements ISeriesPrimitive<Time> {
  private host: SeriesAttachedParameter<Time> | null = null
  private drawings: Drawing[] = []
  private selected: number | null = null
  private times: number[] = []
  private width = 0

  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          this.width = mediaSize.width
          for (const d of this.drawings) this.draw(context, d)
        }),
    }),
  }

  attached(host: SeriesAttachedParameter<Time>) {
    this.host = host
  }
  detached() {
    this.host = null
  }
  paneViews() {
    return [this.view]
  }

  show(drawings: Drawing[], selected: number | null, times: number[]) {
    this.drawings = drawings
    this.selected = selected
    this.times = times
    this.host?.requestUpdate()
  }

  /** Date et prix sous un pixel. La date est celle de la bougie la plus proche. */
  pointAt(x: number, y: number): Point | null {
    const index = this.indexAt(x)
    const price = this.host?.series.coordinateToPrice(y) ?? null
    return index === null || price === null || !this.times.length ? null : { t: timeOf(this.times, index), price }
  }

  indexAt(x: number): number | null {
    return this.host?.chart.timeScale().coordinateToLogical(x) ?? null
  }

  /** Déplace un point de `bars` bougies et `dy` pixels. */
  shift(p: Point, bars: number, dy: number): Point | null {
    const series = this.host?.series
    const y = series?.priceToCoordinate(p.price) ?? null
    const price = y === null ? null : series!.coordinateToPrice(y + dy)
    return price === null ? null : { t: timeOf(this.times, indexOf(this.times, p.t) + bars), price }
  }

  pixel(p: Point): [number, number] | null {
    if (!this.host || !this.times.length) return null
    const x = this.host.chart.timeScale().logicalToCoordinate(indexOf(this.times, p.t) as Logical)
    const y = this.host.series.priceToCoordinate(p.price)
    return x === null || y === null ? null : [x as Coordinate, y as Coordinate]
  }

  /** Dessin sous le curseur ; `handle` : numéro du point saisi, seulement pour le dessin sélectionné. */
  hit(x: number, y: number): { id: number; handle?: number } | null {
    for (const d of [...this.drawings].reverse()) {
      const s = this.shape(d)
      if (!s) continue
      if (d.id === this.selected) {
        const handle = s.handles.findIndex(([hx, hy]) => Math.hypot(hx - x, hy - y) <= GRAB + 2)
        if (handle >= 0) return { id: d.id, handle }
      }
      if (s.segments.some((seg) => distance(x, y, seg) <= GRAB)) return { id: d.id }
      if (s.box && x >= s.box[0] && y >= s.box[1] && x <= s.box[2] && y <= s.box[3]) return { id: d.id }
    }
    return null
  }

  private shape(d: Drawing): Shape | null {
    const px = d.points.map((p) => this.pixel(p))
    if (px.some((p) => p === null)) return null
    const handles = px as [number, number][]
    const [[x1, y1], [x2, y2] = [0, 0]] = handles
    const [a, b] = d.points
    const left = Math.min(x1, x2)
    const right = Math.max(x1, x2)
    const frame: Segment[] = [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]]
    const inside = [x1, y1, x2, y1, x2, y2, x1, y2]
    switch (d.tool) {
      case 'trend':
        return { segments: [[x1, y1, x2, y2]], labels: [], handles }
      case 'hline':
        return {
          segments: [[0, y1, this.width, y1]],
          labels: [{ x: this.width - 4, y: y1 - 4, text: formatPrice(a.price), align: 'right' }],
          handles,
        }
      case 'channel': {
        // Parallèle à l'écran : le troisième point donne l'écart avec la première ligne.
        const [x3, y3] = handles[2]
        const gap = y3 - (x2 === x1 ? y1 : y1 + ((x3 - x1) / (x2 - x1)) * (y2 - y1))
        return {
          segments: [[x1, y1, x2, y2], [x1, y1 + gap, x2, y2 + gap]],
          fill: [x1, y1, x2, y2, x2, y2 + gap, x1, y1 + gap],
          labels: [],
          handles,
        }
      }
      case 'rect':
        return { segments: frame, fill: inside, labels: [], handles }
      case 'fib': {
        const shape: Shape = { segments: [], labels: [], handles }
        for (const level of FIB_LEVELS) {
          const price = b.price + (a.price - b.price) * level
          const y = this.host!.series.priceToCoordinate(price)
          if (y === null) continue
          shape.segments.push([left, y, right, y])
          shape.labels.push({ x: left + 3, y: y - 3, text: `${percent(level * 100, 1)}  ${formatPrice(price)}` })
        }
        shape.segments.push([x1, y1, x2, y2])
        return shape
      }
      case 'text': {
        const text = d.text || '…'
        return { segments: [], labels: [{ x: x1 + 8, y: y1 + 4, text }], handles, box: [x1 - 4, y1 - 10, x1 + 12 + text.length * 6.7, y1 + 10] }
      }
      case 'measure': {
        const change = b.price - a.price
        const bars = Math.round(indexOf(this.times, b.t)) - Math.round(indexOf(this.times, a.t))
        const digits = Math.abs(a.price) < 10 ? 4 : 2
        const parts = [signed(change, digits), a.price ? pct((change / Math.abs(a.price)) * 100) : '', t('draw.candles', { n: num(bars, 0) })]
        return {
          segments: frame,
          fill: inside,
          labels: [{ x: (x1 + x2) / 2, y: Math.max(14, Math.min(y1, y2) - 6), text: parts.filter(Boolean).join(' · '), align: 'center' }],
          handles,
        }
      }
    }
  }

  private draw(ctx: CanvasRenderingContext2D, d: Drawing) {
    const s = this.shape(d)
    if (!s) return
    const selected = d.id === this.selected
    ctx.save()
    ctx.strokeStyle = ctx.fillStyle = d.color
    ctx.lineWidth = selected ? 2 : 1.25
    if (s.fill) {
      ctx.globalAlpha = 0.12
      ctx.beginPath()
      for (let i = 0; i < s.fill.length; i += 2) ctx.lineTo(s.fill[i], s.fill[i + 1])
      ctx.fill()
      ctx.globalAlpha = 1
    }
    ctx.beginPath()
    for (const [x1, y1, x2, y2] of s.segments) {
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
    }
    ctx.stroke()
    ctx.font = FONT
    for (const { x, y, text, align } of s.labels) {
      ctx.textAlign = align ?? 'left'
      // Contour noir : le texte reste lisible par-dessus les bougies.
      ctx.strokeStyle = '#000'
      ctx.lineWidth = 3
      ctx.strokeText(text, x, y)
      ctx.fillText(text, x, y)
    }
    if (selected || d.tool === 'text') {
      ctx.strokeStyle = d.color
      ctx.lineWidth = 1.5
      for (const [x, y] of s.handles) {
        ctx.fillStyle = selected ? '#000' : d.color
        ctx.beginPath()
        ctx.arc(x, y, selected ? 4 : 2.5, 0, 2 * Math.PI)
        ctx.fill()
        ctx.stroke()
      }
    }
    ctx.restore()
  }
}
