/**
 * Les quatre modules, leurs vues et leurs adresses (« #portfolio/pnl »). Le bouton « précédent » du navigateur, une
 * adresse envoyée à quelqu'un et la ligne de commande mènent donc au même endroit.
 */
import type { Key } from '../i18n'

export const MODULES = {
  markets: { code: 'MKT', views: ['overview', 'chart', 'watchlist', 'news'] },
  trades: { code: 'TRD', views: ['ideas', 'orders', 'strategies'] },
  portfolio: { code: 'PORT', views: ['holdings', 'pnl', 'risk'] },
  tax: { code: 'TAX', views: ['summary'] },
} as const
export type ModuleId = keyof typeof MODULES
export type ViewId = (typeof MODULES)[ModuleId]['views'][number]
export interface Route {
  module: ModuleId
  view: ViewId
  /** Titre ouvert depuis les positions : « #portfolio/holdings/nvda ». */
  asset?: string
}

/** Périodes proposées par les vues qui en ont. */
export const PERIODS = {
  holdings: ['YTD', '1Y', 'ALL'], pnl: ['1M', 'YTD', '1Y', 'ALL'], risk: ['6M', '1Y', '3Y'],
} as const
export type PeriodView = keyof typeof PERIODS
export type PeriodId = (typeof PERIODS)[PeriodView][number]
export const periodsOf = (view: ViewId): readonly PeriodId[] => (Object.hasOwn(PERIODS, view) ? PERIODS[view as PeriodView] : [])

export const MODULE_IDS = Object.keys(MODULES) as ModuleId[]
export const viewsOf = (module: ModuleId): readonly ViewId[] => MODULES[module].views
export const moduleName = (module: ModuleId): Key => `module.${module}`
export const viewName = (view: ViewId): Key => `view.${view}`

/** Adresse d'une vue. La première d'un module n'est pas écrite : « #portfolio ». */
export function href({ module, view, asset }: Route): string {
  if (asset) return `#${module}/${view}/${encodeURIComponent(asset)}`
  return view === viewsOf(module)[0] ? `#${module}` : `#${module}/${view}`
}

/** Vue d'une adresse, sans son « # ». Une adresse inconnue mène à la première vue du module, ou aux marchés. */
export function route(hash: string): Route {
  const [id, name, asset] = hash.split('/')
  const module = MODULE_IDS.find((m) => m === id) ?? 'markets'
  const view = viewsOf(module).find((v) => v === name) ?? viewsOf(module)[0]
  return asset && name === 'holdings' && view === name ? { module, view, asset: decoded(asset) } : { module, view }
}

/** Une adresse tapée à la main peut contenir un « % » isolé. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

// Codes et alias français, anglais et espagnols, comme dans commands.ts.
const COMMANDS: Record<string, string> = {
  MKT: 'markets', MARKETS: 'markets', MARCHES: 'markets', MARCHÉS: 'markets', MERCADOS: 'markets',
  TRD: 'trades', TRADES: 'trades', IDEAS: 'trades', IDÉES: 'trades', IDEES: 'trades',
  ORD: 'trades/orders', ORDERS: 'trades/orders', ORDRES: 'trades/orders', ORDENES: 'trades/orders', ÓRDENES: 'trades/orders',
  STRAT: 'trades/strategies', STRATEGIES: 'trades/strategies', STRATÉGIES: 'trades/strategies', ESTRATEGIAS: 'trades/strategies',
  PORT: 'portfolio', PORTFOLIO: 'portfolio', PORTEFEUILLE: 'portfolio', CARTERA: 'portfolio',
  PNL: 'portfolio/pnl', 'P&L': 'portfolio/pnl', 'PORT PNL': 'portfolio/pnl', RÉSULTAT: 'portfolio/pnl',
  RESULTAT: 'portfolio/pnl', RESULTADO: 'portfolio/pnl',
  RISK: 'portfolio/risk', 'PORT RISK': 'portfolio/risk', RISQUE: 'portfolio/risk', RIESGO: 'portfolio/risk',
  TAX: 'tax', IMPOTS: 'tax', IMPÔTS: 'tax', IMPUESTOS: 'tax',
}

interface Command {
  route: Route
  account?: string
  period?: PeriodId
}

/**
 * Ce que demande une commande ; null si elle n'est pas connue. « PORT PEA » choisit un compte, « PORT NVDA » ouvre un
 * titre détenu, « RISK 3Y » choisit une période.
 */
export function command(input: string, accounts: { id: string; name: string }[],
  held: { asset: string; symbol: string }[] = []): Command | null {
  const text = input.trim().toUpperCase().replace(/\s+/g, ' ')
  if (Object.hasOwn(COMMANDS, text)) return { route: route(COMMANDS[text]) }
  const account = accounts.find((a) => text === `PORT ${a.name.toUpperCase()}`)
  if (account) return { route: route('portfolio'), account: account.id }
  const security = held.find((h) => text === `PORT ${h.symbol.toUpperCase()}`)
  if (security) return { route: { ...route('portfolio'), asset: security.asset } }
  const [, start, last] = /^(.+) (\S+)$/.exec(text) ?? []
  if (!start || !Object.hasOwn(COMMANDS, start)) return null
  const asked = route(COMMANDS[start])
  const period = periodsOf(asked.view).find((p) => p === last)
  return period ? { route: asked, period } : null
}
