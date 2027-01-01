/**
 * Données d'exemple de la démo, avec les opérations de ledger.json. Tout est inventé, sauf les noms et les symboles.
 *
 * Les dates sont celles de la maquette (calendar.ts les rapproche d'aujourd'hui). Aucune phrase ici : les textes sont
 * dans locales/, sous « demo. ».
 */
import type { Key } from '../i18n'

/** Personne inventée. « example.com » est réservé aux exemples : l'adresse n'appartient à personne. */
export const PERSON = { name: 'Camille Martin', email: 'camille@example.com' }

export interface Security {
  name: string
  currency: string | null
  last: number
  previous: number
  /** Cours fixés à une date : ceux des opérations, et quelques points qui donnent son allure à la courbe. */
  fixed: Record<string, number>
  /** Variation habituelle d'un jour, puis part due au marché et part due à la technologie. */
  moves: [daily: number, market: number, tech: number]
}

const quoted = (name: string, currency: string | null, last: number, previous: number, start: number,
  moves: Security['moves'], fixed: Record<string, number> = {}): Security =>
  ({ name, currency, last, previous, moves, fixed: { '2021-12-31': start, ...fixed } })

export const SECURITIES = {
  BTC: quoted('Bitcoin', 'USD', 100_817.54, 97_997.28, 38_000, [0.026, 0.2, 0.5], {
    '2025-10-06': 65_920, '2025-11-03': 65_120, '2025-12-01': 61_960, '2026-01-05': 60_920, '2026-02-02': 55_680,
    '2026-03-02': 58_800, '2026-10-08': 83_237, '2026-11-04': 77_500,
  }),
  VUSA: quoted('S&P 500 ETF', 'GBP', 84.2, 83.73, 48, [0.01, 0.62, 0.68], {
    '2025-12-22': 66.06, '2026-01-19': 66.82, '2026-02-16': 65.42, '2026-03-16': 66.06, '2026-04-20': 69.23,
    '2026-05-18': 71.68, '2026-06-15': 73.01, '2026-07-20': 75.31, '2026-08-17': 76.47, '2026-09-21': 79.04,
    '2026-10-19': 81.25, '2026-11-04': 76.9, '2026-12-22': 83.1, '2026-12-23': 82.48,
  }),
  AAPL: quoted('Apple', 'USD', 226.41, 235.02, 150, [0.015, 0.45, 0.65], { '2026-03-03': 182.3, '2026-11-04': 207.5 }),
  NVDA: quoted('NVIDIA', 'USD', 142.9, 140, 24, [0.022, 0.42, 0.72], {
    '2025-11-10': 84, '2025-12-31': 110, '2026-02-09': 93.9, '2026-05-14': 134.79, '2026-11-04': 121.4,
  }),
  'MC.PA': quoted('LVMH', 'EUR', 641.23, 640.01, 497.46, [0.015, 0.75, 0.15], {
    '2026-01-20': 738.5, '2026-06-08': 665.7, '2026-11-04': 598.2,
  }),
  'ASML.AS': quoted('ASML', 'EUR', 694.43, 690.01, 470, [0.018, 0.55, 0.55], {
    '2025-11-05': 600, '2025-12-02': 632, '2025-12-31': 700, '2026-07-01': 651, '2026-11-04': 628.4,
  }),
  'TTE.PA': quoted('TotalEnergies', 'EUR', 56.12, 56, 45, [0.013, 0.65, -0.15], {
    '2025-10-14': 51.4, '2025-12-31': 59, '2026-11-04': 53.1,
  }),
  MSFT: quoted('Microsoft', 'USD', 440.15, 439.97, 290, [0.013, 0.35, 0.65]),
  AMZN: quoted('Amazon', 'USD', 220.92, 215.01, 150, [0.017, 0.35, 0.6]),
  'AIR.PA': quoted('Airbus', 'EUR', 167.53, 165.01, 108, [0.015, 0.65, 0.1], { '2026-11-30': 157.4 }),
  'SAP.DE': quoted('SAP', 'EUR', 233.85, 250, 104, [0.014, 0.5, 0.45]),
  '^GSPC': quoted('S&P 500', null, 6083.82, 6049.94, 4300, [0.009, 0.55, 0.65]),
  '^FCHI': quoted('CAC 40', null, 7800.68, 7900.22, 6900, [0.009, 0.92, 0.1]),
  '^STOXX50E': quoted('Euro Stoxx 50', null, 5303.49, 5350.04, 4000, [0.008, 0.93, 0.2], {
    '2025-12-31': 4861.1, '2026-10-19': 5420, '2026-11-04': 4958,
  }),
  '^FTSE': quoted('FTSE 100', null, 8862.65, 8699.96, 7500, [0.008, 0.85, 0]),
  'EURUSD=X': quoted('EUR/USD', null, 1.0876, 1.09, 1.14, [0.004, 0, 0]),
  'GBPUSD=X': quoted('GBP/USD', null, 1.2995, 1.29, 1.35, [0.004, 0.2, 0]),
  'GC=F': quoted('Gold', null, 2779.44, 2750.02, 1810, [0.008, -0.1, 0]),
  'BZ=F': quoted('Brent', null, 74.88, 74.51, 90, [0.018, 0.2, 0]),
  '^TNX': quoted('US 10Y', null, 4.2562, 4.2498, 1.9, [0.014, 0, 0]),
  'ETH-USD': quoted('Ethereum', 'USD', 3596.18, 3600.14, 2900, [0.032, 0.15, 0.45]),
} satisfies Record<string, Security>
export type Ticker = keyof typeof SECURITIES

