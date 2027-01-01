/** Import d'un fichier de courtier : ses lignes, et ce que l'on a décidé pour celles à vérifier. */
export type Missing = 'security' | 'rate' | 'spin_off'
export const MISSING: Missing[] = ['security', 'rate', 'spin_off']
/** Absent : pas encore réglé ; null : laissé de côté. */
export interface Settled {
  security?: string | null
  rate?: number | null
  spin_off?: 'by_hand' | null
}
export interface FileLine {
  line: number
  day: string
  kind: string
  symbol: string | null
  quantity: number | null
  price: number | null
  amount: number | null
  currency: string | null
  missing?: Missing
  status: 'new' | 'already_there' | 'to_check' | 'left_out'
}
export interface BrokerFile {
  name: string
  lines: FileLine[]
  /** Identifiant qui ajoute le titre inconnu sans prix. */
  unknown: string
  counts: { all: number; new: number; alreadyThere: number; toCheck: number; leftOut: number }
  after: { symbol: string; type: string; quantity: number }[]
  canUndo: boolean
}

export const unsettled = (settled: Settled) => MISSING.filter((m) => settled[m] === undefined)

/** Le prix du fichier est trop loin du cours du jour pour que ce soit ce titre. */
export const isFar = (price: number, close: number) => Math.abs(price / close - 1) > 0.1
