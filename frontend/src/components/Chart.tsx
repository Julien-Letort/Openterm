import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts'
import { useEffect, useRef, useState } from 'react'
import { api, type Candle, type Quote } from '../api'
import { PERIODS, type PeriodKey } from '../commands'
import { compact, num, pct, price, signed, tone } from '../format'
import { usePolling } from '../hooks'
import { locale, subtitle, t, useLang } from '../i18n'
import { readByTap } from '../touch'
import { Panel, Status } from './Panel'

interface Props {
  symbol: string
  period: PeriodKey
  quote?: Quote
  active: boolean
  onPeriod: (p: PeriodKey) => void
  onFocus: () => void
}

const UP = '#2fd27a'
const DOWN = '#ff4d4d'

function sma(candles: Candle[], n: number) {
  const out: { time: Time; value: number }[] = []
  let sum = 0
  candles.forEach((c, i) => {
    sum += c.close
    if (i >= n) sum -= candles[i - n].close
    if (i >= n - 1) out.push({ time: c.time as Time, value: sum / n })
  })
  return out
}

export function Chart({ symbol, period, quote, active, onPeriod, onFocus }: Props) {
  const lang = useLang()
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<{
    candles: ISeriesApi<'Candlestick'>
    volume: ISeriesApi<'Histogram'>
    ma: ISeriesApi<'Line'>
  } | null>(null)
  const [legend, setLegend] = useState<Candle | null>(null)

  const { period: p, interval } = PERIODS[period]
  const { data, error, loading } = usePolling(() => api.history(symbol, p, interval), 60_000, [symbol, period])

  // Création unique du graphique.
  useEffect(() => {
    if (!box.current) return
    const c = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#000' },
        textColor: '#c8a14a',
        fontFamily: 'var(--mono)',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: '#1a1a1a' }, horzLines: { color: '#1a1a1a' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#333' },
      timeScale: { borderColor: '#333', timeVisible: true, secondsVisible: false },
    })
    const candles = c.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderVisible: false,
      wickUpColor: UP,
      wickDownColor: DOWN,
    })
    const volume = c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' } })
    c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.22 } })
    const ma = c.addSeries(LineSeries, {
      color: '#4aa8ff',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    chart.current = c
    // Panneau redimensionné : on recadre pour garder toute la période visible.
    let frame = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => c.timeScale().fitContent())
    })
    ro.observe(box.current)
    series.current = { candles, volume, ma }
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
      c.remove()
      chart.current = null
      series.current = null
    }
  }, [])

  // Nombres et dates des axes dans la langue affichée.
  useEffect(() => {
    chart.current?.applyOptions({ localization: { locale: locale() } })
    series.current?.candles.applyOptions({ priceFormat: { type: 'custom', minMove: 0.01, formatter: (v: number) => num(v) } })
    series.current?.volume.applyOptions({ priceFormat: { type: 'custom', minMove: 1, formatter: compact } })
  }, [lang])

  // Données.
  const candles = data?.candles
  useEffect(() => {
    const s = series.current
    if (!s || !candles) return
    s.candles.setData(candles.map((c) => ({ ...c, time: c.time as Time })))
    s.volume.setData(
      candles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(47,210,122,0.35)' : 'rgba(255,77,77,0.35)',
      })),
    )
    s.ma.setData(sma(candles, 20))
    chart.current?.timeScale().fitContent()
    setLegend(candles.at(-1) ?? null)
  }, [candles])

  // Légende OHLC au survol.
  useEffect(() => {
    const c = chart.current
    if (!c || !candles) return
    const byTime = new Map(candles.map((k) => [String(k.time), k]))
    const handler = (param: { time?: Time }) => {
      const at = param.time
      const k = at == null ? undefined : byTime.get(typeof at === 'object' ? `${at.year}-${String(at.month).padStart(2, '0')}-${String(at.day).padStart(2, '0')}` : String(at))
      setLegend(k ?? candles.at(-1) ?? null)
    }
    c.subscribeCrosshairMove(handler)
    const stop = readByTap(c, () => series.current?.candles, handler)
    return () => {
      stop()
      c.unsubscribeCrosshairMove(handler)
    }
  }, [candles])

  const dir = quote ? tone(quote.change) : 'flat'

  // Volume relatif : volume de la dernière séance / moyenne des 20 précédentes (données quotidiennes).
  let relVol: { last: number; avg: number } | null = null
  if (candles && interval === '1d' && candles.length > 21) {
    const prev = candles.slice(-21, -1).map((c) => c.volume).filter((v) => v > 0)
    const last = candles[candles.length - 1].volume
    if (prev.length >= 10 && last > 0) relVol = { last, avg: prev.reduce((a, b) => a + b, 0) / prev.length }
  }
  return (
    <Panel
      code="GP"
      title={
        <>
          <span className="ticker">{symbol}</span> <span className="dim">{subtitle(symbol, quote?.name)}</span>
        </>
      }
      right={
        <span className="periods">
          {(Object.keys(PERIODS) as PeriodKey[]).map((k) => (
            <button key={k} className={k === period ? 'on' : ''} onClick={() => onPeriod(k)}>
              {k}
            </button>
          ))}
        </span>
      }
      active={active}
      onFocus={onFocus}
      className="area-gp"
    >
      <div className="chart-head">
        {quote && (
          <>
            <span className="big">{price(quote.price)}</span>
            <span className={`big ${dir}`}>{signed(quote.change, Math.abs(quote.price) < 10 ? 4 : 2)}</span>
            <span className={`big ${dir}`}>{pct(quote.changePct)}</span>
          </>
        )}
        {relVol && (
          <span className="relvol-head" title={t('chart.relative_volume')}>
            {t('chart.volume')} <b>{compact(relVol.last)}</b>{' '}
            <span className={relVol.last / relVol.avg >= 1.5 ? 'strong' : 'dim'}>
              {t('chart.average_20', { ratio: num(relVol.last / relVol.avg) })}
            </span>
          </span>
        )}
        {legend && (
          <span className="ohlc">
            {t('chart.open')} <b>{price(legend.open)}</b> {t('chart.high')} <b>{price(legend.high)}</b>{' '}
            {t('chart.low')} <b>{price(legend.low)}</b> {t('chart.close')}{' '}
            <b>{price(legend.close)}</b> <span className="ma">— {t('chart.ma20')}</span>
          </span>
        )}
      </div>
      <div className="chart-box" ref={box}>
        <div className="chart-status">
          <Status error={error} loading={loading && !data} empty={!!data && data.candles.length === 0} />
        </div>
      </div>
    </Panel>
  )
}
