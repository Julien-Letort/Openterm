import { useSyncExternalStore } from 'react'

/** Format des dates complètes. « auto » suit la langue, avec le mois en lettres. */
export const DATE_FORMATS = {
  auto: '',
  dmy: 'dd/MM/yyyy',
  mdy: 'MM/dd/yyyy',
  ymd: 'yyyy-MM-dd',
} as const
export type DateFormat = keyof typeof DATE_FORMATS

const STORAGE = 'openterm.dates'
export const isDateFormat = (v: unknown): v is DateFormat => typeof v === 'string' && Object.hasOwn(DATE_FORMATS, v)

/** Format choisi sur cet appareil ; null sans choix. */
export function savedDateFormat(): DateFormat | null {
  try {
    const saved = localStorage.getItem(STORAGE)
    return isDateFormat(saved) ? saved : null
  } catch {
    return null // stockage indisponible
  }
}

let current: DateFormat = savedDateFormat() ?? 'auto'
const listeners = new Set<() => void>()

export function setDateFormat(format: DateFormat) {
  current = format
  try {
    localStorage.setItem(STORAGE, format)
  } catch {
    /* navigation privée : le choix ne sera pas conservé */
  }
  listeners.forEach((notify) => notify())
}

export const getDateFormat = () => current

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

/** Format affiché ; le composant est redessiné quand il change. */
export const useDateFormat = () => useSyncExternalStore(subscribe, getDateFormat)

/** Date en chiffres dans le format choisi ; null si l'on suit la langue. */
export function numericDate(d: Date, shortYear = false): string | null {
  if (current === 'auto') return null
  const two = (n: number) => String(n).padStart(2, '0')
  const year = String(d.getFullYear())
  return DATE_FORMATS[current]
    .replace('yyyy', shortYear && current !== 'ymd' ? year.slice(-2) : year) // « 26-12-24 » serait ambigu
    .replace('MM', two(d.getMonth() + 1))
    .replace('dd', two(d.getDate()))
}

/** Pour les graphiques ; sans choix, le format d'origine de la bibliothèque. */
export const chartDateFormat = () => DATE_FORMATS[current] || "dd MMM 'yy"