/**
 * Euros pour une unité. Comme avec un taux publié une fois par jour, les deux dernières séances ont le même : la
 * variation du jour ne vient que des cours.
 */
const EUR_USD = SECURITIES['EURUSD=X'].last
export const RATES: Record<'USD' | 'GBP', Security> = {
  USD: quoted('USD', 'EUR', 1 / EUR_USD, 1 / EUR_USD, 0.877, [0.004, 0, 0], {
    '2025-10-06': 0.9418, '2025-11-03': 0.9513, '2025-11-10': 0.9613, '2025-12-01': 0.9238, '2026-01-05': 0.9029,
    '2026-02-02': 0.8937, '2026-02-09': 0.895, '2026-03-02': 0.8995, '2026-03-03': 0.9, '2026-03-20': 0.9052,
    '2026-05-14': 0.9167, '2026-05-21': 0.9161, '2026-07-02': 0.9211, '2026-08-12': 0.9204, '2026-10-08': 0.9188,
    '2026-11-12': 0.9222,
  }),
  GBP: quoted('GBP', 'EUR', SECURITIES['GBPUSD=X'].last / EUR_USD, SECURITIES['GBPUSD=X'].last / EUR_USD, 1.184,
    [0.003, 0, 0], {
      '2025-12-22': 1.1768, '2026-01-19': 1.1718, '2026-02-16': 1.167, '2026-03-16': 1.1629, '2026-03-25': 1.1653,
      '2026-04-20': 1.1662, '2026-05-18': 1.1704, '2026-06-15': 1.1723, '2026-06-24': 1.1698, '2026-07-20': 1.1682,
      '2026-08-17': 1.1657, '2026-09-21': 1.1734, '2026-09-23': 1.1719, '2026-10-19': 1.1744, '2026-12-22': 1.1901,
    }),
}

/** Opération dont le taux de change manque : on prend un taux saisi à la main, et on le dit. */
export const RATE_MISSING = '2026-08-12-ibkr-aapl-dividend'

/** Pays d'une position. Un fonds n'est pas décomposé, et un crypto-actif n'a pas de pays. */
export const COUNTRIES: Record<string, string> = { AAPL: 'US', NVDA: 'US', 'MC.PA': 'FR', 'TTE.PA': 'FR', 'ASML.AS': 'NL',
  MSFT: 'US', AMZN: 'US', 'AIR.PA': 'NL', 'SAP.DE': 'DE' }

export const MARKETS: { code: 'indices' | 'currencies' | 'commodities' | 'rates' | 'crypto'; symbols: Ticker[] }[] = [
  { code: 'indices', symbols: ['^GSPC', '^FCHI', '^STOXX50E', '^FTSE'] },
  { code: 'currencies', symbols: ['EURUSD=X', 'GBPUSD=X'] },
  { code: 'commodities', symbols: ['GC=F', 'BZ=F'] },
  { code: 'rates', symbols: ['^TNX'] },
  { code: 'crypto', symbols: ['BTC', 'ETH-USD'] },
]
/** Type d'un titre, même absent du journal. */
export const typeOf = (symbol: Ticker) =>
  symbol === 'VUSA' ? 'etf' : symbol === 'BTC' || symbol === 'ETH-USD' ? 'crypto' : 'stock'
