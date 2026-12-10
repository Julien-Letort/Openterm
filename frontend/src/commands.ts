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
 *   HELP            → aide
 */

export type Panel = 'GP' | 'DES' | 'N' | 'MKT' | 'W'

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
  if (head === 'ADD' || head === 'DEL') {
    if (rest.length === 0) return { kind: 'error', message: `${head} : indiquez au moins un symbole` }
    return head === 'ADD' ? { kind: 'add', symbols: rest } : { kind: 'del', symbols: rest }
  }

  const cmd: Extract<Command, { kind: 'load' }> = { kind: 'load' }
  for (const t of tokens) {
    if (NOISE.has(t)) continue
    if (t in PANELS) cmd.panel = PANELS[t]
    else if (t in PERIODS) {
      cmd.period = t as PeriodKey
      cmd.panel ??= 'GP'
    } else if (!cmd.symbol && /^[\^A-Z0-9.=\-]{1,15}$/.test(t)) cmd.symbol = t
    else return { kind: 'error', message: `Commande inconnue : ${t}` }
  }
  return cmd
}
