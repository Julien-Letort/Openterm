/**
 * « Copier pour l'IA » : ce qu'un panneau affiche, en texte court à coller dans Claude, ChatGPT, Gemini…
 *
 * Nombres avec un point décimal et sans séparateur de milliers, dates AAAA-MM-JJ : sans ambiguïté dans toutes les langues.
 * Une copie reste une vue résumée de l'écran (conditions d'utilisation : pas d'extraction en masse), d'où les limites.
 */
import {
  MOCK, type Candle, type CompareSeries, type CurveData, type IVolData, type MacroIndicator, type MacroPoint, type MarketGroup,
  type MoverRow, type NewsItem, type OptionChain, type Profile, type Quote, type ScreenData, type ScreenRow,
} from './api'
import { label, securityName, sourceName, t, tenor } from './i18n'

export const MAX_ROWS = 60
/** Prix d'exercice de part et d'autre du cours, au plus. */
export const MAX_STRIKES = 15

type Cell = string | number | null | undefined

/** Nombre sans mise en forme ; vide s'il manque. */
export function plain(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return ''
  const digitsOnly = v.toFixed(digits).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
  return digitsOnly === '-0' ? '0' : digitsOnly
}

/** Prix : même précision qu'à l'écran. */
const px = (v: number | null | undefined) => plain(v, v != null && Math.abs(v) < 10 ? 4 : 2)

