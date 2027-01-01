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
  /** Division : chaque lot de `old` titres en devient `new`. Le mouvement en est déduit. */
  split?: { new: number; old: number }
  /** Échange de cryptos : sa valeur en euros. */
  value?: number
  /** Euros pour une unité de sa devise, saisis faute de taux connu à cette date. */
  rate?: number
}
export interface Account {
  id: string
  name: string
  broker: string | null
  type: string
  country: string
  currency: string
}
export interface Ledger {
  accounts: Account[]
  instruments: typeof file.instruments
  events: Event[]
  /** Prix saisis par le visiteur pour des titres que rien ne cote, par actif. */
  prices?: Record<string, EnteredPrice>
}
export interface EnteredPrice {
  price: number
  day: string
  source?: string
}

/** Opérations ajoutées par un visiteur, à leur date et après celles du même jour. */
export function withAdded(ledger: Ledger, added: Event[], instruments: Ledger['instruments']): Ledger {
  const events = [...ledger.events, ...added].sort((a, b) => a.when.slice(0, 10).localeCompare(b.when.slice(0, 10)))
  // Seul le rapport d'une division est sûr : un achat plus ancien, ajouté après elle, change ce qu'elle donne.
  const held = new Map<string, number>()
  for (const [i, event] of events.entries()) {
    if (event.split) {
      const [move] = event.movements
      const before = held.get(`${move.account} ${move.asset}`) ?? 0
      const received = (before * (event.split.new / event.split.old - 1)).toFixed(8)
      events[i] = { ...event, movements: [{ ...move, quantity: received }] }
    }
    for (const m of events[i].movements) {
      const key = `${m.account} ${m.asset}`
      held.set(key, Number(((held.get(key) ?? 0) + Number(m.quantity)).toFixed(8)))
    }
  }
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
