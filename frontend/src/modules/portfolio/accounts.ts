import { locale } from '../../i18n'

/** Un compte, tel que la personne le décrit. Jamais son numéro. */
export const ACCOUNT_TYPES = ['ordinary', 'pea', 'isa', 'retirement', 'crypto', 'other'] as const
const COUNTRIES = ['BE', 'CH', 'DE', 'ES', 'FR', 'GB', 'IE', 'IT', 'LU', 'NL', 'PT', 'US']
export interface NewAccount {
  name: string
  type: (typeof ACCOUNT_TYPES)[number]
  country: string
  currency: string
  broker: string | null
}

/** Pays proposés, dans l'ordre de leur nom. */
export function countries(): { code: string; name: string }[] {
  const names = new Intl.DisplayNames(locale(), { type: 'region' })
  return COUNTRIES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale()))
}

/** Un PEA est français, et un ISA britannique. */
export const HOME: Partial<Record<NewAccount['type'], { country: string; currency: string }>> = {
  pea: { country: 'FR', currency: 'EUR' }, isa: { country: 'GB', currency: 'GBP' },
}
