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

const UNREACHABLE =
  'serveur de données injoignable (port 8000). Lancez OpenTerm avec « python start.py » et vérifiez la fenêtre du serveur.'

async function get<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(path)
  } catch {
    throw new Error(UNREACHABLE)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    // Sans réponse JSON, l'erreur vient du relais de Vite : le serveur Python ne répond pas.
    if (!body) throw new Error([500, 502, 503, 504].includes(res.status) ? UNREACHABLE : `${res.status} ${res.statusText}`)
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

// --------------------------------------------------------------------------- écrans

/** Performances en % ; null quand l'historique est trop court. */
export interface ScreenRow {
  symbol: string
  name: string
  price: number | null
  d1?: number | null
  w1?: number | null
  m1?: number | null
  ytd?: number | null
  y1?: number | null
  spark?: number[]
  date?: string
}

export interface ScreenData {
  source: string
  name: string
  title: string
  groups: { name: string; rows: ScreenRow[] }[]
  heatmap?: { name: string; rows: ScreenRow[] }
  matrix?: { currencies: string[]; rate: (number | null)[][]; change: (number | null)[][] }
}

export interface CurvePoint {
  tenor: string
  years: number
  value: number | null
}

export interface CurveData {
  region: string
  label: string
  source: string
  curves: { label: string; date: string; points: CurvePoint[] }[]
  spreads: { name: string; now: number | null; m1: number | null; y1: number | null }[]
}

export interface CompareSeries {
  symbol: string
  name: string
  points: { time: string | number; value: number }[]
}

export const screensApi = {
  screen: (name: string) => get<ScreenData>(`/api/screen/${q(name)}`),
  curve: (region: string) => get<CurveData>(`/api/curve?region=${q(region)}`),
  compare: (symbols: string[], period: string, interval: string) =>
    get<{ source: string; series: CompareSeries[] }>(
      `/api/compare?symbols=${q(symbols.join(','))}&period=${q(period)}&interval=${q(interval)}`,
    ),
}

// --------------------------------------------------------------------------- macro

export interface MacroPoint {
  date: string
  value: number
}

export interface MacroIndicator {
  id: string
  name: string
  unit: string
  note: string
  source: string
  series: string
  last: MacroPoint
  prev: MacroPoint | null
  yearAgo: MacroPoint | null
  points: MacroPoint[]
}

export const macroApi = {
  region: (region: string) =>
    get<{ source: string; region: string; label: string; indicators: MacroIndicator[] }>(
      `/api/macro?region=${q(region)}`,
    ),
  policy: () => get<{ source: string; series: { name: string; series: string; points: MacroPoint[] }[] }>('/api/policy'),
}
