import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type SeriesType,
  type Time,
} from 'lightweight-charts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Candle, type Quote } from '../api'
import { chartText } from '../ai'
import { INTERVALS, PERIODS, type Interval, type PeriodKey } from '../commands'
import { compact, num, pct, price, signed, tone } from '../format'
import { usePolling } from '../hooks'
import { chartDateFormat, useDateFormat } from '../dates'
import { locale, subtitle, t, useLang } from '../i18n'
import { DOWN, UP } from '../palette'
import { DrawingLayer } from '../ta/DrawingLayer'
import { MAX_TEXT, toSeconds, type Tool } from '../ta/drawings'
import { heikinAshi, type Values } from '../ta/indicators'
import { STUDIES, warmupFor, type ChartSettings, type ChartType, type Study } from '../ta/settings'
import { PLOTS, available, compute } from '../ta/study'
import { ChartTools, studyName } from './ChartTools'
import { readByTap } from '../touch'
import { Panel, Status } from './Panel'
import { useDrawings } from './useDrawings'

interface Props {
  symbol: string
  period: PeriodKey
  quote?: Quote
  quoteSource?: string
  active: boolean
  onPeriod: (p: PeriodKey) => void
  onFocus: () => void
  settings: ChartSettings
  onSettings: (s: ChartSettings) => void
  menu: boolean
  onMenu: (open: boolean) => void
  tool: Tool | null
  onTool: (tool: Tool | null) => void
}

type Series = ISeriesApi<SeriesType>
const NO_CANDLES: Candle[] = []
const AMBER = '#ffa028'
const SECOND = '#e6e6e6' // signal du MACD, %D du stochastique
/** Seuils habituels, en pointillés. */
const LEVELS: Partial<Record<Study['kind'], number[]>> = { rsi: [30, 70], stochastic: [20, 80] }

function addMain(c: IChartApi, type: ChartType): Series {
  const colors = { upColor: UP, downColor: DOWN }
  switch (type) {
    case 'bars':
      return c.addSeries(BarSeries, colors)
    case 'line':
      return c.addSeries(LineSeries, { color: AMBER, lineWidth: 2 })
    case 'area':
      return c.addSeries(AreaSeries, { lineColor: AMBER, topColor: 'rgba(255,160,40,0.35)', bottomColor: 'rgba(255,160,40,0)', lineWidth: 2 })
    default:
      return c.addSeries(CandlestickSeries, { ...colors, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN })
  }
}

/** Ordre habituel du MACD : ligne, signal, puis histogramme (dessiné en premier, donc dessous). */
const legendOrder = (kind: Study['kind'], [first, ...others]: Values[]) => (kind === 'macd' && first ? [...others, first] : first ? [first, ...others] : [])

const isIntraday = (interval: Interval) => interval === '5m' || interval === '30m'

const plotData = (candles: Candle[], values: Values, histogram: boolean) =>
  candles.map((c, i) => {
    const value = values[i]
    const time = c.time as Time
    if (value === null) return { time }
    return histogram ? { time, value, color: value >= 0 ? 'rgba(47,210,122,0.5)' : 'rgba(255,77,77,0.5)' } : { time, value }
  })

