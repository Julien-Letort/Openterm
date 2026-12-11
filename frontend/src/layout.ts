/**
 * Dispositions des panneaux : une grille de 24 colonnes × 24 lignes qui remplit l'écran.
 * Chaque panneau a une position (x, y) et une taille (w, h) en cases ; un panneau absent
 * de la liste est masqué. Tout est enregistré dans le navigateur.
 */

export const COLS = 24
export const ROWS = 24

export type PanelId = 'MKT' | 'MAIN' | 'DES' | 'W' | 'N'

export const PANELS: { id: PanelId; label: string }[] = [
  { id: 'MAIN', label: 'Graphique / écrans' },
  { id: 'MKT', label: 'Marchés mondiaux' },
  { id: 'W', label: 'Liste de suivi' },
  { id: 'DES', label: 'Description' },
  { id: 'N', label: 'Actualités' },
]

export interface Item {
  i: PanelId
  x: number
  y: number
  w: number
  h: number
}

const MIN: Record<PanelId, { minW: number; minH: number }> = {
  MAIN: { minW: 8, minH: 8 },
  MKT: { minW: 4, minH: 4 },
  W: { minW: 4, minH: 4 },
  DES: { minW: 5, minH: 4 },
  N: { minW: 4, minH: 4 },
}

export const PRESETS: Record<string, Item[]> = {
  STANDARD: [
    { i: 'MKT', x: 0, y: 0, w: 6, h: 24 },
    { i: 'MAIN', x: 6, y: 0, w: 12, h: 15 },
    { i: 'DES', x: 6, y: 15, w: 12, h: 9 },
    { i: 'W', x: 18, y: 0, w: 6, h: 14 },
    { i: 'N', x: 18, y: 14, w: 6, h: 10 },
  ],
  GRAPHIQUE: [
    { i: 'MAIN', x: 0, y: 0, w: 18, h: 17 },
    { i: 'W', x: 18, y: 0, w: 6, h: 12 },
    { i: 'MKT', x: 18, y: 12, w: 6, h: 12 },
    { i: 'DES', x: 0, y: 17, w: 9, h: 7 },
    { i: 'N', x: 9, y: 17, w: 9, h: 7 },
  ],
  ÉCRANS: [
    { i: 'MAIN', x: 0, y: 0, w: 18, h: 24 },
    { i: 'MKT', x: 18, y: 0, w: 6, h: 14 },
    { i: 'N', x: 18, y: 14, w: 6, h: 10 },
  ],
  LECTURE: [
    { i: 'MKT', x: 0, y: 0, w: 6, h: 24 },
    { i: 'MAIN', x: 6, y: 0, w: 10, h: 12 },
    { i: 'DES', x: 6, y: 12, w: 10, h: 12 },
    { i: 'N', x: 16, y: 0, w: 8, h: 24 },
  ],
}

export interface LayoutState {
  name: string // disposition chargée en dernier
  items: Item[] // disposition affichée (éventuellement modifiée)
  saved: Record<string, Item[]> // dispositions enregistrées par l'utilisateur
  locked: boolean
}

const KEY = 'openterm.layout'

export function withLimits(items: Item[]) {
  return items.map((it) => ({ ...it, ...MIN[it.i] }))
}

function valid(items: unknown): items is Item[] {
  return (
    Array.isArray(items) &&
    items.length > 0 &&
    items.every((it) => it && PANELS.some((p) => p.id === it.i) && [it.x, it.y, it.w, it.h].every(Number.isFinite))
  )
}

export function loadLayout(): LayoutState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (raw && valid(raw.items)) {
      const saved: Record<string, Item[]> = {}
      for (const [k, v] of Object.entries(raw.saved ?? {})) if (valid(v)) saved[k] = v
      return { name: String(raw.name ?? 'STANDARD'), items: raw.items, saved, locked: !!raw.locked }
    }
  } catch {
    /* stockage indisponible ou corrompu : disposition standard */
  }
  return { name: 'STANDARD', items: PRESETS.STANDARD, saved: {}, locked: false }
}

export function saveLayout(state: LayoutState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* navigation privée : la disposition ne sera pas conservée */
  }
}

/** Disposition de référence d'un nom : enregistrée par l'utilisateur, sinon modèle prédéfini. */
export function findLayout(state: LayoutState, name: string): Item[] | undefined {
  return state.saved[name] ?? PRESETS[name]
}

const strip = (items: Item[]) =>
  JSON.stringify([...items].sort((a, b) => a.i.localeCompare(b.i)).map(({ i, x, y, w, h }) => [i, x, y, w, h]))

export function isModified(state: LayoutState): boolean {
  const ref = findLayout(state, state.name)
  return !ref || strip(ref) !== strip(state.items)
}

/** Réaffiche un panneau masqué, à sa place dans la disposition standard si elle est libre. */
export function showPanel(items: Item[], id: PanelId): Item[] {
  const std = PRESETS.STANDARD.find((it) => it.i === id)!
  const overlaps = items.some((o) => o.x < std.x + std.w && std.x < o.x + o.w && o.y < std.y + std.h && std.y < o.y + o.h)
  const bottom = Math.max(0, ...items.map((o) => o.y + o.h))
  return [...items, overlaps ? { ...std, x: 0, y: bottom, w: Math.min(std.w * 2, COLS), h: Math.min(std.h, 8) } : std]
}

export function hidePanel(items: Item[], id: PanelId): Item[] {
  return items.filter((it) => it.i !== id)
}
