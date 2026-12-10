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
 *   HELP            → aide
 */

export type Panel = 'GP' | 'DES' | 'N' | 'MKT' | 'W' | 'V'

export type ScreenName = 'EQ' | 'FX' | 'CMDTY' | 'CRYPTO'
export type Region = 'US' | 'EU'

/** Ce qu'affiche la zone centrale. */
export type View =
  | { kind: 'security' }
  | { kind: 'compare'; symbols: string[] }
  | { kind: 'screen'; name: ScreenName }
  | { kind: 'curve'; region: Region }

export const MAX_COMPARE = 6

// Codes d'écran et leurs alias en français.
const SCREENS: Record<string, ScreenName | 'YCRV'> = {
  EQ: 'EQ', ACTIONS: 'EQ', WEI: 'EQ',
  FX: 'FX', FXC: 'FX', DEVISES: 'FX',
  CMDTY: 'CMDTY', MATIERES: 'CMDTY', 'MATIÈRES': 'CMDTY',
  CRYPTO: 'CRYPTO',
  YCRV: 'YCRV', TAUX: 'YCRV', GC: 'YCRV',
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
  | { kind: 'add'; symbols: string[] }
  | { kind: 'del'; symbols: string[] }
  | { kind: 'top' }
  | { kind: 'help' }
  | { kind: 'error'; message: string }

const PANELS: Record<string, Panel> = { GP: 'GP', DES: 'DES', N: 'N', CN: 'N', MKT: 'MKT', W: 'W', WL: 'W' }
// Mots tolérés pour garder les habitudes (« AAPL US EQUITY GO ») : ignorés.
const NOISE = new Set(['GO', 'EQUITY', 'INDEX', 'CURNCY', 'COMDTY', 'US', '<GO>'])

export function parse(input: string): Command {
  const tokens = input.trim().toUpperCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return { kind: 'error', message: '' }

  const [head, ...rest] = tokens
  if (head === 'HELP' || head === '?') return { kind: 'help' }
  if (head === 'TOP') return { kind: 'top' }
  if (head in SCREENS) {
    const code = SCREENS[head]
    if (code === 'YCRV') {
      const region = rest[0] === 'EU' || rest[0] === 'EUR' ? 'EU' : 'US'
      return { kind: 'view', view: { kind: 'curve', region } }
    }
    return { kind: 'view', view: { kind: 'screen', name: code } }
  }
  if (head === 'ADD' || head === 'DEL') {
    if (rest.length === 0) return { kind: 'error', message: `${head} : indiquez au moins un symbole` }
    return head === 'ADD' ? { kind: 'add', symbols: rest } : { kind: 'del', symbols: rest }
  }

  const cmd: Extract<Command, { kind: 'load' }> = { kind: 'load' }
  const symbols: string[] = []
  let comp = false
  for (const t of tokens) {
    if (NOISE.has(t)) continue
    if (t === 'COMP' || t === 'COMPARE' || t === 'VS') comp = true
    else if (t in PANELS) cmd.panel = PANELS[t]
    else if (t in PERIODS) cmd.period = t as PeriodKey
    else if (/^[\^A-Z0-9.=\-]{1,15}$/.test(t)) {
      if (!symbols.includes(t)) symbols.push(t)
    } else return { kind: 'error', message: `Commande inconnue : ${t}` }
  }
  // Plusieurs symboles (ou COMP) : comparaison.
  if (comp || symbols.length > 1) {
    if (symbols.length < 2) return { kind: 'error', message: 'COMP : indiquez au moins deux symboles, ex. AAPL MSFT COMP' }
    if (symbols.length > MAX_COMPARE) return { kind: 'error', message: `COMP : ${MAX_COMPARE} titres au maximum` }
    return { kind: 'compare', symbols, period: cmd.period }
  }
  cmd.symbol = symbols[0]
  if (cmd.period) cmd.panel ??= 'GP'
  return cmd
}
