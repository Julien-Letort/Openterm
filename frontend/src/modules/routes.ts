/**
 * Les quatre modules, leurs vues et leurs adresses (« #portfolio/pnl »). Le bouton « précédent » du navigateur, une
 * adresse envoyée à quelqu'un et la ligne de commande mènent donc au même endroit.
 */
import type { Key } from '../i18n'
import { KINDS, ON_SECURITY, type Kind } from './portfolio/transaction'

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
  /** Titre ouvert : « #portfolio/holdings/nvda », « #markets/chart/NVDA ». « #markets/watchlist/edit » modifie la liste,
   * et « #tax/summary/isa » ouvre un point à vérifier.
   * Dans Trades : « #trades/ideas/asml », « new », « edit-asml », « closed », « #trades/orders/fill-vusa »,
   * et « #trades/strategies/new ». */
  asset?: string
  /** Opération à ajouter : « #portfolio/add/sell/nvda ». */
  add?: { kind: Kind; asset?: string }
  /** Titre dont on saisit le prix : « #portfolio/price/alneo ». */
  price?: string
  /** Écran du portefeuille sans titre : « #portfolio/account » ajoute un compte, « #portfolio/import » un fichier. */
  screen?: Screen
}
const SCREENS = ['account', 'import', 'import/check', 'import/lines'] as const
export type Screen = (typeof SCREENS)[number]

/** Périodes proposées par les vues qui en ont. */
export const PERIODS = {
  chart: ['1M', '6M', '1Y', '5Y'], holdings: ['YTD', '1Y', 'ALL'], pnl: ['1M', 'YTD', '1Y', 'ALL'], risk: ['6M', '1Y', '3Y'],
} as const
export type PeriodView = keyof typeof PERIODS
export type PeriodId = (typeof PERIODS)[PeriodView][number]
export const periodsOf = (view: ViewId): readonly PeriodId[] => (Object.hasOwn(PERIODS, view) ? PERIODS[view as PeriodView] : [])

/** Vues qui ouvrent un titre. */
const OPENING: readonly ViewId[] = ['holdings', 'chart', 'watchlist', 'summary', 'ideas', 'orders', 'strategies']

export const MODULE_IDS = Object.keys(MODULES) as ModuleId[]
export const viewsOf = (module: ModuleId): readonly ViewId[] => MODULES[module].views
export const moduleName = (module: ModuleId): Key => `module.${module}`
export const viewName = (view: ViewId): Key => `view.${view}`

/** Adresse d'une vue. La première d'un module n'est pas écrite : « #portfolio ». */
export function href({ module, view, asset, add, price, screen }: Route): string {
  if (screen) return `#portfolio/${screen}`
  if (price) return `#portfolio/price/${encodeURIComponent(price)}`
  if (add) return ['#portfolio/add', add.kind, ...(add.asset ? [encodeURIComponent(add.asset)] : [])].join('/')
  if (asset) return `#${module}/${view}/${encodeURIComponent(asset)}`
  return view === viewsOf(module)[0] ? `#${module}` : `#${module}/${view}`
}

/** Vue d'une adresse, sans son « # ». Une adresse inconnue mène à la première vue du module, ou aux marchés. */
export function route(hash: string): Route {
  const [id, name, asset, of] = hash.split('/')
  const module = MODULE_IDS.find((m) => m === id) ?? 'markets'
  if (module === 'portfolio' && name === 'add') {
    return { module, view: 'holdings', add: { kind: KINDS.find((k) => k === asset) ?? 'buy', ...(of ? { asset: decoded(of) } : {}) } }
  }
  const screen = module === 'portfolio' && SCREENS.find((s) => s === hash.split('/').slice(1).join('/'))
  if (screen) return { module, view: 'holdings', screen }
  if (module === 'portfolio' && name === 'price' && asset) return { module, view: 'holdings', price: decoded(asset) }
  const view = viewsOf(module).find((v) => v === name) ?? viewsOf(module)[0]
  return asset && view === name && OPENING.includes(view) ? { module, view, asset: decoded(asset) } : { module, view }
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
  IMP: 'portfolio/import', IMPORT: 'portfolio/import', IMPORTER: 'portfolio/import', IMPORTAR: 'portfolio/import',
  TAX: 'tax', IMPOTS: 'tax', IMPÔTS: 'tax', IMPUESTOS: 'tax',
}

