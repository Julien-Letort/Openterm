import { num } from '../../format'
import { locale } from '../../i18n'
import type { Unit } from './types'

/** Montant en euros, dans la monnaie choisie. */
export const amount = (value: number | null, unit: Unit) => num(value === null ? null : value / unit.rate)
/** Autant de décimales qu'il en faut. */
export const quantity = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 8 })
/** Pour l'échelle d'un graphique : « 63.8K », « 63,8 k ». */
export const short = (value: number) => value.toLocaleString(locale(), { notation: 'compact', maximumFractionDigits: 1 })
