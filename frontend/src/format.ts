import { numericDate } from './dates'
import { getLang, locale, t } from './i18n'

// Créer un Intl.NumberFormat est lent : on garde ceux qui ont servi.
const formats = new Map<string, Intl.NumberFormat>()

function nf(digits: number, percent = false): Intl.NumberFormat {
  const key = `${locale()}:${digits}:${percent}`
  let f = formats.get(key)
  if (!f) {
    f = new Intl.NumberFormat(locale(), {
      style: percent ? 'percent' : 'decimal', minimumFractionDigits: digits, maximumFractionDigits: digits,
      useGrouping: 'always', // sinon l'espagnol écrit 6055,94 à côté de 19.907,45
    })
    formats.set(key, f)
  }
  return f
}

const missing = (v: number | null | undefined): v is null | undefined => v == null || Number.isNaN(v)

/** Nombre avec un nombre fixe de décimales. */
export function num(v: number | null | undefined, digits = 2): string {
  return missing(v) ? '—' : nf(digits).format(v)
}

/** Prix : 4 décimales pour les devises (< 10), 2 sinon. */
export function price(v: number | null | undefined): string {
  return missing(v) ? '—' : num(v, Math.abs(v) < 10 ? 4 : 2)
}

/** Ajoute le signe, sauf pour une valeur qui s'arrondit à zéro (évite « -0.00 »). */
function withSign(v: number, text: string): string {
  return /[1-9]/.test(text) ? (v > 0 ? '+' : '-') + text : text
}

export function signed(v: number, digits = 2): string {
  return withSign(v, num(Math.abs(v), digits))
}

/** Valeur déjà en % : 12,3 → « 12,3 % » en français, « 12.3% » en anglais. */
export function percent(v: number | null | undefined, digits = 2): string {
  return missing(v) ? '—' : nf(digits, true).format(v / 100)
}

/** Variation en %, avec son signe. */
export function pct(v: number, digits = 2): string {
  return withSign(v, percent(Math.abs(v), digits))
}

// Billions, milliards, millions, milliers. En espagnol, « B » se lirait comme le milliard anglais.
const SUFFIXES = {
  fr: ['\u00a0Bn', '\u00a0Md', '\u00a0M', '\u00a0k'],
  en: ['T', 'B', 'M', 'K'],
  es: ['\u00a0bill.', '\u00a0mil\u00a0M', '\u00a0M', '\u00a0k'],
}

// Même arrondi que num(), mais relisible comme un nombre quelle que soit la langue.
const rounding = new Intl.NumberFormat('en', { maximumFractionDigits: 2, useGrouping: false })

/** 1 234 567 890 → « 1.23B » en anglais, « 1,23 Md » en français, « 1,23 mil M » en espagnol. */
export function compact(v: number | null | undefined): string {
  if (missing(v)) return '—'
  // On choisit l'unité après l'arrondi : 999 999 999 donne « 1.00B », pas « 1,000.00M ».
  const i = [1e9, 1e6, 1e3, 1].findIndex((below) => Number(rounding.format(Math.abs(v) / below)) >= 1000)
  if (i < 0) return num(v)
  return num(v / 10 ** (12 - 3 * i)) + SUFFIXES[getLang()][i]
}

export function tone(v: number): 'up' | 'down' | 'flat' {
  return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'
}

export function timeAgo(unix: number): string {
  if (!unix) return ''
  const s = Math.max(0, Date.now() / 1000 - unix)
  if (s < 3600) return t('common.ago_minutes', { n: Math.max(1, Math.round(s / 60)) })
  if (s < 86400) return t('common.ago_hours', { n: Math.round(s / 3600) })
  return t('common.ago_days', { n: Math.round(s / 86400) })
}

/** Date AAAA-MM-JJ → « 24 déc. 2026 » ou « Dec 24, 2026 », ou le format choisi dans le profil. */
export function day(iso: string, year: 'numeric' | '2-digit' = 'numeric'): string {
  const d = new Date(iso + 'T00:00:00')
  return numericDate(d, year === '2-digit') ?? d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year })
}

export function dateTime(unix: number): string {
  const d = new Date(unix * 1000)
  const date = numericDate(d)
  if (date) return `${date} ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
  return d.toLocaleString(locale(), {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
}

export function clock(d: Date, timeZone: string): string {
  return d.toLocaleTimeString(locale(), { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}