const KIND_WORDS: Record<string, Kind> = {
  BUY: 'buy', ACHAT: 'buy', COMPRA: 'buy', SELL: 'sell', VENTE: 'sell', VENTA: 'sell',
  DIVIDEND: 'dividend', DIVIDENDE: 'dividend', DIVIDENDO: 'dividend', INTEREST: 'interest', INTÉRÊTS: 'interest',
  INTERETS: 'interest', INTERESES: 'interest', FEE: 'fee', FRAIS: 'fee', COMISIÓN: 'fee', COMISION: 'fee',
  DEPOSIT: 'deposit', DÉPÔT: 'deposit', DEPOT: 'deposit', INGRESO: 'deposit',
  WITHDRAWAL: 'withdrawal', RETRAIT: 'withdrawal', RETIRADA: 'withdrawal',
  TRANSFER: 'transfer', VIREMENT: 'transfer', TRASPASO: 'transfer', EXCHANGE: 'exchange', CHANGE: 'exchange', CAMBIO: 'exchange',
  SPLIT: 'split', DIVISION: 'split', DIVISIÓN: 'split', SWAP: 'swap', ÉCHANGE: 'swap', ECHANGE: 'swap', PERMUTA: 'swap',
}

interface Command {
  route: Route
  account?: string
  period?: PeriodId
}

/**
 * Ce que demande une commande ; null si elle n'est pas connue. « PORT PEA » choisit un compte, « PORT NVDA » ouvre un
 * titre détenu, « NVDA GP 6M » son graphique, « RISK 3Y » choisit une période, « ADD SELL NVDA » ajoute une opération sur un titre connu.
 */
export function command(input: string, accounts: { id: string; name: string }[],
  held: { asset: string; symbol: string }[] = [], known = held): Command | null {
  const text = input.trim().toUpperCase().replace(/\s+/g, ' ')
  if (Object.hasOwn(COMMANDS, text)) return { route: route(COMMANDS[text]) }
  const account = accounts.find((a) => text === `PORT ${a.name.toUpperCase()}`)
  if (account) return { route: route('portfolio'), account: account.id }
  const security = held.find((h) => text === `PORT ${h.symbol.toUpperCase()}`)
  if (security) return { route: { ...route('portfolio'), asset: security.asset } }
  const [verb, ...words] = text.split(' ')
  if (verb === 'ADD') {
    const kind = Object.hasOwn(KIND_WORDS, words[0] ?? '') ? KIND_WORDS[words.shift()!] : 'buy'
    const asset = known.find((k) => k.symbol.toUpperCase() === words[0])?.asset
    if (words.length > (asset && ON_SECURITY.includes(kind) ? 1 : 0)) return null
    return { route: { ...route('portfolio'), add: { kind, asset } } }
  }
  // « NVDA », « NVDA GP », « NVDA GP 6M » : comme dans le terminal.
  const [, ticker, , span] = /^(\S+?)( GP)?(?: (\S+))?$/.exec(text) ?? []
  const quoted = known.find((k) => k.symbol.toUpperCase() === ticker)
  if (quoted) {
    const period = PERIODS.chart.find((p) => p === span)
    return span && !period ? null : { route: { module: 'markets', view: 'chart', asset: quoted.symbol }, period }
  }
  const [, start, last] = /^(.+) (\S+)$/.exec(text) ?? []
  if (!start || !Object.hasOwn(COMMANDS, start)) return null
  const asked = route(COMMANDS[start])
  const period = periodsOf(asked.view).find((p) => p === last)
  return period ? { route: asked, period } : null
}
