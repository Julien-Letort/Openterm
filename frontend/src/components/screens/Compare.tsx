import {
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts'
import { useEffect, useRef, useState } from 'react'
import { screensApi } from '../../api'
import { PERIODS, type PeriodKey } from '../../commands'
import { pct, tone } from '../../format'
import { usePolling } from '../../hooks'
import { SERIES } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'

interface Props {
  symbols: string[]
  period: PeriodKey
  active: boolean
  onPeriod: (p: PeriodKey) => void
  onRemove: (symbol: string) => void
  onSelect: (symbol: string) => void
  onFocus: () => void
}

export function Compare({ symbols, period, active, onPeriod, onRemove, onSelect, onFocus }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const lines = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())
  const [hoverVals, setHoverVals] = useState<Map<string, number> | null>(null)
  const [hoverTime, setHoverTime] = useState<string | null>(null)

  const { period: p, interval } = PERIODS[period]
  const { data, error, loading } = usePolling(
    () => screensApi.compare(symbols, p, interval),
    60_000,
    [symbols.join(','), period],
  )

  useEffect(() => {
    if (!box.current) return
    const c = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#000' },
        textColor: '#9c9c9c',
        fontFamily: 'var(--mono)',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: '#141414' }, horzLines: { color: '#1a1a1a' } },
      crosshair: { mode: CrosshairMode.Magnet },
      rightPriceScale: { borderColor: '#333' },
      timeScale: { borderColor: '#333', timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} %` },
    })
    chart.current = c
    // Panneau redimensionné : on recadre pour garder toute la période visible.
    let frame = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => c.timeScale().fitContent())
    })
    ro.observe(box.current)
    const handler = (param: { time?: Time; seriesData: Map<unknown, unknown> }) => {
      if (param.time == null) {
        setHoverVals(null)
        setHoverTime(null)
        return
      }
      const vals = new Map<string, number>()
      lines.current.forEach((s, sym) => {
        const d = param.seriesData.get(s) as { value?: number } | undefined
        if (d?.value != null) vals.set(sym, d.value)
      })
      setHoverVals(vals)
      const t = param.time
      setHoverTime(
        typeof t === 'object'
          ? `${t.day}/${t.month}/${t.year}`
          : typeof t === 'number'
            ? new Date(t * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
            : String(t),
      )
    }
    c.subscribeCrosshairMove(handler)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
      c.unsubscribeCrosshairMove(handler)
      c.remove()
      chart.current = null
      lines.current.clear()
    }
  }, [])

  // La couleur suit le titre (son rang dans la commande), pas sa performance.
  const colorOf = (sym: string) => SERIES[symbols.indexOf(sym) % SERIES.length]

  useEffect(() => {
    const c = chart.current
    if (!c || !data) return
    lines.current.forEach((s) => c.removeSeries(s))
    lines.current.clear()
    data.series.forEach((s, i) => {
      const line = c.addSeries(LineSeries, {
        color: colorOf(s.symbol),
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerRadius: 4,
        crosshairMarkerBorderColor: '#000',
      })
      line.setData(s.points.map((pt) => ({ time: pt.time as Time, value: pt.value })))
      if (i === 0) line.createPriceLine({ price: 0, color: '#555', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' })
      lines.current.set(s.symbol, line)
    })
    c.timeScale().fitContent()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  const last = (sym: string) => data?.series.find((s) => s.symbol === sym)?.points.at(-1)?.value

  return (
    <Panel
      code="COMP"
      title={<>COMPARAISON · performance en % depuis le début de la période</>}
      right={
        <>
          <MockTag source={data?.source} />{' '}
          <span className="periods">
            {(Object.keys(PERIODS) as PeriodKey[]).map((k) => (
              <button key={k} className={k === period ? 'on' : ''} onClick={() => onPeriod(k)}>
                {k}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
    >
      <div className="compare">
        <div className="legend compare-legend">
          {symbols.map((sym) => {
            const s = data?.series.find((x) => x.symbol === sym)
            const v = hoverVals ? hoverVals.get(sym) : last(sym)
            const empty = s && s.points.length === 0
            return (
              <span key={sym} className="cmp-item">
                <i style={{ background: colorOf(sym) }} />
                <b className={v == null ? 'dim' : tone(v)}>{v == null ? (empty ? 'n/d' : '…') : pct(v)}</b>
                <button className="cmp-sym" onClick={() => onSelect(sym)} title="Ouvrir le titre">
                  {sym}
                </button>
                <span className="dim">{s && s.name !== sym ? s.name : ''}</span>
                {symbols.length > 2 && (
                  <button className="cmp-rm" title="Retirer de la comparaison" onClick={() => onRemove(sym)}>
                    ×
                  </button>
                )}
              </span>
            )
          })}
          <span className="dim cmp-date">{hoverTime ?? 'fin de période'}</span>
        </div>
        <div className="chart-box" ref={box}>
          <div className="chart-status">
            <Status error={error} loading={loading && !data} />
          </div>
        </div>
        <p className="dim note">
          Ajoutez un titre : tapez la liste complète, ex. <b>{[...symbols, 'NVDA'].slice(0, 6).join(' ')} COMP</b> (6 au
          maximum) · Les places ayant des jours fériés différents, certaines courbes ont des trous.
        </p>
      </div>
    </Panel>
  )
}
