export const CURRENCIES = ['EUR', 'USD', 'GBP'] as const
export type Currency = (typeof CURRENCIES)[number]
/** Compte et monnaie choisis, les mêmes dans toutes les vues. */
export interface Scope {
  /** null : tous les comptes. */
  account: string | null
  /** Pour les totaux seulement : un cours reste dans sa monnaie. */
  currency: Currency
}
