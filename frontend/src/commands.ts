/**
 * Analyseur de la ligne de commande.
 *
 * Syntaxe inspirée des terminaux financiers : on tape un symbole puis une fonction.
 *   AAPL            → charge Apple (graphique + fiche + actualités)
 *   AAPL GP 6M      → graphique sur 6 mois
 *   MC.PA DES       → fiche société
 *   TSLA N          → actualités
 *   ADD NVDA        → ajoute à la liste de suivi
 *   DEL NVDA        → retire de la liste de suivi
 *   TOP             → actualités générales
 *   AAPL MSFT COMP  → compare des titres (jusqu'à 6), en % depuis le début de la période
 *   EQ · FX · CMDTY · CRYPTO → écran par classe d'actifs
 *   YCRV [US|EU]    → courbe des taux
 *   ECO [US|EU|FR]  → indicateurs économiques (inflation, chômage, PIB, taux directeurs)
 *   AAPL OMON       → chaîne d'options (titres américains)
 *   AAPL IVOL       → volatilité historique et implicite du titre
 *   VOL             → indices de volatilité (VIX…)
 *   MOST [GAINERS|LOSERS] → valeurs les plus échangées, plus fortes hausses ou baisses (US)
 *   LYT [nom]       → dispositions des panneaux (LYT SAVE nom · LYT DEL nom · LYT RESET)
 *   HELP            → aide
 *
 * Les alias français, anglais et espagnols marchent toujours, quelle que soit la langue affichée.
 */
import type { Message } from './i18n'

export type Panel = 'GP' | 'DES' | 'N' | 'MKT' | 'W' | 'V'

export type ScreenName = 'EQ' | 'FX' | 'CMDTY' | 'CRYPTO' | 'VOL'
export type MoverKind = 'ACTIVE' | 'GAINERS' | 'LOSERS'
export type Region = 'US' | 'EU'
export type MacroRegion = 'US' | 'EU' | 'FR'

/** Ce qu'affiche la zone centrale. */
export type View =
  | { kind: 'security' }
  | { kind: 'compare'; symbols: string[] }
  | { kind: 'screen'; name: ScreenName }
  | { kind: 'curve'; region: Region }
  | { kind: 'macro'; region: MacroRegion }
  | { kind: 'options'; symbol: string }
  | { kind: 'ivol'; symbol: string }
  | { kind: 'movers'; mover: MoverKind }

export const MAX_COMPARE = 6

// Codes d'écran et leurs alias en français, en anglais et en espagnol.
const SCREENS: Record<string, ScreenName | 'YCRV'> = {
  EQ: 'EQ', ACTIONS: 'EQ', EQUITIES: 'EQ', STOCKS: 'EQ', ACCIONES: 'EQ', WEI: 'EQ',
  FX: 'FX', FXC: 'FX', DEVISES: 'FX', CURRENCIES: 'FX', DIVISAS: 'FX',
  CMDTY: 'CMDTY', MATIERES: 'CMDTY', 'MATIÈRES': 'CMDTY', COMMODITIES: 'CMDTY', MATERIAS: 'CMDTY',
  CRYPTO: 'CRYPTO', CRIPTO: 'CRYPTO',
  VOL: 'VOL', VOLATILITE: 'VOL', 'VOLATILITÉ': 'VOL', VOLATILITY: 'VOL', VOLATILIDAD: 'VOL',
  YCRV: 'YCRV', TAUX: 'YCRV', RATES: 'YCRV', YIELDS: 'YCRV', TIPOS: 'YCRV', GC: 'YCRV',
}

const MOVERS: Record<string, MoverKind> = {
  HAUSSES: 'GAINERS', UP: 'GAINERS', GAINERS: 'GAINERS', SUBIDAS: 'GAINERS',
  BAISSES: 'LOSERS', DOWN: 'LOSERS', LOSERS: 'LOSERS', BAJADAS: 'LOSERS',
}

export const PERIODS = {
  '1D': { period: '1d', interval: '5m' },
  '5D': { period: '5d', interval: '30m' },
  '1M': { period: '1mo', interval: '1d' },
  '3M': { period: '3mo', interval: '1d' },
  '6M': { period: '6mo', interval: '1d' },
  YTD: { period: 'ytd', interval: '1d' },
  '1Y': { period: '1y', interval: '1d' },
  '5Y': { period: '5y', interval: '1wk' },
  MAX: { period: 'max', interval: '1mo' },
} as const

export type PeriodKey = keyof typeof PERIODS

export type Command =
  | { kind: 'load'; symbol?: string; panel?: Panel; period?: PeriodKey }
  | { kind: 'compare'; symbols: string[]; period?: PeriodKey }
  | { kind: 'view'; view: View }
  | { kind: 'symbolView'; view: 'options' | 'ivol'; symbol?: string }
  | { kind: 'layout'; action: 'menu' | 'load' | 'save' | 'del' | 'reset' | 'lock'; name?: string }
  | { kind: 'add'; symbols: string[] }
  | { kind: 'del'; symbols: string[] }
  | { kind: 'top' }
  | { kind: 'help' }
  | { kind: 'error'; message: Message | null }

