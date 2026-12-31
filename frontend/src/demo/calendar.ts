/**
 * Calendrier de la démo.
 *
 * Les données d'exemple portent les dates de la maquette, où l'on est le 31 décembre 2026. À l'affichage, chaque date
 * devient « tant de séances avant la dernière » : un an plus tard, l'achat de la semaine dernière est toujours récent.
 */

/** Jour de la maquette, dans les dates de ledger.json et de data.ts. */
export const DESIGN_DAY = '2026-12-31'
/** Heure de Paris à laquelle les cours de la démo s'arrêtent. */
export const TIME = '16:32'
/** Séances simulées : cinq ans, et de quoi calculer une moyenne de 200 jours dès le premier. */
export const SESSIONS = 1560

const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Du lundi au vendredi, sauf le 1er janvier et Noël. */
export function isSession(day: string): boolean {
  const weekday = new Date(day).getUTCDay()
  return weekday !== 0 && weekday !== 6 && !/-(01-01|12-25)$/.test(day)
}

/** Dernière séance dont l'heure TIME est passée à Paris : la démo ne montre jamais une heure à venir. */
export function lastSession(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  const today = `${part('year')}-${part('month')}-${part('day')}`
  let ms = Date.parse(today) - (`${part('hour')}:${part('minute')}` < TIME ? DAY : 0)
  while (!isSession(iso(ms))) ms -= DAY
  return iso(ms)
}

/** Séances jusqu'à `last`, de la plus ancienne à la plus récente. */
export function sessions(last: string): string[] {
  const days: string[] = []
  for (let ms = Date.parse(last); days.length < SESSIONS; ms -= DAY) if (isSession(iso(ms))) days.push(iso(ms))
  return days.reverse()
}

const DESIGN = new Map(sessions(DESIGN_DAY).map((day, index) => [day, index]))

/** Rang d'une date de la maquette parmi les séances. */
export function rank(designDay: string): number {
  const index = DESIGN.get(designDay)
  if (index === undefined) throw new Error(`pas une séance : ${designDay}`)
  return index
}

/** Rang de la dernière séance jusqu'à `day` compris ; 0 si `day` est plus ancien que toutes. */
export function upTo(days: string[], day: string): number {
  return Math.max(0, days.findLastIndex((d) => d <= day))
}

export function yearsBefore(day: string, years: number): string {
  return `${Number(day.slice(0, 4)) - years}${day.slice(4)}`
}
