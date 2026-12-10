const nf = (min: number, max: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max })

const n2 = nf(2, 2)
const n4 = nf(4, 4)

/** Prix : 4 décimales pour les devises (< 10), 2 sinon. */
export function price(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return '—'
  return Math.abs(v) < 10 ? n4.format(v) : n2.format(v)
}

export function signed(v: number, digits = 2): string {
  const s = nf(digits, digits).format(Math.abs(v))
  // Pas de signe pour une valeur qui s'arrondit à zéro (évite « -0.00 »).
  if (Number(s.replace(/,/g, '')) === 0) return s
  return (v > 0 ? '+' : '-') + s
}

export function pct(v: number): string {
  return signed(v) + '%'
}

/** 1 234 567 890 → 1.23B */
export function compact(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return '—'
  const abs = Math.abs(v)
  for (const [div, suffix] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    if (abs >= div) return n2.format(v / div) + suffix
  }
  return n2.format(v)
}

export function num(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return '—'
  return nf(digits, digits).format(v)
}

export function tone(v: number): 'up' | 'down' | 'flat' {
  return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'
}

export function timeAgo(unix: number): string {
  if (!unix) return ''
  const s = Math.max(0, Date.now() / 1000 - unix)
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}min`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}j`
}
