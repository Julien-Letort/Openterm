import { ApiError, httpError } from './errors'
import type { DateFormat } from './dates'
import type { Lang } from './i18n'

/** Le serveur renvoie des codes (source, groupes, erreurs…) : leurs textes sont dans locales/. */
export const MOCK = 'MOCK'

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

export interface History {
  source: string
  symbol: string
  /** Bougies de la période, précédées de celles qui servent à calculer les indicateurs. */
  candles: Candle[]
  /** Première bougie de la période. */
  start: Candle['time'] | null
  /** Première bougie de chaque séance, pour les bougies de moins d'un jour. */
  sessions: Candle['time'][]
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
  /** Titre simulé : numéro du modèle « news.mock.N » et son sujet. */
  mock?: number
  topic?: string | null
}

export interface MarketGroup {
  name: string
  quotes: Quote[]
}

export interface Sourced<T> {
  source: string
  data: T
}

/** Adresse qui répond aux demandes sur les données personnelles, comme dans la politique de confidentialité. */
export const CONTACT = 'privacy@tradingdata.fr'

const unreachable = () => new ApiError({ code: import.meta.env.DEV ? 'unreachable_dev' : 'unreachable' })

async function request(path: string, init?: RequestInit): Promise<Response> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    throw unreachable()
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    // Sans réponse JSON, l'erreur vient du relais (Vite ou l'hébergeur) : le serveur Python ne répond pas.
    if (!body && [500, 502, 503, 504].includes(res.status)) throw unreachable()
    const error = httpError(res.status, body)
    if (error.detail.code === 'signed_out') location.reload() // session terminée : le serveur montre la page d'accueil
    throw error
  }
  return res
}

const get = async <T>(path: string): Promise<T> => (await request(path)).json()

const q = encodeURIComponent

/** Photo à montrer : celle choisie ici, sinon celle de Google. */
export interface Picture {
  picture: string | null
  /** Elle a été choisie ici. null : elle ne peut pas être changée pour l'instant. */
  own_picture?: boolean | null
}

/** Personne connectée. Le nom manque quand Auth0 n'en donne pas. */
export interface Account extends Picture {
  email: string
  name: string | null
  /** Choix gardés avec le compte ; null quand la base de données ne répond pas. */
  preferences: Preferences | null
  /** Le serveur sait supprimer le compte ; sinon, il faut écrire. */
  deletable?: boolean
  /** La personne vient de s'identifier à nouveau, comme les opérations sensibles le demandent. */
  confirmed?: boolean
  /** Compte avec un mot de passe ; faux pour un compte Google. */
  password?: boolean
  /** Le nom peut être changé ici. */
  editable?: boolean
  /** L'adresse aussi, avec un code envoyé à la nouvelle. */
  email_editable?: boolean
  /** Nouvelle adresse qui attend son code. */
  email_pending?: string | null
}

/** null : rien d'enregistré. Une liste vide est un choix. */
export interface Preferences {
  lang: Lang | null
  /** Absent des réponses d'un serveur plus ancien. */
  dates?: DateFormat | null
  watchlist: string[] | null
  layouts: SavedLayout[] | null
}

export interface SavedLayout {
  name: string
  items: { i: string; x: number; y: number; w: number; h: number }[]
}

const send = (path: string, method: string, body: object) =>
  request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const api = {
  me: () => get<{ user: Account | null }>('/api/me'),
  deleteAccount: () => request('/api/me', { method: 'DELETE' }),
  changeName: (name: string) => send('/api/me/name', 'PUT', { name }),
  /** Envoie un code à cette adresse ; confirmEmail() fait ensuite le changement. */
  changeEmail: (email: string, lang: Lang) => send('/api/me/email', 'PUT', { email, lang }),
  confirmEmail: (code: string, lang: Lang) => send('/api/me/email', 'POST', { code, lang }),
  changePicture: async (image: Blob): Promise<Picture> =>
    (await request('/api/me/picture', { method: 'PUT', headers: { 'Content-Type': image.type }, body: image })).json(),
  removePicture: async (): Promise<Picture> => (await request('/api/me/picture', { method: 'DELETE' })).json(),
  sendPasswordLink: () => request('/api/me/password', { method: 'POST' }),
  savePreferences: (changes: Partial<Preferences>) => send('/api/me/preferences', 'PATCH', changes),
  quotes: (symbols: string[]) => get<Sourced<Quote[]>>(`/api/quotes?symbols=${q(symbols.join(','))}`),
  markets: () => get<{ source: string; groups: MarketGroup[] }>('/api/markets'),
  history: (symbol: string, period: string, interval: string, warmup: number) =>
    get<History>(
      `/api/history?symbol=${q(symbol)}&period=${q(period)}&interval=${q(interval)}&warmup=${warmup}`,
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
  term?: { days: number; symbol: string; now: number; m1: number | null }[]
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
  source: string
  curves: { id: 'now' | 'm1' | 'y1'; date: string; points: CurvePoint[] }[]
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
  unit: string
  source: string
  series: string
  last: MacroPoint
  prev: MacroPoint | null
  yearAgo: MacroPoint | null
  points: MacroPoint[]
}

export const macroApi = {
  region: (region: string) =>
    get<{ source: string; region: string; indicators: MacroIndicator[]; missing?: { id: string }[] }>(
      `/api/macro?region=${q(region)}`,
    ),
  policy: () => get<{ source: string; series: { series: string; points: MacroPoint[] }[] }>('/api/policy'),
}

// --------------------------------------------------------------------------- options, volatilité, volumes

export interface OptionSide {
  bid: number | null
  ask: number | null
  last: number | null
  change: number | null
  volume: number
  oi: number
  iv: number | null
  itm: boolean
  contract: string | null
}

export interface OptionRow {
  strike: number
  call: OptionSide | null
  put: OptionSide | null
}

export interface OptionChain {
  source: string
  symbol: string
  name: string
  spot: number | null
  expiry?: string
  expirations: { date: string; days: number }[]
  rows: OptionRow[]
  noOptions?: boolean
  summary: {
    callVolume: number
    putVolume: number
    pcVolume: number | null
    callOI: number
    putOI: number
    pcOI: number | null
    atmIV: number | null
    atmStrike: number | null
    expectedMove: number | null
    expectedMovePct: number | null
    maxPain: number | null
    days: number
  } | null
}

export interface IVolData {
  source: string
  symbol: string
  name: string
  spot: number | null
  hv: Record<'hv10' | 'hv20' | 'hv30' | 'hv60' | 'hv90' | 'hv252', number | null>
  iv30: number | null
  ivHvRatio: number | null
  hvSeries: { hv20: MacroPoint[]; hv60: MacroPoint[] }
  term: { expiry: string; days: number; iv: number }[]
  smile: { expiry: string; days: number; points: { strike: number; iv: number; type: 'call' | 'put' }[] } | null
  hasOptions: boolean
}

export interface MoverRow {
  symbol: string
  name: string
  price: number | null
  changePct: number | null
  volume: number | null
  avgVolume: number | null
  relVolume: number | null
  marketCap: number | null
}

export const optionsApi = {
  chain: (symbol: string, expiry?: string) =>
    get<OptionChain>(`/api/options?symbol=${q(symbol)}${expiry ? `&expiry=${q(expiry)}` : ''}`),
  ivol: (symbol: string) => get<IVolData>(`/api/ivol?symbol=${q(symbol)}`),
  movers: (kind: string) => get<{ source: string; kind: string; rows: MoverRow[] }>(`/api/movers?kind=${q(kind)}`),
}