export function Chart({
  symbol, period, quote, quoteSource, active, onPeriod, onFocus, settings, onSettings, menu, onMenu, tool, onTool,
}: Props) {
  const lang = useLang()
  const dates = useDateFormat()
  const box = useRef<HTMLDivElement>(null)
  const [layer] = useState(() => new DrawingLayer())
  const chart = useRef<IChartApi | null>(null)
  const main = useRef<Series | null>(null)
  const volume = useRef<Series | null>(null)
  const plots = useRef(new Map<number, Series[]>())
  const [hovered, setHovered] = useState<string | null>(null)

  // Durée des bougies : celle de la période, sauf si l'utilisateur en choisit une autre qu'elle permet.
  const [chosen, setChosen] = useState<Interval | null>(null)
  const offered: readonly Interval[] = INTERVALS[period]
  const interval: Interval = chosen && offered.includes(chosen) ? chosen : PERIODS[period].interval
  const { type, scale, studies } = settings
  const warmup = warmupFor(studies)
  // `view` voyage avec les bougies : juste après un changement de période, on affiche encore les anciennes.
  const view = [symbol, period, interval].join()
  const { data, error, loading } = usePolling(
    () => api.history(symbol, PERIODS[period].period, interval, warmup).then((h) => ({ ...h, view, intraday: isIntraday(interval) })),
    60_000, [view, warmup],
  )

  // Devise des prix, pour la copie. Une fiche simulée n'en dit rien pour des prix réels.
  const { data: profile } = usePolling(() => api.profile(symbol), 0, [symbol])

  const candles = data?.candles ?? NO_CANDLES
  const first = useMemo(() => Math.max(0, candles.findIndex((c) => c.time === data?.start)), [candles, data?.start])
  const times = useMemo(() => candles.map((c) => toSeconds(c.time)), [candles])
  const hasVolume = useMemo(() => candles.some((c) => c.volume > 0), [candles])
  const intraday = data?.intraday ?? isIntraday(interval)
  const shown = useMemo(
    () => studies.filter((s) => !s.hidden && available(s.kind, hasVolume, intraday)),
    [studies, hasVolume, intraday],
  )
  const values = useMemo(() => {
    const starts = new Set(data?.sessions)
    const flags = candles.map((c) => starts.has(c.time))
    return new Map(shown.map((s) => [s.id, compute(s, candles, flags)]))
  }, [candles, data?.sessions, shown])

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
        panes: { separatorColor: '#2a2a2a', separatorHoverColor: 'rgba(255,160,40,0.25)' },
      },
      grid: { vertLines: { color: '#1a1a1a' }, horzLines: { color: '#1a1a1a' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#333' },
      timeScale: {
        borderColor: '#333', secondsVisible: false, minBarSpacing: 0.05,
        lockVisibleTimeRangeOnResize: true, // panneau redimensionné : on garde les mêmes dates
      },
    })
    const v = c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' } })
    c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    chart.current = c
    volume.current = v
    const known = plots.current
    return () => {
      c.remove()
      chart.current = main.current = volume.current = null
      known.clear()
    }
  }, [])

  // Type de graphique.
  useEffect(() => {
    const c = chart.current
    if (!c) return
    const s = addMain(c, type)
    s.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.22 } })
    s.setSeriesOrder(1) // au-dessus des volumes, sous les indicateurs
    s.attachPrimitive(layer)
    main.current = s
    return () => {
      main.current = null
      if (chart.current) c.removeSeries(s)
    }
  }, [type, layer])

  // Courbes des indicateurs : recréées quand leur liste change, pas à chaque réglage.
  const structure = shown.map((s) => `${s.id}:${s.kind}`).join()
  useEffect(() => {
    const c = chart.current
    if (!c) return
    const known = plots.current
    let pane = 0
    for (const item of structure.split(',').filter(Boolean)) {
      const [id, kind] = item.split(':') as [string, Study['kind']]
      const target = STUDIES[kind].pane ? ++pane : 0
      const common = { priceLineVisible: false, lastValueVisible: false }
      const list = PLOTS[kind].map((plot): Series =>
        plot === 'histogram'
          ? c.addSeries(HistogramSeries, common, target)
          : c.addSeries(LineSeries, {
              ...common, lineWidth: 1, crosshairMarkerVisible: false,
              lineStyle: plot === 'dashed' ? LineStyle.Dashed : LineStyle.Solid,
            }, target),
      )
      if (LEVELS[kind]) {
        for (const level of LEVELS[kind]) {
          list[0].createPriceLine({ price: level, color: '#555', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false })
        }
        list[0].applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) })
      }
      known.set(Number(id), list)
    }
    c.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 3))
    return () => {
      if (chart.current) for (const list of known.values()) list.forEach((s) => c.removeSeries(s))
      known.clear()
    }
  }, [structure])

  // Échelle, et nombres et dates des axes dans la langue affichée.
  const last = candles.at(-1)?.close
  const digits = last !== undefined && Math.abs(last) < 10 ? 4 : 2
  // En %, on ne change que les étiquettes : le mode de la bibliothèque décalerait les moyennes par rapport au cours.
  const base = candles[first]?.close
  useEffect(() => {
    const percentOf = scale === 'percent' && base ? base : null
    const axis = (formatter: (v: number) => string, minMove = 10 ** -digits) =>
      ({ priceFormat: { type: 'custom' as const, minMove, formatter } })
    const onPrice = axis(percentOf ? (v) => pct((v / percentOf - 1) * 100) : (v) => num(v, digits))
    chart.current?.applyOptions({ localization: { locale: locale(), dateFormat: chartDateFormat() } })
    volume.current?.applyOptions(axis(compact, 1))
    main.current?.applyOptions(onPrice)
    main.current?.priceScale().applyOptions({ mode: scale === 'log' ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal })
    for (const s of shown) {
      const own = s.kind === 'rsi' || s.kind === 'stochastic' ? 2 : digits === 4 ? 5 : 2
      const format = STUDIES[s.kind].pane ? axis((v) => num(v, own), 10 ** -own) : onPrice
      plots.current.get(s.id)?.forEach((plot) => plot.applyOptions(format))
    }
  }, [lang, dates, scale, digits, base, type, shown])

  // Données. Le zoom ne se recale que si l'on change de titre, de période ou de durée des bougies.
  const fitted = useRef('')
  const loaded = data?.view
  useEffect(() => {
    const c = chart.current
    if (!c || !main.current || candles.length === 0) return
    const bars = type === 'heikin' ? heikinAshi(candles) : candles
    const line = type === 'line' || type === 'area'
    main.current.setData(
      bars.map(({ time, open, high, low, close }) =>
        line ? { time: time as Time, value: close } : { time: time as Time, open, high, low, close }),
    )
    volume.current?.setData(
      hasVolume
        ? candles.map((k) => ({
            time: k.time as Time,
            value: k.volume,
            color: k.close >= k.open ? 'rgba(47,210,122,0.35)' : 'rgba(255,77,77,0.35)',
          }))
        : [],
    )
    c.timeScale().applyOptions({ timeVisible: intraday })
    if (loaded && fitted.current !== loaded) {
      fitted.current = loaded
      c.timeScale().setVisibleLogicalRange({ from: (first - 0.5) as Logical, to: (candles.length - 0.5) as Logical })
      c.priceScale('right').applyOptions({ autoScale: true })
    }
  }, [candles, first, hasVolume, type, intraday, loaded])

  useEffect(() => {
    for (const s of shown) {
      const list = plots.current.get(s.id)
      const computed = values.get(s.id)
      if (!list || !computed) continue
      list.forEach((plot, i) => {
        const kind = PLOTS[s.kind][i]
        if (kind !== 'histogram') plot.applyOptions({ color: kind === 'second' ? SECOND : s.color })
        plot.setData(plotData(candles, computed[i], kind === 'histogram'))
      })
    }
  }, [shown, values, candles, structure])

  // Bougie sous le curseur, pour les valeurs affichées au-dessus du graphique.
  useEffect(() => {
    const c = chart.current
    if (!c) return
    const handler = ({ time: at }: { time?: Time }) => {
      if (at == null) setHovered(null)
      else if (typeof at !== 'object') setHovered(String(at))
      else setHovered(`${at.year}-${String(at.month).padStart(2, '0')}-${String(at.day).padStart(2, '0')}`)
    }
    c.subscribeCrosshairMove(handler)
    const stop = readByTap(c, () => main.current, handler)
    return () => {
      stop()
      c.unsubscribeCrosshairMove(handler)
    }
  }, [])
  const byTime = useMemo(() => new Map(candles.map((c, i) => [String(c.time), i])), [candles])
  const at = (hovered === null ? undefined : byTime.get(hovered)) ?? candles.length - 1
  const legend = candles[at]

  const draw = useDrawings({
    box, layer, times, tool, onTool, onFocus,
    symbol: data?.symbol,
    area: () => [chart.current?.timeScale().width() ?? 0, chart.current?.panes()[0].getHeight() ?? 0],
  })

  const dir = quote ? tone(quote.change) : 'flat'

  // Volume relatif : volume de la dernière séance / moyenne des 20 précédentes (données quotidiennes).
  let relVol: { last: number; avg: number } | null = null
  if (interval === '1d' && candles.length > 21) {
    const prev = candles.slice(-21, -1).map((c) => c.volume).filter((v) => v > 0)
    const last = candles[candles.length - 1].volume
    if (prev.length >= 10 && last > 0) relVol = { last, avg: prev.reduce((a, b) => a + b, 0) / prev.length }
  }
  const copy = () => chartText({
    symbol, period, interval, source: data!.source, candles: candles.slice(first), quote, quoteSource,
    currency: profile?.source === data!.source && /^[A-Z]{3}$/i.test(profile.data.currency) ? profile.data.currency : undefined,
    studies: shown.map((s) => ({
      name: studyName(s), values: legendOrder(s.kind, values.get(s.id) ?? []).map((v) => v[candles.length - 1]),
    })),
  })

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
      copy={candles.length && data?.view === view ? copy : undefined}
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
            <b>{price(legend.close)}</b>
          </span>
        )}
      </div>
      <ChartTools
        period={period} interval={interval} onInterval={setChosen} settings={settings} onSettings={onSettings}
        menu={menu} onMenu={onMenu} vwap={available('vwap', hasVolume, intraday)} tool={tool} onTool={onTool}
        symbol={symbol} drawings={draw.drawings.length} onClear={draw.clear}
      />
      {shown.length > 0 && legend && (
        <div className="study-values">
          {shown.map((s) => (
            <span key={s.id} style={{ color: s.color }} title={t(`study.${s.kind}`)}>
              {studyName(s)}{' '}
              {legendOrder(s.kind, values.get(s.id) ?? []).map((v) => num(v[at], digits === 4 && s.kind !== 'rsi' && s.kind !== 'stochastic' ? 4 : 2)).join(' · ')}
            </span>
          ))}
        </div>
      )}
      <div className={`chart-box ${tool ? 'drawing' : ''}`} ref={box}>
        {draw.current && (
          <div className="draw-bar draw-ui" onKeyDown={(e) => e.stopPropagation()}>
            <input type="color" value={draw.current.color} title={t('draw.color')} aria-label={t('draw.color')}
              onChange={(e) => draw.update(draw.current!.id, { color: e.target.value })} />
            {draw.editing === draw.current.id ? (
              <input
                type="text" autoFocus defaultValue={draw.current.text} maxLength={MAX_TEXT} placeholder={t('draw.placeholder')}
                aria-label={t('draw.text')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                }}
                onBlur={(e) => draw.setText(draw.current!.id, e.target.value)}
              />
            ) : (
              draw.current.tool === 'text' && (
                <button title={t('draw.edit')} aria-label={t('draw.edit')} onClick={() => draw.setEditing(draw.current!.id)}>✎</button>
              )
            )}
            <button title={t('draw.delete')} aria-label={t('draw.delete')} onClick={() => draw.remove(draw.current!.id)}>×</button>
          </div>
        )}
        <div className="chart-status">
          <Status error={error} loading={loading && !data} empty={!!data && data.candles.length === 0} />
        </div>
      </div>
    </Panel>
  )
}
