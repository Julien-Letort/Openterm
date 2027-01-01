/** Journal de la démo : ledger.json, dans la même forme que /api/ledger, avec ses dates rapprochées d'aujourd'hui. */
import { rank } from './calendar'
import file from './ledger.json'

export interface Movement {
  account: string
  asset: string
  quantity: string
  role: string
}
export interface Event {
  id: string
  kind: string
  when: string
  movements: Movement[]
  about: string | null
  settles: string | null
  sequence: number
}
export interface Ledger {
  accounts: typeof file.accounts
  instruments: typeof file.instruments
  events: Event[]
}

/** Opérations ajoutées par un visiteur, à leur date et après celles du même jour. */
export function withAdded(ledger: Ledger, added: Event[], instruments: Ledger['instruments']): Ledger {
  const events = [...ledger.events, ...added].sort((a, b) => a.when.slice(0, 10).localeCompare(b.when.slice(0, 10)))
  const used = instruments.filter((i) => added.some((e) => e.movements.some((m) => m.asset === i.id)))
  return { ...ledger, events, instruments: [...ledger.instruments, ...used] }
}

/** `days` : les séances, dont la dernière remplace le jour de la maquette. */
export function ledger(days: string[]): Ledger {
  return { ...file, events: file.events.map((event) => ({ ...event, ...moved(event, days) })) }
}

/** L'identifiant commence par la date : il change avec elle. */
export function moved(event: { id: string; when?: string }, days: string[]): { id: string; when: string } {
  const day = days[rank(event.id.slice(0, 10))]
  return { id: day + event.id.slice(10), when: day + (event.when ?? '').slice(10) }
}

export const currencyOf = (asset: string) => (asset.startsWith('cash:') ? asset.slice(5) : null)
