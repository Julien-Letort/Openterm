export interface Quote {
  symbol: string
  name: string
  /** null pour un indice, une paire de devises ou un taux. */
  currency: string | null
  price: number
  changePct: number
}
export interface Watched extends Quote {
  held: boolean
}
export interface News {
  title: string
  about: string[]
  minutes: number
  held: boolean
}
export interface Markets {
  groups: { code: 'indices' | 'currencies' | 'commodities' | 'rates' | 'crypto'; rows: Quote[] }[]
  watchlist: Watched[]
  news: News[]
}
export interface History extends Quote {
  days: string[]
  closes: number[]
}
/** Ce que l'on peut faire d'une liste de suivi : une liste de symboles, dans l'ordre affiché. */
export interface Watching {
  symbols: string[]
  /** Titres que l'on peut suivre. */
  known: { symbol: string; name: string }[]
  onChange: (symbols: string[]) => void
}
