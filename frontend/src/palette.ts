/**
 * Couleurs des séries (graphiques à plusieurs courbes).
 * Ordre fixe, jamais recyclé : la couleur suit le titre, pas son rang.
 * Validé sur fond noir (écart suffisant pour les daltoniens entre couleurs voisines).
 */
export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'] as const

/** Hausse / baisse (convention des terminaux de marché). */
export const UP = '#2fd27a'
export const DOWN = '#ff4d4d'
const NEUTRAL = [0x38, 0x38, 0x38]
const UP_RGB = [0x1e, 0x9e, 0x5a]
const DOWN_RGB = [0xd0, 0x3a, 0x3a]

/**
 * Couleur divergente pour une variation en % : gris neutre à 0,
 * vert ou rouge de plus en plus soutenu jusqu'à `scale` (saturé au-delà).
 */
export function diverging(v: number | null | undefined, scale: number): string {
  if (v == null || Number.isNaN(v)) return '#1a1a1a'
  const t = Math.min(Math.abs(v) / scale, 1)
  const to = v >= 0 ? UP_RGB : DOWN_RGB
  const c = NEUTRAL.map((n, i) => Math.round(n + (to[i] - n) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}