/** Titres que l'on peut acheter dans la démo sans en détenir déjà. */
export const MORE = ([['msft', 'MSFT'], ['amzn', 'AMZN'], ['air', 'AIR.PA'], ['sap', 'SAP.DE'], ['eth', 'ETH-USD']] as const)
  .map(([id, symbol]) => ({
    id, symbol, name: SECURITIES[symbol].name, isin: null, type: typeOf(symbol), currency: SECURITIES[symbol].currency! }))
export const WATCHLIST: Ticker[] = ['NVDA', 'AAPL', 'MC.PA', 'ASML.AS', 'TTE.PA', 'MSFT', 'AMZN', 'AIR.PA', 'SAP.DE']

/** Titres sur un secteur, jamais sur une société : un visiteur pourrait les prendre pour des faits. */
export const NEWS: { title: Key; about: Ticker[]; minutes: number }[] = [
  { title: 'demo.news.ecb', about: ['MC.PA', 'ASML.AS'], minutes: 14 },
  { title: 'demo.news.chips', about: ['NVDA', 'ASML.AS'], minutes: 32 },
  { title: 'demo.news.oil', about: ['TTE.PA'], minutes: 58 },
]

export interface Idea {
  id: string
  symbol: Ticker
  side: 'buy' | 'sell'
  account: string
  status: 'waiting' | 'in_progress' | 'filled' | 'expired'
  reason?: Key
  wrongIf?: Key
  lesson?: Key
  entry: number
  stop?: number
  target?: number
  quantity: number
  /** Date de fin d'une idée close. */
  closed?: string
}
export const IDEAS: Idea[] = [
  { id: 'asml', symbol: 'ASML.AS', side: 'buy', account: 'pea', status: 'waiting', reason: 'demo.idea.asml',
    wrongIf: 'demo.idea.asml_wrong', entry: 680, stop: 630, target: 790, quantity: 6 },
  { id: 'tte', symbol: 'TTE.PA', side: 'buy', account: 'pea', status: 'in_progress', reason: 'demo.idea.tte',
    entry: 51.4, stop: 49, target: 60, quantity: 90 },
  { id: 'nvda', symbol: 'NVDA', side: 'buy', account: 'ibkr', status: 'in_progress', reason: 'demo.idea.nvda',
    entry: 88.4, stop: 80, target: 165, quantity: 60 },
  { id: 'nvda-sell', symbol: 'NVDA', side: 'sell', account: 'ibkr', status: 'filled', lesson: 'demo.idea.nvda_lesson',
    entry: 135, quantity: 30, closed: '2026-05-14' },
  { id: 'air', symbol: 'AIR.PA', side: 'buy', account: 'pea', status: 'expired', entry: 150, quantity: 15,
    closed: '2026-11-30' },
]

export interface Order {
  id: string
  idea?: string
  symbol: Ticker
  side: 'buy' | 'sell'
  account: string
  quantity: number
  type: 'limit' | 'market' | 'stop'
  limit: number | null
  status: 'waiting' | 'partly_filled' | 'filled' | 'expired' | 'cancelled'
  placed?: string
  /** Fin d'un ordre exécuté ou expiré. */
  done?: string
  /** `event` : l'opération du journal, quand l'exécution y est déjà. */
  fills: { day: string; quantity: number; price: number; event?: string }[]
}
/** Ce que le visiteur peut changer : mêmes idées et ordres, aux dates affichées. */
export interface Trading {
  ideas: (Omit<Idea, 'reason' | 'wrongIf' | 'lesson' | 'closed'> & { reason?: string; wrongIf?: string; lesson?: string; closed: string | null })[]
  orders: (Omit<Order, 'placed' | 'done' | 'fills'> & { placed: string | null; done: string | null
    fills: { day: string; quantity: number; price: number; fees?: number; event: string | null }[] })[]
}
export const ORDERS: Order[] = [
  { id: 'mc', symbol: 'MC.PA', side: 'sell', account: 'pea', quantity: 4, type: 'limit', limit: 680, status: 'waiting',
    placed: '2026-12-28', fills: [] },
  { id: 'vusa', symbol: 'VUSA', side: 'buy', account: 'isa', quantity: 10, type: 'limit', limit: 82.5, status: 'partly_filled',
    placed: '2026-12-22', fills: [{ day: '2026-12-23', quantity: 4, price: 82.48 }] },
  { id: 'nvda-sell', idea: 'nvda-sell', symbol: 'NVDA', side: 'sell', account: 'ibkr', quantity: 30, type: 'limit', limit: 135, status: 'filled',
    done: '2026-05-14', fills: [{ day: '2026-05-14', quantity: 30, price: 134.79, event: '2026-05-14-ibkr-nvda' }] },
  { id: 'air', idea: 'air', symbol: 'AIR.PA', side: 'buy', account: 'pea', quantity: 15, type: 'limit', limit: 150, status: 'expired',
    done: '2026-11-30', fills: [] },
]

