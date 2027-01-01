import { num } from '../../format'
import { getLang, locale } from '../../i18n'
import type { Unit } from './types'

/** Montant en euros, dans la monnaie choisie. */
export const amount = (value: number | null, unit: Unit) => num(value === null ? null : value / unit.rate)
/** Autant de décimales qu'il en faut. */
export const quantity = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 8 })
/** Pour l'échelle d'un graphique : « 63.8K », « 63,8 k ». */
export const short = (value: number) => value.toLocaleString(locale(), { notation: 'compact', maximumFractionDigits: 1 })

/** Nombre tapé dans un champ : « 1 234,5 », « 1,234.5 ». null si le champ est vide, NaN s'il est illisible. */
export function typed(text: string): number | null {
  const plain = text.replace(/[\s’']/g, '')
  if (!plain) return null
  // Le dernier signe est la décimale, sauf un séparateur de milliers de la langue : « 1,234 » en anglais, « 1.234 » en espagnol.
  const thousands = { en: /^\d{1,3}(,\d{3})+$/, es: /^[1-9]\d{0,2}(\.\d{3})+$/, fr: /^(?!)/ }[getLang()]
  const last = thousands.test(plain) ? -1 : Math.max(plain.lastIndexOf(','), plain.lastIndexOf('.'))
  const digits = (part: string) => part.replace(/[.,]/g, '')
  const number = last < 0 ? digits(plain) : `${digits(plain.slice(0, last))}.${digits(plain.slice(last + 1))}`
  return /^(\d+\.?\d*|\.\d+)$/.test(number) ? Number(number) : NaN
}
/** L'inverse : valeur proposée dans un champ. */
export const proposed = (value: number) =>
  value.toLocaleString(locale(), { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 4 })
