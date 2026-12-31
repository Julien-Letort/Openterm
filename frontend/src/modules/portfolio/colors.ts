import type { Split } from './types'

/**
 * Une couleur désigne toujours la même chose, quel que soit son rang. Ordre vérifié pour les daltoniens : deux voisines
 * se distinguent. Ce n'est pas celui de la maquette, où le bleu touche le violet. Le nom est toujours écrit à côté.
 */
export const COLORS = ['#c98500', '#3987e5', '#199e70', '#9085e9']
const CASH = '#777777'
const OTHER = '#b5b5b5'

const ORDER: Record<Exclude<Split, 'account'>, string[]> = {
  type: ['stock', 'crypto', 'etf', 'cash'], currency: ['USD', 'EUR', 'GBP'], country: ['US', 'FR', 'none', 'fund'],
}

export function colorOf(split: Split, code: string, accounts: string[] = []): string {
  if (split === 'country' && code === 'cash') return CASH
  return COLORS[(split === 'account' ? accounts : ORDER[split]).indexOf(code)] ?? OTHER
}
