/**
 * Import d'un fichier dans la démo. Le fichier est un exemple : rien n'est lu sur l'appareil du visiteur. Ses lignes
 * nouvelles ne sont pas dans le journal d'exemple, et l'importer change donc vraiment le portefeuille.
 */
import { moved } from './ledger'
import { FILE, UNKNOWN } from './data'
import type { Event, Ledger } from './ledger'

/** Ce que le visiteur a décidé pour les lignes à vérifier. Absent : pas encore réglé ; null : laissé de côté. */
export interface Settled {
  /** Titre choisi, ou UNKNOWN pour l'ajouter sans prix. */
  security?: string | null
  rate?: number | null
  spin_off?: 'by_hand' | null
}
type Missing = keyof Settled
type Status = 'new' | 'already_there' | 'to_check' | 'left_out'
export interface Line {
  line: number
  event: Event
  missing?: Missing
  status: Status
}

/** Les lignes du fichier, dans l'ordre des dates. `original` : le journal d'exemple, sans ce que le visiteur a ajouté. */
export function fileLines(original: Ledger, days: string[], settled: Settled): Line[] {
  const from = moved({ id: FILE.from }, days).id
  const known = original.events.filter((e) => e.when.slice(0, 10) >= from && e.movements.some((m) => m.account === FILE.account))
    .map((event) => ({ event, status: 'already_there' as const }))
  const others = FILE.lines.map(({ day, kind, about, missing, movements }, i) => {
    const when = moved({ id: day }, days).id
    const event: Event = {
      id: `${when}-import-${i}`, kind, when, about: about ?? null, settles: null, sequence: 0,
      movements: movements.map(([asset, quantity, role = 'main']) => (
        { account: FILE.account, asset: (missing === 'security' && asset === UNKNOWN.id && settled.security) || asset, quantity, role })),
      ...(missing === 'rate' && settled.rate ? { rate: settled.rate } : {}),
    }
    const choice = missing && settled[missing]
    const status: Status = !missing ? 'new' : choice === undefined ? 'to_check' : choice === null || choice === 'by_hand' ? 'left_out' : 'new'
    return { event, missing, status }
  })
  return [...known, ...others].sort((a, b) => a.event.when.localeCompare(b.event.when)).map((l, i) => ({ ...l, line: i + 1 }))
}

/** Opérations que l'import ajoute. */
export const importedEvents = (original: Ledger, days: string[], settled: Settled) =>
  fileLines(original, days, settled).filter((l) => l.status === 'new').map((l) => l.event)

/** Faux si, sans `imported`, une opération ajoutée depuis retirerait ce que l'on n'a plus. */
export function canUndo(events: Event[], imported: Event[]): boolean {
  const least = (all: Event[]) => {
    const [held, low] = [new Map<string, number>(), new Map<string, number>()]
    all.forEach((e, i) => {
      for (const m of e.movements) held.set(`${m.account} ${m.asset}`, (held.get(`${m.account} ${m.asset}`) ?? 0) + Number(m.quantity))
      // Les opérations d'une même journée se compensent.
      if (all[i + 1]?.when.slice(0, 10) === e.when.slice(0, 10)) return
      for (const [key, quantity] of held) low.set(key, Math.min(low.get(key) ?? 0, quantity))
    })
    return low
  }
  const gone = new Set(imported.map((e) => e.id))
  const [now, without] = [least(events), least(events.filter((e) => !gone.has(e.id)))]
  return [...without].every(([key, quantity]) => quantity > -1e-6 || quantity >= (now.get(key) ?? 0) - 1e-6)
}
