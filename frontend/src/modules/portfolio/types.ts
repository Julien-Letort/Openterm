/** Ce que les trois vues du portefeuille reçoivent. Montants en euros ; un cours est dans sa monnaie. */
export interface Position {
  account: string
  asset: string
  symbol: string
  name: string
  type: string
  currency: string
  quantity: number
  /** Prix moyen pondéré, dans la monnaie du cours et sans les frais. */
  averageCost: number
  /** null, comme tout ce qui en dépend, pour un titre sans cours. */
  price: number | null
  dayPct: number | null
  value: number | null
  weight: number | null
  unrealised: number | null
  priceEffect: number | null
  currencyEffect: number | null
  /** Prix saisi par la personne, et non reçu. */
  entered?: Entered
}
/** `source` : d'où il vient, comme elle l'a écrit. */
export interface Entered {
  price: number
  day: string
  source?: string
}
export interface Slice {
  code: string
  value: number
  weight: number
}
export type Split = 'type' | 'currency' | 'country' | 'account'
export interface Portfolio {
  positions: Position[]
  results: { asset: string; realised: number; dividends: number }[]
  breakdown: Record<Split, Slice[]>
  value: number
  dayChange: number
  dayPct: number
  leftOut: string[]
  unrealised: number
  priceEffect: number
  currencyEffect: number
  realised: number
  dividends: number
  interest: number
  fees: number
  gain: number
}
export interface Performance {
  days: string[]
  /** Dans la monnaie d'affichage, au taux de chaque jour. */
  value: number[]
  paidIn: number[]
  /** Base 100, calculée en euros, comme les pourcentages. */
  portfolio: number[]
  index: number[]
  timeWeighted: number
  moneyWeighted: number
  indexPct: number
}
export interface Risk {
  days: number
  volatility: number
  worstFall: number
  worstDay: string
  beta: number
  largest: Slice[]
  currency: Slice[]
  country: Slice[]
  falls: { day: string; pct: number }[]
  correlation: { symbols: string[]; values: number[][] }
  shocks: { code: 'shares' | 'crypto' | 'dollar'; pct: number; change: number; changePct: number }[]
}

/** Opération sur un titre. Montant dans sa monnaie, puis en euros au taux de sa date. */
export interface Transaction {
  id: string
  day: string
  kind: string
  account: string
  quantity: number | null
  price: number | null
  currency: string
  /** null pour une division. */
  amount: number | null
  rate: number
  amountEur: number | null
  /** Taux saisi à la main : aucun n'a été trouvé à cette date. */
  rateMissing: boolean
}
export interface Idea {
  id: string
  status: string
  reason: string
  price: number
  entry: number
  stop?: number
  target?: number
}

/** Monnaie des totaux, et sa valeur en euros aujourd'hui. */
export interface Unit {
  currency: string
  rate: number
}
export interface Account {
  id: string
  name: string
}