/** Seule la première a été testée, comme dans la maquette. */
export interface Strategy {
  id: string
  /** Nom donné par le visiteur ; sinon, celui de la règle. */
  name?: string
  rule: 'above_average' | 'averages_cross' | 'monthly'
  symbol: Ticker
  /** Moyennes, en séances. `short` ne sert que si deux moyennes se croisent. */
  average: number
  short: number
  fee: number
  years: 1 | 3 | 5
  tested: boolean
}
export const STRATEGIES: Strategy[] = [
  { id: 'average', rule: 'above_average', symbol: 'MC.PA', average: 200, short: 50, fee: 5, years: 5, tested: true },
  { id: 'cross', rule: 'averages_cross', symbol: 'NVDA', average: 200, short: 50, fee: 5, years: 5, tested: false },
  { id: 'monthly', rule: 'monthly', symbol: 'VUSA', average: 200, short: 50, fee: 5, years: 5, tested: false },
]

/** Points à vérifier. Rien n'est affirmé : les règles n'ont pas été relues par un conseiller (#57). */
export const TAX = {
  /** Pays de résidence, et mois du déménagement dans l'année fiscale affichée. */
  residence: [{ country: 'FR', from: '01-01', to: '06-30' }, { country: 'US', from: '07-01', to: '12-31' }],
  usPerson: 'no',
  points: [
    { id: 'foreign_accounts', countries: ['FR', 'US'], accounts: ['ibkr', 'isa', 'kraken', 'pea'], done: false,
      note: 'demo.tax.note' },
    { id: 'foreign_fund', countries: ['US'], accounts: [], symbols: ['VUSA'], done: false },
    { id: 'pea', countries: ['US', 'GB'], accounts: ['pea'], done: false },
    { id: 'isa', countries: ['FR', 'US'], accounts: ['isa'], done: true },
  ] as { id: 'foreign_accounts' | 'foreign_fund' | 'pea' | 'isa'; countries: ('FR' | 'US' | 'GB')[]; done: boolean; accounts: string[]; symbols?: Ticker[]; note?: Key }[],
} as const

/** Titre que le fichier d'exemple nomme par un code inconnu. Ses prix sont ceux d'AIR.PA. */
export const UNKNOWN = { id: 'xs0000000001', symbol: 'XS0000000001', name: 'XS0000000001', isin: null, type: 'stock', currency: 'EUR' }
type FileLine = { day: string; kind: string; about?: string; missing?: 'security' | 'rate' | 'spin_off'
  movements: [asset: string, quantity: string, role?: 'fee' | 'tax'][] }
const unknown = (day: string, paid: string): FileLine =>
  ({ day, kind: 'buy', missing: 'security', movements: [[UNKNOWN.id, '4'], ['cash:EUR', paid], ['cash:EUR', '-1.85', 'fee']] })
/** Fichier d'exemple d'IBKR : ce que le journal a déjà depuis `from`, et ces lignes, qu'il n'a pas. Dates de la maquette. */
export const FILE: { account: string; from: string; lines: FileLine[] } = {
  account: 'ibkr', from: '2026-11-12', lines: [
    { day: '2026-12-01', kind: 'deposit', movements: [['cash:EUR', '5300.00']] },
    { day: '2026-12-01', kind: 'exchange', movements: [['cash:EUR', '-3202.12'], ['cash:USD', '3400.00']] },
    { day: '2026-12-02', kind: 'buy', movements: [['msft', '5'], ['cash:USD', '-2121.00'], ['cash:EUR', '-1.85', 'fee']] },
    unknown('2026-12-03', '-635.60'),
    unknown('2026-12-10', '-655.60'),
    { day: '2026-12-11', kind: 'buy', movements: [['amzn', '6'], ['cash:USD', '-1235.40'], ['cash:EUR', '-1.85', 'fee']] },
    { day: '2026-12-14', kind: 'dividend', about: 'msft', missing: 'rate', movements: [['cash:USD', '4.55'], ['cash:USD', '-0.68', 'tax']] },
    { day: '2026-12-15', kind: 'spin_off', missing: 'spin_off', movements: [] },
    unknown('2026-12-17', '-673.60'),
  ],
}
