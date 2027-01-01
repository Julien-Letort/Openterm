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
import { compareText } from '../../ai'
import { PERIODS, type PeriodKey } from '../../commands'
import { dateTime, day, pct, tone } from '../../format'
import { usePolling } from '../../hooks'
import { chartDateFormat, useDateFormat } from '../../dates'
import { locale, rich, subtitle, t, useLang } from '../../i18n'
import { SERIES } from '../../palette'
import { readByTap } from '../../touch'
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

function timeText(at: Time): string {
  if (typeof at === 'number') return dateTime(at)
  return day(typeof at === 'string' ? at : [at.year, at.month, at.day].map((n) => String(n).padStart(2, '0')).join('-'))
}

export function Compare({ symbols, period, active, onPeriod, onRemove, onSelect, onFocus }: Props) {
  const lang = useLang()
  const dates = useDateFormat()
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const lines = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())
  const [hoverVals, setHoverVals] = useState<Map<string, number> | null>(null)
  const [hoverTime, setHoverTime] = useState<Time | null>(null)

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
      setHoverTime(param.time)
    }
    c.subscribeCrosshairMove(handler)
    const stop = readByTap(c, () => lines.current.values().next().value, handler)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
      stop()
      c.unsubscribeCrosshairMove(handler)
      c.remove()
      chart.current = null
      lines.current.clear()
    }
  }, [])

  // Nombres et dates des axes dans la langue affichée.
  useEffect(() => {
    chart.current?.applyOptions({ localization: { locale: locale(), dateFormat: chartDateFormat(), priceFormatter: (v: number) => pct(v, 1) } })
  }, [lang, dates])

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
      title={t('compare.title')}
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
      copy={data ? () => compareText(data.series, period, data.source) : undefined}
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
                <b className={v == null ? 'dim' : tone(v)}>{v == null ? (empty ? t('common.na') : '…') : pct(v)}</b>
                <button className="cmp-sym" onClick={() => onSelect(sym)} title={t('compare.open')}>
                  {sym}
                </button>
                <span className="dim">{subtitle(sym, s?.name)}</span>
                {symbols.length > 2 && (
                  <button className="cmp-rm" title={t('compare.remove')} onClick={() => onRemove(sym)}>
                    ×
                  </button>
                )}
              </span>
            )
          })}
          <span className="dim cmp-date">{hoverTime == null ? t('compare.end') : timeText(hoverTime)}</span>
        </div>
        <div className="chart-box" ref={box}>
          <div className="chart-status">
            <Status error={error} loading={loading && !data} />
          </div>
        </div>
        <p className="dim note">
          {rich('compare.note', { command: <b>{[...symbols, 'NVDA'].slice(0, 6).join(' ')} COMP</b> })}
        </p>
      </div>
    </Panel>
  )
}