/** Texte venu d'ailleurs (titre d'actualité, nom) : sur une ligne, sans casser les tableaux. */
const clean = (v: Cell) => String(v ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim()

const row = (cells: Cell[]) => `| ${cells.map(clean).join(' | ')} |`

export function table(head: string[], rows: Cell[][]): string {
  return [row(head), `|${head.map(() => '---').join('|')}|`, ...rows.map(row)].join('\n')
}

const list = (items: [string, Cell][]) =>
  items.filter(([, v]) => v != null && v !== '' && v !== '—').map(([k, v]) => `- ${clean(k)}: ${clean(v)}`).join('\n')

const section = (title: string, body: string) => body && `## ${clean(title)}\n${body}`

/** Date d'une bougie : jour, ou heure UTC pour les bougies de moins d'un jour. */
const when = (time: string | number) =>
  typeof time === 'number' ? `${new Date(time * 1000).toISOString().slice(0, 16)}Z` : time

const DEEP = 'go='

/** Adresse qui rouvre un écran : la commande, après « # », n'est pas envoyée au serveur. */
export const screenLink = (command: string) =>
  `${globalThis.location?.origin ?? 'https://tradingdata.fr'}/#${DEEP}${encodeURIComponent(command)}`

/** Commande contenue dans une telle adresse ; null pour toute autre page. */
export function linkedCommand(page: string): string | null {
  if (!page.startsWith(DEEP)) return null
  try {
    return decodeURIComponent(page.slice(DEEP.length))
  } catch {
    return '' // adresse abîmée
  }
}

interface Content {
  title: string
  /** Commande qui rouvre cet écran. */
  command: string
  sources: (string | undefined)[]
  notes?: string[]
  body: string[]
}

function text({ title, command, sources, notes = [], body }: Content, now = new Date()): string {
  const known = [...new Set(sources.filter((s): s is string => !!s))]
  // « MIXED » : des titres réels et d'autres simulés.
  const simulated = known.some((s) => s === MOCK || s === 'MIXED')
  return [
    [
      `# ${clean(title)}`,
      simulated && `**${t('copy.simulated')}**`,
      `${t('copy.source', { source: known.map(sourceName).join(', ') || '—' })} · ${t('copy.at', { time: `${now.toISOString().slice(0, 16)}Z` })}`,
      t('app.disclaimer'),
      ...notes,
      screenLink(command),
    ].filter(Boolean).join('\n'),
    ...body.filter(Boolean),
  ].join('\n\n') + '\n'
}

const quoteHead = () => [t('common.ticker'), t('common.name'), t('common.last'), t('common.change'), t('common.change_pct'), t('common.volume')]
const quoteRow = (q: Quote): Cell[] =>
  [q.symbol, securityName(q.symbol, q.name), px(q.price), px(q.change), plain(q.changePct), q.volume ? plain(q.volume, 0) : '']

// ------------------------------------------------------------------------- panneaux du titre

/** Regroupe les bougies pour en garder au plus `max`, sans perdre ni plus haut, ni plus bas, ni volume. */
export function condense(candles: Candle[], max = MAX_ROWS): { size: number; candles: Candle[] } {
  const size = Math.max(1, Math.ceil(candles.length / max))
  if (size === 1) return { size, candles }
  const out: Candle[] = []
  for (let i = 0; i < candles.length; i += size) {
    const group = candles.slice(i, i + size)
    out.push({
      time: group[0].time, open: group[0].open, close: group[group.length - 1].close,
      high: Math.max(...group.map((c) => c.high)), low: Math.min(...group.map((c) => c.low)),
      volume: group.reduce((sum, c) => sum + c.volume, 0),
    })
  }
  return { size, candles: out }
}

interface ChartCopy {
  symbol: string
  period: string
  interval: string
  source: string
  /** Bougies de la période affichée seulement. */
  candles: Candle[]
  quote?: Quote
  quoteSource?: string
  currency?: string
  /** Dernières valeurs des indicateurs affichés. */
  studies: { name: string; values: (number | null | undefined)[] }[]
}

export function chartText({ symbol, period, interval, source, candles, quote, quoteSource, currency, studies }: ChartCopy, now?: Date): string {
  const first = candles[0]
  const last = candles.at(-1)
  const high = candles.reduce((a, b) => (b.high > a.high ? b : a), first)
  const low = candles.reduce((a, b) => (b.low < a.low ? b : a), first)
  const { size, candles: rows } = condense(candles)
  const volume = candles.some((c) => c.volume > 0)
  const name = securityName(symbol, quote?.name)
  return text({
    title: `${symbol}${name === symbol ? '' : ` · ${name}`} · ${period}`,
    command: `${symbol} GP ${period}`,
    sources: [source, quoteSource],
    notes: [currency ? t('copy.currency', { currency }) : t('copy.currency_unknown')],
    body: [
      quote ? table(quoteHead(), [quoteRow(quote)]) : '',
      first && last ? section(period, list([
        [t('copy.first_close'), `${px(first.close)} (${when(first.time)})`],
        [t('copy.last_close'), `${px(last.close)} (${when(last.time)})`],
        [t('copy.performance'), first.close ? `${plain((last.close / first.close - 1) * 100)}%` : ''],
        [t('copy.highest'), `${px(high.high)} (${when(high.time)})`],
        [t('copy.lowest'), `${px(low.low)} (${when(low.time)})`],
      ])) : '',
      studies.length ? section(t('study.button'), list(studies.map((s) =>
        [s.name, s.values.map((v) => plain(v, 4) || '—').join(' / ')]))) : '',
      rows.length ? section(
        size > 1 ? t('copy.grouped', { interval: t(`chart.interval.${interval}` as 'chart.interval.1d'), n: size })
          : t('copy.candles', { interval: t(`chart.interval.${interval}` as 'chart.interval.1d') }),
        table(
          [t('copy.date'), t('copy.open'), t('copy.high'), t('copy.low'), t('copy.close'), ...(volume ? [t('common.volume')] : [])],
          rows.map((c) => [when(c.time), px(c.open), px(c.high), px(c.low), px(c.close), ...(volume ? [plain(c.volume, 0)] : [])]),
        ),
      ) : '',
    ],
  }, now)
}

export function profileText(p: Profile, source: string): string {
  return text({
    title: `${t('des.title')} · ${p.symbol} · ${securityName(p.symbol, p.name)}`,
    command: `${p.symbol} DES`,
    sources: [source],
    body: [
      list([
        [t('des.sector'), p.sector], [t('des.industry'), p.industry], [t('des.country'), p.country],
        [t('des.exchange'), p.exchange], [t('des.currency'), p.currency],
        [t('des.market_cap'), plain(p.marketCap, 0)], [t('des.pe'), plain(p.pe)], [t('des.forward_pe'), plain(p.forwardPe)],
        [t('des.dividend_yield'), p.dividendYield == null ? '' : `${plain(p.dividendYield)}%`],
        [t('des.beta'), plain(p.beta)], [t('des.high52'), px(p.high52)], [t('des.low52'), px(p.low52)],
        [t('des.employees'), plain(p.employees, 0)],
      ]),
      clean(p.description),
    ],
  })
}

export function newsText(symbol: string | null, items: NewsItem[], source: string, headline: (n: NewsItem) => string): string {
  return text({
    title: `${t('news.title')} · ${symbol ?? t('news.markets')}`,
    command: symbol ? `${symbol} N` : 'TOP',
    sources: [source],
    notes: [t('copy.news_note')],
    body: [table(
      [t('copy.date'), t('copy.headline'), t('copy.publisher'), t('copy.link')],
      items.map((n) => [n.time ? when(n.time) : '', headline(n), n.mock ? t('news.mock.publisher') : n.publisher, n.link]),
    )],
  })
}

export function watchlistText(quotes: Quote[], source: string): string {
  return text({
    title: t('watch.title'), command: 'W', sources: [source], notes: [t('copy.currency_mixed')],
    body: [table(quoteHead(), quotes.map(quoteRow))],
  })
}

export function marketsText(groups: MarketGroup[], source: string): string {
  return text({
    title: t('market.title'), command: 'MKT', sources: [source], notes: [t('copy.currency_mixed')],
    body: groups.map((g) => section(label(`market.${g.name}`, g.name), table(quoteHead(), g.quotes.map(quoteRow)))),
  })
}

// ------------------------------------------------------------------------- écrans

export function screenText(data: ScreenData): string {
  const columns = ['d1', 'w1', 'm1', 'ytd', 'y1'] as const
  const head = () => [t('common.ticker'), t('common.name'), t('common.last'), ...columns.map((c) => `${t(`horizon.${c}`)} %`), t('copy.date')]
  const cells = (r: ScreenRow): Cell[] =>
    [r.symbol, securityName(r.symbol, r.name), px(r.price), ...columns.map((c) => plain(r[c])), r.date]
  const groups = [...data.groups, ...(data.heatmap ? [data.heatmap] : [])]
  const { matrix, term } = data
  return text({
    title: t(`screen.${data.name}` as 'screen.EQ'), command: data.name, sources: [data.source],
    notes: [t('copy.currency_mixed')],
    body: [
      ...groups.map((g) => section(label(`group.${g.name}`, g.name), table(head(), g.rows.map(cells)))),
      matrix ? section(`${t('matrix.title')} (${t('copy.matrix')})`, table(
        ['', ...matrix.currencies],
        matrix.currencies.map((c, i) => [c, ...matrix.rate[i].map((v, j) => (i === j ? '1' : plain(v, 4)))]),
      )) : '',
      term?.length ? section(t('vix.title'), table(
        [t('copy.days'), t('snapshot.now'), t('snapshot.m1')], term.map((p) => [p.days, plain(p.now), plain(p.m1)]),
      )) : '',
    ],
  })
}

export function curveText(data: CurveData): string {
  const [now] = data.curves
  const point = (v: number | null) => plain(v, 0)
  return text({
    title: `${t('curve.title')} · ${label(`curve.label.${data.region}`, data.region)}`,
    command: `YCRV ${data.region}`, sources: [data.source],
    body: [
      section(t('curve.rates'), table(
        [t('copy.maturity'), ...data.curves.map((c) => `${t(`snapshot.${c.id}`)} (${c.date})`)],
        (now?.points ?? []).map((p, i) => [tenor(p.tenor), ...data.curves.map((c) => plain(c.points[i]?.value))]),
      )),
      section(t('curve.slope'), table(
        [t('copy.maturity'), t('snapshot.now'), t('snapshot.m1'), t('snapshot.y1')],
        data.spreads.map((s) => [tenor(s.name), point(s.now), point(s.m1), point(s.y1)]),
      )),
    ],
  })
}

/** Unité d'un indicateur, comme formatValue() l'écrit. */
const unitName = (unit: string) => (unit === 'pb' ? t('common.bp', { n: '' }).trim() : unit)

export function macroText(
  data: { source: string; region: string; indicators: MacroIndicator[] },
  policy?: { source: string; series: { series: string; points: MacroPoint[] }[] } | null,
): string {
  const at = (p: MacroPoint | null | undefined) => (p ? `${plain(p.value)} (${p.date})` : '')
  return text({
    title: `${t('eco.title')} · ${label(`region.${data.region}`, data.region)}`,
    command: `ECO ${data.region}`, sources: [data.source, policy?.source],
    body: [
      table(
        [t('copy.indicator'), t('copy.unit'), t('snapshot.now'), t('copy.previous'), t('snapshot.y1'), t('copy.details'), t('copy.series')],
        data.indicators.map((i) => {
          const key = `macro.${data.region}.${i.id}`
          return [label(key, i.id), unitName(i.unit), at(i.last), at(i.prev), at(i.yearAgo), label(`${key}.note`, ''), `${sourceName(i.source)} ${i.series}`]
        }),
      ),
      policy ? section(`${t('eco.policy')} (%)`, list(policy.series.map((s) => [label(`policy.${s.series}`, s.series), at(s.points.at(-1))]))) : '',
    ],
  })
}

export function optionsText(data: OptionChain, window: number): string {
  const s = data.summary
  const spot = data.spot ?? 0
  const around = Math.min(window || MAX_STRIKES, MAX_STRIKES)
  const atm = data.rows.reduce((best, r, i) => (Math.abs(r.strike - spot) < Math.abs(data.rows[best].strike - spot) ? i : best), 0)
  const rows = data.rows.slice(Math.max(0, atm - around), atm + around + 1)
  const iv = (v: number | null | undefined) => plain(v == null ? v : v * 100, 1)
  const side = ['common.volume', 'options.oi', 'options.iv', 'options.bid', 'options.ask', 'common.last'] as const
  return text({
    title: `${t('options.title')} · ${data.symbol} · ${securityName(data.symbol, data.name)} · ${data.expiry ?? ''}`,
    command: `${data.symbol} OMON`, sources: [data.source],
    notes: [t('copy.currency', { currency: 'USD' })], // seules les options américaines sont couvertes
    body: [
      s ? list([
        [t('options.price'), px(data.spot)],
        [t('copy.days'), s.days],
        [t('options.atm_iv'), s.atmIV == null ? '' : `${iv(s.atmIV)}%`],
        [t('options.expected_move', { n: s.days }), s.expectedMove == null ? '' : `± ${px(s.expectedMove)} (± ${plain(s.expectedMovePct, 1)}%)`],
        [t('options.volume_cp'), `${s.callVolume} / ${s.putVolume}`],
        [t('options.oi_cp'), `${s.callOI} / ${s.putOI}`],
        [t('options.max_pain'), px(s.maxPain)],
      ]) : '',
      section(t('copy.strikes', { n: around }), table(
        [t('options.strike'), ...(['CALL', 'PUT'] as const).flatMap((k) => side.map((c) => `${k} ${t(c)}`))],
        rows.map((r) => [px(r.strike), ...[r.call, r.put].flatMap((o) =>
          o ? [o.volume, o.oi, iv(o.iv), plain(o.bid), plain(o.ask), plain(o.last)] : ['', '', '', '', '', ''])]),
      )),
    ],
  })
}

export function ivolText(data: IVolData): string {
  const rate = (v: number | null | undefined) => (v == null ? '' : `${plain(v, 1)}%`)
  const smile = data.smile
  const step = Math.ceil((smile?.points.length ?? 0) / MAX_ROWS) || 1
  return text({
    title: `${t('ivol.title')} · ${data.symbol} · ${securityName(data.symbol, data.name)}`,
    command: `${data.symbol} IVOL`, sources: [data.source],
    body: [
      list([
        [t('options.price'), px(data.spot)],
        ...([10, 20, 30, 60, 90] as const).map((n): [string, Cell] =>
          [t('ivol.historical', { period: t('common.days', { n }) }), rate(data.hv[`hv${n}`])]),
        [t('ivol.historical', { period: t('ivol.one_year') }), rate(data.hv.hv252)],
        [t('ivol.implied'), rate(data.iv30)],
      ]),
      data.term.length ? section(`${t('ivol.term')} · ${t('ivol.term_help')}`, table(
        [t('copy.expiry'), t('copy.days'), t('options.iv')], data.term.map((p) => [p.expiry, p.days, plain(p.iv, 1)]),
      )) : '',
      smile?.points.length ? section(`${t('ivol.smile')} · ${smile.expiry}`, table(
        [t('options.strike'), 'CALL / PUT', t('options.iv')],
        smile.points.filter((_, i) => i % step === 0).map((p) => [px(p.strike), p.type.toUpperCase(), plain(p.iv, 1)]),
      )) : '',
    ],
  })
}

export function moversText(kind: 'ACTIVE' | 'GAINERS' | 'LOSERS', rows: MoverRow[], source: string): string {
  return text({
    title: `${t('movers.title')} · ${t(`movers.${kind}`)}`, command: kind === 'ACTIVE' ? 'MOST' : `MOST ${kind}`,
    sources: [source], notes: [t('copy.currency', { currency: 'USD' })],
    body: [table(
      [t('common.ticker'), t('common.name'), t('common.last'), t('common.change_pct'), t('common.volume'), t('movers.average'), t('movers.relative'), t('movers.market_cap')],
      rows.map((r) => [r.symbol, r.name, px(r.price), plain(r.changePct), plain(r.volume, 0), plain(r.avgVolume, 0), plain(r.relVolume), plain(r.marketCap, 0)]),
    )],
  })
}

export function compareText(series: CompareSeries[], period: string, source: string): string {
  return text({
    title: `${t('compare.title')} · ${period}`,
    command: `${series.map((s) => s.symbol).join(' ')} COMP ${period}`, sources: [source],
    body: [table(
      [t('common.ticker'), t('common.name'), `${t('copy.performance')} (%)`, `${t('copy.highest')} (%)`, `${t('copy.lowest')} (%)`, t('copy.from'), t('copy.to')],
      series.map(({ symbol, name, points }) => {
        const last = points.at(-1)
        if (!last) return [symbol, securityName(symbol, name), t('common.na'), '', '', '', '']
        const high = points.reduce((a, b) => (b.value > a.value ? b : a))
        const low = points.reduce((a, b) => (b.value < a.value ? b : a))
        return [symbol, securityName(symbol, name), plain(last.value), `${plain(high.value)} (${when(high.time)})`,
          `${plain(low.value)} (${when(low.time)})`, when(points[0].time), when(last.time)]
      }),
    )],
  })
}
