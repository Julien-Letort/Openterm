/**
 * Réglages du graphique : type, échelle et indicateurs. Ils valent pour tous les titres et sont
 * enregistrés dans le navigateur.
 */
import { SERIES } from '../palette'

export const CHART_TYPES = ['candles', 'bars', 'line', 'area', 'heikin'] as const
export type ChartType = (typeof CHART_TYPES)[number]
export const SCALES = ['linear', 'log', 'percent'] as const
export type Scale = (typeof SCALES)[number]

/** Un réglage numérique : valeur par défaut, limites, et sa clé dans locales/ (« study.param.CLÉ »). */
interface Param {
  key: 'length' | 'width' | 'fast' | 'slow' | 'signal' | 'smooth_k' | 'smooth_d'
  value: number
  min: number
  max: number
  step?: number
}
const length = (value: number, key: Param['key'] = 'length', max = 400): Param => ({ key, value, min: 1, max })

/** Indicateurs disponibles. `pane` : dans son propre cadre, sous le cours. */
export const STUDIES = {
  sma: { pane: false, params: [length(20)] },
  ema: { pane: false, params: [length(20)] },
  bollinger: { pane: false, params: [length(20), { key: 'width', value: 2, min: 0.5, max: 5, step: 0.5 }] },
  vwap: { pane: false, params: [] },
  rsi: { pane: true, params: [length(14)] },
  macd: { pane: true, params: [length(12, 'fast'), length(26, 'slow'), length(9, 'signal')] },
  stochastic: { pane: true, params: [length(14), length(3, 'smooth_k', 50), length(3, 'smooth_d', 50)] },
  atr: { pane: true, params: [length(14)] },
} satisfies Record<string, { pane: boolean; params: Param[] }>
export type StudyKind = keyof typeof STUDIES
export const STUDY_KINDS = Object.keys(STUDIES) as StudyKind[]
export const paramsOf = (kind: StudyKind): Param[] => STUDIES[kind].params

export interface Study {
  id: number
  kind: StudyKind
  params: number[]
  color: string
  hidden?: boolean
}

export interface ChartSettings {
  type: ChartType
  scale: Scale
  studies: Study[]
}

export const MAX_STUDIES = 12
const FIRST_COLOR = '#4aa8ff'
const COLORS = [FIRST_COLOR, SERIES[1], SERIES[2], SERIES[4], SERIES[3], '#b48cff']

export const DEFAULT_SETTINGS: ChartSettings = {
  type: 'candles',
  scale: 'linear',
  studies: [{ id: 1, kind: 'sma', params: [20], color: FIRST_COLOR }],
}

/** Ramène un réglage dans ses limites ; valeur par défaut s'il n'est pas un nombre. */
export function clampParam(kind: StudyKind, i: number, value: unknown): number {
  const p = paramsOf(kind)[i]
  if (typeof value !== 'number' || !Number.isFinite(value)) return p.value
  const rounded = p.step ? Math.round(value / p.step) * p.step : Math.round(value)
  return Math.min(p.max, Math.max(p.min, rounded))
}

/** Ajoute un indicateur ; un réglage absent prend sa valeur par défaut. Sans effet s'il y est déjà. */
export function addStudy(studies: Study[], kind: StudyKind, params: number[] = []): Study[] {
  const full = paramsOf(kind).map((_, i) => clampParam(kind, i, params[i]))
  const same = studies.find((s) => s.kind === kind && s.params.join() === full.join())
  if (same) return studies.map((s) => (s === same ? { ...s, hidden: false } : s))
  if (studies.length >= MAX_STUDIES) return studies
  const used = new Set(studies.map((s) => s.color))
  const color = COLORS.find((c) => !used.has(c)) ?? COLORS[studies.length % COLORS.length]
  return [...studies, { id: Math.max(0, ...studies.map((s) => s.id)) + 1, kind, params: full, color }]
}

/**
 * Bougies à charger avant la période affichée. Par paliers, pour ne pas tout recharger à chaque
 * réglage. Les moyennes exponentielles ont besoin de plus que leur longueur pour oublier leur amorce.
 */
export function warmupFor(studies: Study[]): number {
  const needed = Math.max(0, ...studies.map(({ kind, params: [a = 0, b = 0, c = 0] }) => {
    switch (kind) {
      case 'sma': case 'bollinger': return a
      case 'stochastic': return a + b + c
      case 'ema': return 4 * a
      case 'rsi': case 'atr': return 8 * a
      case 'macd': return 4 * Math.max(a, b) + 4 * c
      default: return 0
    }
  }))
  return [250, 500, 1000].find((n) => n >= needed) ?? 1000
}

// --------------------------------------------------------------------------- enregistrement

const KEY = 'openterm.chart'

/** Garde ce qui est utilisable dans des réglages enregistrés, peut-être par une autre version. */
export function readSettings(raw: unknown): ChartSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS
  const r = raw as Partial<Record<keyof ChartSettings, unknown>>
  const studies = !Array.isArray(r.studies)
    ? DEFAULT_SETTINGS.studies
    : r.studies
        .filter((s) => s && Object.hasOwn(STUDIES, s.kind) && Array.isArray(s.params))
        .slice(0, MAX_STUDIES)
        .map((s, i): Study => ({
          id: i + 1,
          kind: s.kind,
          params: paramsOf(s.kind).map((_, j) => clampParam(s.kind, j, s.params[j])),
          color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : COLORS[i % COLORS.length],
          hidden: s.hidden === true,
        }))
  return {
    type: CHART_TYPES.find((t) => t === r.type) ?? 'candles',
    scale: SCALES.find((s) => s === r.scale) ?? 'linear',
    studies,
  }
}

export function loadSettings(): ChartSettings {
  try {
    return readSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return DEFAULT_SETTINGS // stockage indisponible ou corrompu
  }
}

export function saveSettings(settings: ChartSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    /* navigation privée : les réglages ne seront pas conservés */
  }
}