const PANELS: Record<string, Panel> = { GP: 'GP', DES: 'DES', N: 'N', CN: 'N', MKT: 'MKT', W: 'W', WL: 'W' }
// Mots tolérés pour garder les habitudes (« AAPL US EQUITY GO ») : ignorés.
const NOISE = new Set(['GO', 'EQUITY', 'INDEX', 'CURNCY', 'COMDTY', 'US', '<GO>'])

const error = (key: Message['key'], params?: Message['params']): Command => ({ kind: 'error', message: { key, params } })

const SYMBOL = /^[\^A-Z0-9.=\-]{1,15}$/

export function parse(input: string): Command {
  const tokens = input.trim().toUpperCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return { kind: 'error', message: null }

  const [head, ...rest] = tokens
  if (head === 'HELP' || head === 'AIDE' || head === 'AYUDA' || head === '?') return { kind: 'help' }
  if (head === 'TOP') return { kind: 'top' }
  if (head === 'ECO' || head === 'ECON' || head === 'MACRO') {
    const r = rest[0] === 'EU' || rest[0] === 'EUR' || rest[0] === 'EZ' ? 'EU' : rest[0] === 'FR' ? 'FR' : 'US'
    return { kind: 'view', view: { kind: 'macro', region: r } }
  }
  if (head === 'MOST' || head === 'MOV' || head === 'MOVERS') {
    return { kind: 'view', view: { kind: 'movers', mover: MOVERS[rest[0]] ?? 'ACTIVE' } }
  }
  // Fonctions d'un titre : « AAPL OMON », ou « OMON » seul pour le titre affiché.
  const fn = tokens.find((t) => t === 'OMON' || t === 'OPT' || t === 'IVOL' || t === 'HVOL')
  if (fn) {
    const others = tokens.filter((t) => t !== fn && !NOISE.has(t))
    if (others.length > 1) return error('command.one_symbol', { fn })
    return { kind: 'symbolView', view: fn === 'OMON' || fn === 'OPT' ? 'options' : 'ivol', symbol: others[0] }
  }
  if (head === 'LYT' || head === 'LAYOUT' || head === 'DISPO') {
    const [sub, ...name] = rest
    const n = name.join(' ')
    if (!sub) return { kind: 'layout', action: 'menu' }
    if (sub === 'SAVE') return n ? { kind: 'layout', action: 'save', name: n } : error('command.save_name')
    if (sub === 'DEL') return n ? { kind: 'layout', action: 'del', name: n } : error('command.delete_name')
    if (sub === 'RESET') return { kind: 'layout', action: 'reset' }
    if (sub === 'LOCK') return { kind: 'layout', action: 'lock' }
    return { kind: 'layout', action: 'load', name: rest.join(' ') }
  }
  if (head in SCREENS) {
    const code = SCREENS[head]
    if (code === 'YCRV') {
      const region = rest[0] === 'EU' || rest[0] === 'EUR' ? 'EU' : 'US'
      return { kind: 'view', view: { kind: 'curve', region } }
    }
    return { kind: 'view', view: { kind: 'screen', name: code } }
  }
  if (head === 'ADD' || head === 'DEL') {
    const list = [...new Set(rest.flatMap((t) => t.split(',')).filter(Boolean))]
    if (list.length === 0) return error('command.symbol_needed', { command: head })
    const bad = list.find((s) => !SYMBOL.test(s))
    if (bad) return error('command.invalid_symbol', { symbol: bad })
    return head === 'ADD' ? { kind: 'add', symbols: list } : { kind: 'del', symbols: list }
  }

  const cmd: Extract<Command, { kind: 'load' }> = { kind: 'load' }
  const symbols: string[] = []
  let comp = false
  for (const t of tokens) {
    if (NOISE.has(t)) continue
    if (t === 'COMP' || t === 'COMPARE' || t === 'VS') comp = true
    else if (t in PANELS) cmd.panel = PANELS[t]
    else if (t in PERIODS) cmd.period = t as PeriodKey
    else if (SYMBOL.test(t)) {
      if (!symbols.includes(t)) symbols.push(t)
    } else return error('command.unknown', { command: t })
  }
  // Plusieurs symboles (ou COMP) : comparaison.
  if (comp || symbols.length > 1) {
    if (symbols.length < 2) return error('command.compare_min')
    if (symbols.length > MAX_COMPARE) return error('command.compare_max', { max: MAX_COMPARE })
    return { kind: 'compare', symbols, period: cmd.period }
  }
  cmd.symbol = symbols[0]
  if (cmd.period) cmd.panel ??= 'GP'
  return cmd
}
