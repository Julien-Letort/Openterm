export interface Quote {
  symbol: string
  name: string
  price: number
  change: number
  changePct: number
  volume: number
}

export interface Candle {
  time: string | number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface Profile {
  symbol: string
  name: string
  sector: string
  industry: string
  country: string
  currency: string
  exchange: string
  marketCap: number | null
  pe: number | null
  forwardPe: number | null
  dividendYield: number | null
  beta: number | null
  high52: number | null
  low52: number | null
  employees: number | null
  website: string
  description: string
}

export interface NewsItem {
  title: string
  publisher: string
  link: string
  time: number
}

export interface MarketGroup {
  name: string
  quotes: Quote[]
}

export interface Sourced<T> {
  source: string
  data: T
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.detail ?? `${res.status} ${res.statusText}`)
  }
  return res.json()
}

const q = encodeURIComponent

export const api = {
  quotes: (symbols: string[]) => get<Sourced<Quote[]>>(`/api/quotes?symbols=${q(symbols.join(','))}`),
  markets: () => get<{ source: string; groups: MarketGroup[] }>('/api/markets'),
  history: (symbol: string, period: string, interval: string) =>
    get<{ source: string; candles: Candle[] }>(
      `/api/history?symbol=${q(symbol)}&period=${q(period)}&interval=${q(interval)}`,
    ),
  profile: (symbol: string) => get<Sourced<Profile>>(`/api/profile?symbol=${q(symbol)}`),
  news: (symbol?: string) => get<Sourced<NewsItem[]>>(`/api/news${symbol ? `?symbol=${q(symbol)}` : ''}`),
}
