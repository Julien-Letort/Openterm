import { useEffect, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import type { IChartApi, ISeriesApi, MouseEventParams, SeriesType } from 'lightweight-charts'
import { TOUCH } from './media'

/**
 * Point lu sur une courbe SVG. À la souris, il suit le pointeur. Au doigt, on touche ou on glisse
 * horizontalement, et la valeur reste affichée jusqu'à ce qu'on touche ailleurs ; glisser
 * verticalement fait toujours défiler (« touch-action: pan-y » dans mobile.css).
 */
export function useReadout(box: RefObject<HTMLElement | null>) {
  const [value, setValue] = useState<number | null>(null)
  const shown = value !== null

  useEffect(() => {
    if (!shown) return
    const outside = (e: globalThis.PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setValue(null)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [shown, box])

  const handlers = (read: (e: MouseEvent<SVGSVGElement>) => void) => ({
    onPointerMove: read,
    onClick: read,
    onPointerCancel: () => setValue(null),
    onPointerLeave: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') setValue(null)
    },
  })
  return [value, setValue, handlers] as const
}

/**
 * Graphiques lightweight-charts : toucher place le réticule, glisser verticalement laisse défiler la page.
 * `read` reçoit le point touché, car un réticule placé par programme n'émet pas d'événement.
 */
export function readByTap(
  chart: IChartApi,
  series: () => ISeriesApi<SeriesType> | null | undefined,
  read: (at: MouseEventParams) => void,
) {
  chart.applyOptions({ handleScroll: { vertTouchDrag: false } })
  const tap = (at: MouseEventParams) => {
    const s = series()
    if (!s || !at.point || at.time === undefined || !window.matchMedia(TOUCH).matches) return
    const price = s.coordinateToPrice(at.point.y)
    if (price !== null) chart.setCrosshairPosition(price, at.time, s)
    read(at)
  }
  chart.subscribeClick(tap)
  return () => chart.unsubscribeClick(tap)
}
